import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getRequestUser } from "./auth.js";
import { db } from "./db.js";
import { enrichProducts, exportRows, findProductByBarcode, listInventory, listMovements, listProducts, listStockAlerts, listWarehouses, overview } from "./listing-service.js";
import { AppError } from "./errors.js";
import { adjustInventory, createStockMovement, transferStock } from "./inventory-service.js";
import { finishStockCount, listStockCountItems, listStockCounts, saveStockCountItems, startStockCount } from "./stock-count-service.js";
import { stockReport } from "./stock-reports.js";
import { insertProduct } from "./product-service.js";
import { listStockLots } from "./stock-lots.js";
import { listReorderSuggestions } from "./reorder-service.js";
import { closeReservation, createReservation, listReservations } from "./reservations.js";
import {
  adjustmentSchema,
  barcodeQuerySchema,
  countItemsQuerySchema,
  countListQuerySchema,
  exportQuerySchema,
  createMovementSchema,
  createProductSchema,
  createWarehouseSchema,
  finishCountSchema,
  warehouseListQuerySchema,
  idParamsSchema,
  inventoryQuerySchema,
  stockAlertQuerySchema,
  stockLotQuerySchema,
  reorderQuerySchema,
  reservationQuerySchema,
  reservationSchema,
  movementListQuerySchema,
  productListQuerySchema,
  saveCountItemsSchema,
  startCountSchema,
  stockReportQuerySchema,
  stockReportSectionSchema,
  transferSchema,
  updateWarehouseSchema,
  updateProductSchema,
} from "./validation.js";
import { parse } from "./validation.js";

