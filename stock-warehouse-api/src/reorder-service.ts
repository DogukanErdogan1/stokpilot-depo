import type { z } from "zod";
import { pageRows, searchPattern } from "./listing-service.js";
import type { reorderQuerySchema } from "./validation.js";

export function listReorderSuggestions(workspaceId: string, query: z.infer<typeof reorderQuerySchema>) {
  const dayMs = 86_400_000;
  const offsetMs = 3 * 3_600_000;
  const localMidnight = Math.floor((Date.now() + offsetMs) / dayMs) * dayMs;
  const today = new Date(localMidnight).toISOString().slice(0, 10);
  const horizon = new Date(localMidnight + query.leadDays * dayMs).toISOString().slice(0, 10);
  const start = new Date(localMidnight - offsetMs - query.historyDays * dayMs).toISOString();
  const end = new Date(localMidnight - offsetMs).toISOString();

  const prefix = `WITH settings AS (
      SELECT ? AS workspace_id, ? AS warehouse_id, ? AS starts_at, ? AS ends_at,
        ? AS today, ? AS horizon, ? AS history_days, ? AS lead_days
    ), balances AS (
      SELECT b.product_id, b.warehouse_id, b.quantity
      FROM settings s CROSS JOIN inventory_balances b
      WHERE b.workspace_id = s.workspace_id AND (s.warehouse_id = '' OR b.warehouse_id = s.warehouse_id)
    ), outbound AS (
      SELECT m.product_id, m.warehouse_id, -SUM(m.quantity_delta) AS quantity
      FROM settings s CROSS JOIN stock_movements m
      WHERE m.workspace_id = s.workspace_id AND m.type = 'OUTBOUND'
        AND m.created_at >= s.starts_at AND m.created_at < s.ends_at
        AND (s.warehouse_id = '' OR m.warehouse_id = s.warehouse_id)
      GROUP BY m.product_id, m.warehouse_id
    ), pending AS (
      SELECT i.product_id, o.warehouse_id,
        SUM(i.quantity - i.received) AS open_quantity,
        SUM(CASE WHEN o.expected_date BETWEEN s.today AND s.horizon
          THEN i.quantity - i.received ELSE 0 END) AS on_time_quantity
      FROM settings s CROSS JOIN purchase_orders o JOIN purchase_order_items i ON i.order_id = o.id
      WHERE o.workspace_id = s.workspace_id AND o.status IN ('OPEN', 'PARTIAL')
        AND i.quantity > i.received AND (s.warehouse_id = '' OR o.warehouse_id = s.warehouse_id)
      GROUP BY i.product_id, o.warehouse_id
    ), expired AS (
      SELECT l.product_id, b.warehouse_id, SUM(b.quantity) AS quantity
      FROM settings s CROSS JOIN stock_lots l JOIN stock_lot_balances b ON b.lot_id = l.id
      WHERE l.workspace_id = s.workspace_id AND l.expires_on < s.today AND b.quantity > 0
        AND (s.warehouse_id = '' OR b.warehouse_id = s.warehouse_id)
      GROUP BY l.product_id, b.warehouse_id
    ), reserved AS (
      SELECT r.product_id, r.warehouse_id, SUM(r.quantity) AS quantity
      FROM settings s CROSS JOIN active_reservations r
      WHERE r.workspace_id = s.workspace_id AND (s.warehouse_id = '' OR r.warehouse_id = s.warehouse_id)
      GROUP BY r.product_id, r.warehouse_id
    ), pairs AS (
      SELECT product_id, warehouse_id FROM balances
      UNION SELECT product_id, warehouse_id FROM outbound
      UNION SELECT product_id, warehouse_id FROM pending
    ), demand AS (
      SELECT p.id AS productId, p.name AS productName, p.sku, p.unit, w.id AS warehouseId, w.name AS warehouseName,
        p.minimum_stock_quantity AS minimum, COALESCE(h.quantity, 0) AS reserved,
        MAX(0, COALESCE(b.quantity, 0) - COALESCE(e.quantity, 0) - COALESCE(h.quantity, 0)) AS available,
        COALESCE(e.quantity, 0) AS expiredQuantity, COALESCE(a.quantity, 0) AS outboundQuantity,
        COALESCE(a.quantity, 0) * 1.0 / s.history_days AS dailyOutbound,
        CAST((COALESCE(a.quantity, 0) * s.lead_days + s.history_days - 1) / s.history_days AS INTEGER) AS leadDemand,
        COALESCE(o.on_time_quantity, 0) AS dueQuantity,
        COALESCE(o.open_quantity - o.on_time_quantity, 0) AS otherPendingQuantity
      FROM pairs k CROSS JOIN settings s
      JOIN products p ON p.id = k.product_id AND p.workspace_id = s.workspace_id AND p.archived = 0
      JOIN warehouses w ON w.id = k.warehouse_id AND w.workspace_id = s.workspace_id AND w.archived = 0
      LEFT JOIN balances b ON b.product_id = k.product_id AND b.warehouse_id = k.warehouse_id
      LEFT JOIN outbound a ON a.product_id = k.product_id AND a.warehouse_id = k.warehouse_id
      LEFT JOIN pending o ON o.product_id = k.product_id AND o.warehouse_id = k.warehouse_id
      LEFT JOIN expired e ON e.product_id = k.product_id AND e.warehouse_id = k.warehouse_id
      LEFT JOIN reserved h ON h.product_id = k.product_id AND h.warehouse_id = k.warehouse_id
    ), recommendations AS (
      SELECT *, leadDemand + minimum - available - dueQuantity AS suggestedQuantity FROM demand
    )`;
  const values: Array<string | number> = [
    workspaceId, query.warehouseId ?? "", start, end, today, horizon, query.historyDays, query.leadDays,
  ];
  let where = "WHERE r.suggestedQuantity > 0";
  if (query.q) {
    where += " AND (search_text(r.productName) LIKE ? ESCAPE '\\' OR search_text(r.sku) LIKE ? ESCAPE '\\')";
    const pattern = searchPattern(query.q);
    values.push(pattern, pattern);
  }
  return pageRows({
    prefix, from: "recommendations r", where,
    order: "(r.available = 0) DESC, r.suggestedQuantity DESC, r.productName COLLATE NOCASE, r.productId, r.warehouseId",
    values,
  }, "r.*", query.page, query.pageSize);
}
