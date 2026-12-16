import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { db } from "./db.js";
import { AppError } from "./errors.js";
import { createStockMovement, planReservation, type MovementActor } from "./inventory-service.js";
import { pageRows, searchPattern } from "./listing-service.js";
import type { reservationQuerySchema, reservationSchema } from "./validation.js";

const effectiveStatus = `CASE WHEN r.status = 'ACTIVE' AND r.expires_on < date('now', '+3 hours')
  THEN 'EXPIRED' ELSE r.status END`;

export function listReservations(workspaceId: string, query: z.infer<typeof reservationQuerySchema>) {
  const where = ["r.workspace_id = ?"];
  const values = [workspaceId];
  if (query.status) {
    where.push(`${effectiveStatus} = ?`);
    values.push(query.status);
  }
  if (query.q) {
    const fields = ["p.name", "p.sku", "w.name", "r.reference"];
    where.push("(" + fields.map(field => `search_text(${field}) LIKE ? ESCAPE '\\'`).join(" OR ") + ")");
    values.push(...fields.map(() => searchPattern(query.q!)));
  }
  const page = pageRows({
    prefix: "",
    from: `stock_reservations r JOIN products p ON p.id = r.product_id AND p.workspace_id = r.workspace_id
      JOIN warehouses w ON w.id = r.warehouse_id AND w.workspace_id = r.workspace_id`,
    where: "WHERE " + where.join(" AND "), values, order: "r.created_at DESC, r.id DESC",
  }, `r.id, p.name AS productName, p.sku, p.unit, w.name AS warehouseName, r.quantity, r.reference,
    r.expires_on AS expiresOn, ${effectiveStatus} AS status, r.created_at AS createdAt, r.created_by AS createdBy,
    r.closed_at AS closedAt, r.closed_by AS closedBy,
    (SELECT json_group_array(json_object('code', l.code, 'quantity', a.quantity))
      FROM reservation_lots a JOIN stock_lots l ON l.id = a.lot_id AND l.workspace_id = r.workspace_id
      WHERE a.reservation_id = r.id) AS lots`, query.page, query.pageSize);
  return { ...page, items: page.items.map(row => ({ ...row, lots: JSON.parse(row.lots) })) };
}

export function createReservation(workspaceId: string, actor: MovementActor, input: z.infer<typeof reservationSchema>) {
  return db.transaction(() => {
    const { productId, warehouseId, quantity, requestId } = input;
    const reference = input.reference || null;
    const requested = input.expiresOn ?? null;
    const existing = db.prepare(`SELECT r.id, r.expires_on AS expiresOn, ${effectiveStatus} AS status,
      (product_id = ? AND warehouse_id = ? AND quantity = ? AND reference IS ? AND requested_expiry IS ?
        AND creator_id = ?) AS matches FROM stock_reservations r WHERE workspace_id = ? AND request_id = ?`)
      .get(productId, warehouseId, quantity, reference, requested, actor.id, workspaceId, requestId) as
      { id: string; expiresOn: string | null; status: string; matches: number } | undefined;
    if (existing) {
      if (!existing.matches) throw new AppError(409, "RESERVATION_CONFLICT", "Bu işlem kimliği başka bir rezervasyonda kullanıldı.");
      return { id: existing.id, expiresOn: existing.expiresOn, status: existing.status };
    }
    const allocations = planReservation(workspaceId, productId, warehouseId, quantity);
    const { expiresOn, today } = db.prepare(`SELECT MIN(value) AS expiresOn, date('now', '+3 hours') AS today FROM (
      SELECT ? AS value UNION ALL SELECT expires_on FROM stock_lots WHERE workspace_id = ? AND product_id = ?
      AND id IN (SELECT value FROM json_each(?)))`)
      .get(requested, workspaceId, productId, JSON.stringify(allocations.map(lot => lot.id))) as
      { expiresOn: string | null; today: string };
    if (expiresOn && expiresOn < today) throw new AppError(400, "INVALID_EXPIRY", "Rezervasyon tarihi geçmiş olamaz.");
    const id = randomUUID();
    db.prepare(`INSERT INTO stock_reservations (id, workspace_id, product_id, warehouse_id, request_id,
      quantity, reference, requested_expiry, expires_on, created_by, creator_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, workspaceId, productId, warehouseId, requestId, quantity, reference, requested, expiresOn, actor.fullName, actor.id);
    const insert = db.prepare("INSERT INTO reservation_lots (reservation_id, lot_id, quantity) VALUES (?, ?, ?)");
    for (const lot of allocations) insert.run(id, lot.id, -lot.delta);
    return { id, expiresOn, status: "ACTIVE" };
  }).immediate();
}

export function closeReservation(workspaceId: string, actor: MovementActor, id: string, action: "ship" | "cancel") {
  return db.transaction(() => {
    const status = action === "ship" ? "SHIPPED" : "CANCELLED";
    const row = db.prepare(`UPDATE stock_reservations SET status = ?, closed_by = ?, closer_id = ?,
      closed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE workspace_id = ? AND id = ? AND id IN (SELECT id FROM active_reservations WHERE id = ?)
      RETURNING product_id AS productId, warehouse_id AS warehouseId, quantity, reference`)
      .get(status, actor.fullName, actor.id, workspaceId, id, id) as
      { productId: string; warehouseId: string; quantity: number; reference: string | null } | undefined;
    if (!row) {
      if (!db.prepare("SELECT 1 FROM stock_reservations WHERE workspace_id = ? AND id = ?").get(workspaceId, id)) {
        throw new AppError(404, "RESERVATION_NOT_FOUND", "Rezervasyon bulunamadı.");
      }
      throw new AppError(409, "RESERVATION_INACTIVE", "Rezervasyon kapatılmış veya süresi dolmuş.");
    }
    if (action === "ship") {
      const lots = db.prepare("SELECT lot_id AS id, -quantity AS delta FROM reservation_lots WHERE reservation_id = ?")
        .all(id) as { id: string; delta: number }[];
      createStockMovement(workspaceId, actor, {
        productId: row.productId, warehouseId: row.warehouseId, quantity: row.quantity,
        type: "OUTBOUND", referenceId: id, lots, note: row.reference || "Rezervasyon sevkiyatı",
      });
    }
    return { id, status };
  }).immediate();
}
