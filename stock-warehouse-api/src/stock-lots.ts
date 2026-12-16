import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { db } from "./db.js";
import { AppError } from "./errors.js";
import { pageRows, searchPattern } from "./listing-service.js";
import type { stockLotQuerySchema } from "./validation.js";

type Lot = { id: string; expiresOn: string; quantity: number };
export type LotDelta = { id: string; delta: number };

function stockDate(daysAhead = 0) {
  return new Date(Date.now() + (3 + 24 * daysAhead) * 3_600_000).toISOString().slice(0, 10);
}

function lotsAt(workspaceId: string, productId: string, warehouseId: string): Lot[] {
  return db.prepare(`SELECT l.id, l.expires_on AS expiresOn, b.quantity
    FROM stock_lots l JOIN stock_lot_balances b ON b.lot_id = l.id
    WHERE l.workspace_id = ? AND l.product_id = ? AND b.warehouse_id = ? AND b.quantity > 0
    ORDER BY l.expires_on, l.code, l.id`).all(workspaceId, productId, warehouseId) as Lot[];
}

export function findLot(workspaceId: string, productId: string, warehouseId: string, code: string): Lot | undefined {
  return db.prepare(`SELECT l.id, l.expires_on AS expiresOn, COALESCE(b.quantity, 0) AS quantity
    FROM stock_lots l LEFT JOIN stock_lot_balances b ON b.lot_id = l.id AND b.warehouse_id = ?
    WHERE l.workspace_id = ? AND l.product_id = ? AND l.code = ?`).get(warehouseId, workspaceId, productId, code) as Lot | undefined;
}

function reservedStock(workspaceId: string, productId: string, warehouseId: string) {
  const rows = db.prepare(`SELECT r.id, r.quantity, a.lot_id, a.quantity AS allocated
    FROM active_reservations r LEFT JOIN reservation_lots a ON a.reservation_id = r.id
    WHERE r.workspace_id = ? AND r.product_id = ? AND r.warehouse_id = ?`)
    .all(workspaceId, productId, warehouseId) as {
      id: string; quantity: number; lot_id: string | null; allocated: number | null;
    }[];
  const totals = new Map<string, number>();
  const byLot = new Map<string, number>();
  for (const row of rows) {
    totals.set(row.id, row.quantity);
    if (row.lot_id) byLot.set(row.lot_id, (byLot.get(row.lot_id) ?? 0) + (row.allocated ?? 0));
  }
  const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
  const untracked = total - [...byLot.values()].reduce((sum, value) => sum + value, 0);
  return { total, byLot, untracked };
}

function reservedError() {
  return new AppError(409, "STOCK_RESERVED", "Stok başka bir işlem için ayrılmış. Kullanılabilir miktarı kontrol edin.");
}

export function planLotChange(workspaceId: string, change: {
  productId: string; warehouseId: string; type: string; quantityDelta: number;
  lotCode?: string; expiresOn?: string; lots?: LotDelta[];
}, currentQuantity: number): LotDelta[] {
  const { productId, warehouseId, lotCode, expiresOn, type, quantityDelta } = change;
  if (change.lots && type === "TRANSFER_IN") return change.lots;
  if (lotCode) {
    const lot = findLot(workspaceId, productId, warehouseId, lotCode);
    if (type === "INBOUND" && expiresOn) {
      if (lot && lot.expiresOn !== expiresOn) {
        throw new AppError(409, "LOT_DATE_MISMATCH", "Bu parti numarası farklı bir son kullanma tarihiyle kayıtlı.");
      }
      const id = lot?.id ?? randomUUID();
      if (!lot) db.prepare("INSERT INTO stock_lots (id, workspace_id, product_id, code, expires_on) VALUES (?, ?, ?, ?, ?)")
        .run(id, workspaceId, productId, lotCode, expiresOn);
      return [{ id, delta: quantityDelta }];
    }
    if (!lot || lot.quantity + quantityDelta < 0) {
      throw new AppError(409, "LOT_STOCK_UNAVAILABLE", "Seçilen partide yeterli stok yok veya parti bulunamadı.");
    }
    if (type === "OUTBOUND" && lot.expiresOn < stockDate()) {
      throw new AppError(409, "LOT_EXPIRED", "Tarihi geçmiş partinin çıkışı yapılamaz. İmha için partiye sayım düzeltmesi uygula.");
    }
    if (quantityDelta < 0 && lot.quantity + quantityDelta <
        (reservedStock(workspaceId, productId, warehouseId).byLot.get(lot.id) ?? 0)) throw reservedError();
    return [{ id: lot.id, delta: quantityDelta }];
  }
  if (quantityDelta > 0) return [];

  const lots = lotsAt(workspaceId, productId, warehouseId);
  const untracked = currentQuantity - lots.reduce((sum, lot) => sum + lot.quantity, 0);
  const held = reservedStock(workspaceId, productId, warehouseId);
  const freeUntracked = untracked - held.untracked;
  if (type === "ADJUSTMENT") {
    if (-quantityDelta > untracked) {
      throw new AppError(409, "LOT_COUNT_REQUIRED", "Sayım sonucu kayıtlı parti toplamının altında. Önce ilgili partileri ayrı ayrı düzelt.");
    }
    if (-quantityDelta > freeUntracked) throw reservedError();
    return [];
  }

  const today = stockDate();
  let remaining = -quantityDelta;
  if (change.lots) {
    // Shipment uses the original allocation even if a newer receipt changed FEFO order.
    const stock = new Map(lots.map(lot => [lot.id, lot]));
    for (const { id, delta } of change.lots) {
      const lot = stock.get(id);
      if (!lot || delta >= 0 || lot.expiresOn < today || lot.quantity + delta < (held.byLot.get(id) ?? 0)) {
        throw new AppError(409, "ALLOCATION_UNAVAILABLE", "Ayrılan parti artık sevk edilemiyor.");
      }
      stock.delete(id);
      remaining += delta;
    }
    if (remaining < 0 || remaining > freeUntracked) throw reservedError();
    return change.lots;
  }
  const changes: LotDelta[] = [];
  for (const lot of lots) {
    if (type === "OUTBOUND" && lot.expiresOn < today) continue;
    const used = Math.min(remaining, lot.quantity - (held.byLot.get(lot.id) ?? 0));
    if (used <= 0) continue;
    changes.push({ id: lot.id, delta: -used });
    remaining -= used;
    if (!remaining) break;
  }
  if (remaining > freeUntracked) {
    if (held.total) throw reservedError();
    throw new AppError(409, "LOT_STOCK_UNAVAILABLE", "Son kullanma tarihi geçmemiş ve partisiz stok, çıkış için yeterli değil.");
  }
  return changes;
}