function getWorkspaceId(request: FastifyRequest): string {
  return getRequestUser(request).workspaceId;
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async () => ({ status: "ok" }));

  app.get("/api/overview", async request => overview(getWorkspaceId(request)));
  app.get("/api/reports/stock/:section", async request => {
    const { section } = parse(stockReportSectionSchema, request.params);
    return stockReport(getWorkspaceId(request), section, parse(stockReportQuerySchema, request.query));
  });
  app.get("/api/export", async (request, reply) => {
    const { view } = parse(exportQuerySchema, request.query);
    const filters = view === "movements" ? parse(movementListQuerySchema, request.query) : parse(productListQuerySchema, request.query);
    return reply.type("text/csv; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="stokpilot-${view}.csv"`)
      .send(exportRows(getWorkspaceId(request), view, filters));
  });
  app.get("/api/products", async request => listProducts(getWorkspaceId(request), parse(productListQuerySchema, request.query)));
  app.get("/api/stock-alerts", async request => listStockAlerts(getWorkspaceId(request), parse(stockAlertQuerySchema, request.query)));
  app.get("/api/stock-lots", async request => listStockLots(getWorkspaceId(request), parse(stockLotQuerySchema, request.query)));
  app.get("/api/reorder-suggestions", async request => listReorderSuggestions(getWorkspaceId(request), parse(reorderQuerySchema, request.query)));

  app.get("/api/products/by-barcode", async request => {
    const { code } = parse(barcodeQuerySchema, request.query);
    const product = findProductByBarcode(getWorkspaceId(request), code);
    if (!product) throw new AppError(404, "BARCODE_NOT_FOUND", "Bu barkoda ait aktif ürün bulunamadı.");
    return product;
  });

  app.post("/api/products", async (request, reply) => {
    const workspaceId = getWorkspaceId(request);
    const input = parse(createProductSchema, request.body);
    const id = insertProduct(workspaceId, input);

    const product = db.prepare(`
      SELECT id, sku, barcode, name, category, description, unit, cost, symbol, archived,
             minimum_stock_quantity AS minimumStockQuantity,
             created_at AS createdAt, updated_at AS updatedAt
      FROM products WHERE id = ? AND workspace_id = ?
    `).get(id, workspaceId);
    return reply.code(201).send(product);
  });

  app.get("/api/products/:id", async (request) => {
    const workspaceId = getWorkspaceId(request);
    const { id } = parse(idParamsSchema, request.params);
    const product = db.prepare(`
      SELECT id, sku, barcode, name, category, description, unit, cost, symbol, archived,
             minimum_stock_quantity AS minimumStockQuantity,
             created_at AS createdAt, updated_at AS updatedAt
      FROM products WHERE id = ? AND workspace_id = ?
    `).get(id, workspaceId);
    if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "Ürün bulunamadı.");
    return enrichProducts(workspaceId, [product as Record<string, any>])[0];
  });

  app.patch("/api/products/:id", async (request) => {
    const workspaceId = getWorkspaceId(request);
    const { id } = parse(idParamsSchema, request.params);
    const input = parse(updateProductSchema, request.body);
    const existing = db.prepare(`
      SELECT sku, barcode, name, category, description, unit, cost, symbol,
             archived, minimum_stock_quantity AS minimumStockQuantity
      FROM products WHERE id = ? AND workspace_id = ?
    `).get(id, workspaceId) as {
      sku: string;
      barcode: string | null;
      name: string;
      category: string;
      description: string | null;
      unit: string;
      cost: number;
      symbol: string;
      archived: number;
      minimumStockQuantity: number;
    } | undefined;
    if (!existing) throw new AppError(404, "PRODUCT_NOT_FOUND", "Ürün bulunamadı.");

    const nextArchived = input.archived ?? Boolean(existing.archived);
    if (nextArchived && !existing.archived) {
      const stock = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS quantity FROM inventory_balances WHERE workspace_id = ? AND product_id = ?")
        .get(workspaceId, id) as { quantity: number };
      if (stock.quantity > 0) throw new AppError(409, "PRODUCT_HAS_STOCK", "Arşivlemeden önce ürünün tüm depolardaki stokunu sıfırlayın.");
    }

    db.prepare(`
      UPDATE products SET
        sku = ?, barcode = ?, name = ?, category = ?, description = ?, unit = ?, cost = ?, symbol = ?, archived = ?, minimum_stock_quantity = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND workspace_id = ?
    `).run(
      input.sku ?? existing.sku,
      input.barcode === undefined ? existing.barcode : input.barcode,
      input.name ?? existing.name,
      input.category ?? existing.category,
      input.description === undefined ? existing.description : input.description,
      input.unit ?? existing.unit,
      input.cost ?? existing.cost,
      input.symbol ?? existing.symbol,
      nextArchived ? 1 : 0,
      input.minimumStockQuantity ?? existing.minimumStockQuantity,
      id,
      workspaceId,
    );

    return db.prepare(`
      SELECT id, sku, barcode, name, category, description, unit, cost, symbol, archived,
             minimum_stock_quantity AS minimumStockQuantity,
             created_at AS createdAt, updated_at AS updatedAt
      FROM products WHERE id = ? AND workspace_id = ?
    `).get(id, workspaceId);
  });

  app.delete("/api/products/:id", async (request, reply) => {
    const workspaceId = getWorkspaceId(request);
    const { id } = parse(idParamsSchema, request.params);
    const transaction = db.transaction(() => {
      const product = db.prepare("SELECT id FROM products WHERE id = ? AND workspace_id = ?").get(id, workspaceId);
      if (!product) throw new AppError(404, "PRODUCT_NOT_FOUND", "Ürün bulunamadı.");
      const movements = db.prepare("SELECT 1 FROM stock_movements WHERE workspace_id = ? AND product_id = ? LIMIT 1").get(workspaceId, id);
      if (movements) {
        throw new AppError(409, "PRODUCT_HAS_HISTORY", "Stok hareketi bulunan ürün silinemez.");
      }
      db.prepare("DELETE FROM inventory_balances WHERE workspace_id = ? AND product_id = ?").run(workspaceId, id);
      db.prepare("DELETE FROM products WHERE id = ? AND workspace_id = ?").run(id, workspaceId);
    });
    transaction.immediate();
    return reply.code(204).send();
  });

  app.get("/api/warehouses", async request => listWarehouses(getWorkspaceId(request), parse(warehouseListQuerySchema, request.query)));

  app.post("/api/warehouses", async (request, reply) => {
    const workspaceId = getWorkspaceId(request);
    const input = parse(createWarehouseSchema, request.body);
    const id = randomUUID();
    db.prepare("INSERT INTO warehouses (id, workspace_id, code, name, address, location) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, workspaceId, input.code, input.name, input.address ?? null, input.location ?? null);
    const warehouse = db.prepare(`
      SELECT id, code, name, address, location, archived, created_at AS createdAt FROM warehouses WHERE id = ? AND workspace_id = ?
    `).get(id, workspaceId);
    return reply.code(201).send(warehouse);
  });

  app.patch("/api/warehouses/:id", async (request) => {
    const workspaceId = getWorkspaceId(request);
    const { id } = parse(idParamsSchema, request.params);
    const input = parse(updateWarehouseSchema, request.body);
    const existing = db.prepare("SELECT code, name, address, location, archived FROM warehouses WHERE id = ? AND workspace_id = ?").get(id, workspaceId) as {
      code: string; name: string; address: string | null; location: string | null; archived: number;
    } | undefined;
    if (!existing) throw new AppError(404, "WAREHOUSE_NOT_FOUND", "Depo bulunamadı.");

    const nextArchived = input.archived ?? Boolean(existing.archived);
    if (nextArchived && !existing.archived) {
      const stock = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS quantity FROM inventory_balances WHERE workspace_id = ? AND warehouse_id = ?")
        .get(workspaceId, id) as { quantity: number };
      if (stock.quantity > 0) throw new AppError(409, "WAREHOUSE_HAS_STOCK", "Arşivlemeden önce bu depodaki stokları sıfırlayın.");
    }

    db.prepare("UPDATE warehouses SET code = ?, name = ?, address = ?, location = ?, archived = ? WHERE id = ? AND workspace_id = ?")
      .run(input.code ?? existing.code, input.name ?? existing.name,
        input.address === undefined ? existing.address : input.address,
        input.location === undefined ? existing.location : input.location, nextArchived ? 1 : 0, id, workspaceId);
    return db.prepare(`SELECT id, code, name, address, location, archived, created_at AS createdAt FROM warehouses WHERE id = ? AND workspace_id = ?`)
      .get(id, workspaceId);
  });

  app.get("/api/inventory", async request => listInventory(getWorkspaceId(request), parse(inventoryQuerySchema, request.query)));
  app.get("/api/stock-movements", async request => listMovements(getWorkspaceId(request), parse(movementListQuerySchema, request.query)));

  app.get("/api/stock-counts", async request =>
    listStockCounts(getWorkspaceId(request), parse(countListQuerySchema, request.query)));

  app.post("/api/stock-counts", async (request, reply) => {
    const { warehouseId } = parse(startCountSchema, request.body);
    const { count, created } = startStockCount(getWorkspaceId(request), warehouseId);
    return reply.code(created ? 201 : 200).send(count);
  });

  app.get("/api/stock-counts/:id/items", async request => {
    const { id } = parse(idParamsSchema, request.params);
    return listStockCountItems(getWorkspaceId(request), id, parse(countItemsQuerySchema, request.query));
  });

  app.patch("/api/stock-counts/:id/items", async request => {
    const { id } = parse(idParamsSchema, request.params);
    return saveStockCountItems(getWorkspaceId(request), id, parse(saveCountItemsSchema, request.body));
  });

  app.post("/api/stock-counts/:id/finish", async request => {
    const { id } = parse(idParamsSchema, request.params);
    const actor = getRequestUser(request);
    return finishStockCount(actor.workspaceId, actor, id, parse(finishCountSchema, request.body));
  });

  app.get("/api/reservations", async request =>
    listReservations(getWorkspaceId(request), parse(reservationQuerySchema, request.query)));
  app.post("/api/reservations", async (request, reply) => {
    const actor = getRequestUser(request);
    return reply.code(201).send(createReservation(actor.workspaceId, actor, parse(reservationSchema, request.body)));
  });
  for (const action of ["ship", "cancel"] as const) {
    app.post(`/api/reservations/:id/${action}`, async request => {
      const actor = getRequestUser(request);
      return closeReservation(actor.workspaceId, actor, parse(idParamsSchema, request.params).id, action);
    });
  }

  app.post("/api/stock-movements", async (request, reply) => {
    const actor = getRequestUser(request);
    const input = parse(createMovementSchema, request.body);
    const result = createStockMovement(actor.workspaceId, actor, input);
    return reply.code(201).send(result);
  });

  app.post("/api/inventory/adjustments", async (request, reply) => {
    const actor = getRequestUser(request);
    const input = parse(adjustmentSchema, request.body);
    const result = adjustInventory(actor.workspaceId, actor, input);
    return reply.code(201).send(result);
  });

  app.post("/api/transfers", async (request, reply) => {
    const actor = getRequestUser(request);
    const input = parse(transferSchema, request.body);
    const result = transferStock(actor.workspaceId, actor, input);
    return reply.code(201).send(result);
  });
}