export function recordLotChanges(warehouseId: string, movementId: string, lots: LotDelta[]) {
  if (!lots.length) return;
  const ensureBalance = db.prepare("INSERT OR IGNORE INTO stock_lot_balances (lot_id, warehouse_id, quantity) VALUES (?, ?, 0)");
  const updateBalance = db.prepare("UPDATE stock_lot_balances SET quantity = quantity + ? WHERE lot_id = ? AND warehouse_id = ?");
  const record = db.prepare("INSERT INTO stock_movement_lots (movement_id, lot_id, quantity_delta) VALUES (?, ?, ?)");
  for (const { id, delta } of lots) {
    ensureBalance.run(id, warehouseId);
    updateBalance.run(delta, id, warehouseId);
    record.run(movementId, id, delta);
  }
}

export function listStockLots(workspaceId: string, query: z.infer<typeof stockLotQuerySchema>) {
  const today = stockDate();
  const alertDate = stockDate(30);
  const where = ["l.workspace_id = ?", "b.quantity > 0", "p.archived = 0", "w.archived = 0"];
  const values: string[] = [workspaceId];
  if (query.warehouseId) { where.push("w.id = ?"); values.push(query.warehouseId); }
  if (query.productId) { where.push("p.id = ?"); values.push(query.productId); }
  if (query.q) {
    where.push("(search_text(l.code) LIKE ? ESCAPE '\\' OR search_text(p.name) LIKE ? ESCAPE '\\' OR search_text(p.sku) LIKE ? ESCAPE '\\')");
    const pattern = searchPattern(query.q);
    values.push(pattern, pattern, pattern);
  }
  if (query.status === "expired") { where.push("l.expires_on < ?"); values.push(today); }
  if (query.status === "soon") { where.push("l.expires_on BETWEEN ? AND ?"); values.push(today, alertDate); }
  if (query.status === "valid") { where.push("l.expires_on > ?"); values.push(alertDate); }
  const result = pageRows({
    prefix: "",
    from: `stock_lot_balances b JOIN stock_lots l ON l.id = b.lot_id
      JOIN products p ON p.id = l.product_id AND p.workspace_id = l.workspace_id
      JOIN warehouses w ON w.id = b.warehouse_id AND w.workspace_id = l.workspace_id`,
    where: "WHERE " + where.join(" AND "),
    order: "l.expires_on, l.code, l.id, w.id",
    values,
  }, `l.id, l.code, l.expires_on AS expiresOn, p.id AS productId, p.name AS productName,
    p.sku, p.unit, w.id AS warehouseId, w.name AS warehouseName, b.quantity`, query.page, query.pageSize);
  return { ...result, items: result.items.map(item => ({
    ...item, status: item.expiresOn < today ? "expired" : item.expiresOn <= alertDate ? "soon" : "valid",
  })) };
}
