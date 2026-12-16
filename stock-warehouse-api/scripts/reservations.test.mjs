import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const directory = mkdtempSync(join(tmpdir(), "stokpilot-reservations-"));
process.env.DATABASE_PATH = join(directory, "reservations.sqlite");
process.env.PUBLIC_ORIGIN = "http://localhost";
const { db } = await import("../dist/db.js");
const { buildApp } = await import("../dist/app.js");
const app = await buildApp();
app.log.level = "silent";
after(async () => {
  await app.close();
  db.close();
  for (const name of readdirSync(directory)) unlinkSync(join(directory, name));
  rmdirSync(directory);
});

function workspace() {
  const id = randomUUID();
  db.prepare("INSERT INTO workspaces (id, name) VALUES (?, 'Rezervasyon testi')").run(id);
  return id;
}

function session(workspaceId, role) {
  const id = randomUUID(), token = randomUUID();
  db.prepare("INSERT INTO users (id,email,full_name,password_hash,workspace_id,role) VALUES (?,?,?,'unused',?,?)")
    .run(id, id + "@example.test", role, workspaceId, role);
  db.prepare("INSERT INTO sessions (id,user_id,expires_at) VALUES (?,?,'2100-01-01')")
    .run(createHash("sha256").update(token).digest("hex"), id);
  const headers = { cookie: "stokpilot_session=" + token, origin: "http://localhost", host: "localhost" };
  return async (path, payload, expected) => {
    const response = await app.inject({ method: payload ? "POST" : "GET", url: "/api" + path, headers, payload });
    const valid = expected ? response.statusCode === expected : response.statusCode >= 200 && response.statusCode < 300;
    assert.ok(valid, path + " " + response.statusCode + " " + response.body);
    return response.body ? response.json() : null;
  };
}

async function setup() {
  const id = workspace();
  const admin = session(id, "admin");
  const operator = session(id, "operator");
  const product = await admin("/products", { name: "Koli", sku: randomUUID().slice(0, 18), cost: 77 });
  const depot = await admin("/warehouses", { name: "Ana depo", code: randomUUID().slice(0, 18) });
  const pair = { productId: product.id, warehouseId: depot.id };
  const receive = (quantity, lotCode, expiresOn) =>
    admin("/stock-movements", { ...pair, quantity, lotCode, expiresOn, type: "INBOUND" });
  const check = async (physical, held, free) => {
    const row = (await admin("/inventory")).items.find(item => item.warehouseId === depot.id);
    assert.deepEqual([row.quantity, row.reserved, row.available], [physical, held, free]);
  };
  return { id, admin, operator, pair, receive, check };
}

test("reservations allocate valid lots in expiry order and protect them until a single shipment", async () => {
  const { admin, operator, pair, receive, check } = await setup();
  const second = await admin("/warehouses", { name: "İkinci depo", code: randomUUID().slice(0, 18) });
  await receive(2, "OLD", "2000-01-01");
  await receive(5, "LATE", "2099-01-01");
  await receive(3, "FIRST", "2098-01-01");
  const input = { ...pair, quantity: 5, requestId: randomUUID(), reference: "Sipariş 123" };
  const { id } = await operator("/reservations", input, 201);
  assert.equal((await operator("/reservations", input)).id, id);
  const list = await admin("/reservations?status=ACTIVE&q=123");
  assert.equal(list.pagination.total, 1);
  assert.equal(list.items[0].expiresOn, "2098-01-01");
  assert.deepEqual(Object.fromEntries(list.items[0].lots.map(lot => [lot.code, lot.quantity])), { FIRST: 3, LATE: 2 });
  await check(10, 5, 3);
  await admin("/reservations", { ...pair, quantity: 4, requestId: randomUUID() }, 409);
  await admin("/stock-movements", { ...pair, quantity: 1, type: "OUTBOUND", lotCode: "FIRST" }, 409);
  await admin("/inventory/adjustments", { ...pair, countedQuantity: 2, lotCode: "FIRST" }, 409);
  await admin("/transfers", { productId: pair.productId, sourceWarehouseId: pair.warehouseId,
    targetWarehouseId: second.id, quantity: 4, lotCode: "LATE" }, 409);
  await admin("/stock-movements", { ...pair, quantity: 3, type: "OUTBOUND" });
  await check(7, 5, 0);
  await admin("/reservations/" + id + "/ship", {});
  await operator("/reservations/" + id + "/ship", {}, 409);
  await check(2, 0, 0);
  assert.equal((await admin("/reservations?status=SHIPPED")).items[0].id, id);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM stock_movements WHERE reference_id = ? AND type = 'OUTBOUND'").get(id).n, 1);
});

test("untracked reservations respect workspace and role boundaries and release on cancellation or expiry", async () => {
  const { id, admin, operator, pair, receive, check } = await setup();
  const viewer = session(id, "viewer"), foreign = session(workspace(), "admin");
  await receive(6);
  const input = { ...pair, quantity: 4, requestId: randomUUID() };
  await viewer("/reservations", input, 403);
  const first = await admin("/reservations", input);
  const cancel = "/reservations/" + first.id + "/cancel";
  await viewer(cancel, {}, 403);
  await foreign(cancel, {}, 404);
  assert.equal((await foreign("/reservations")).pagination.total, 0);
  await admin("/inventory/adjustments", { ...pair, countedQuantity: 3 }, 409);
  await check(6, 4, 2);
  await operator(cancel, {});
  await check(6, 0, 6);
  await operator("/reservations/" + first.id + "/ship", {}, 409);
  const second = await operator("/reservations", { ...input, requestId: randomUUID(), expiresOn: "2099-01-01" });
  db.prepare("UPDATE stock_reservations SET expires_on = '2000-01-01' WHERE id = ?").run(second.id);
  await check(6, 0, 6);
  assert.equal((await admin("/reservations?status=EXPIRED")).items[0].id, second.id);
  await admin("/reservations/" + second.id + "/ship", {}, 409);
  await admin("/stock-movements", { ...pair, quantity: 6, type: "OUTBOUND" });
  await check(0, 0, 0);
});

test("mixed allocations survive later receipts and reduce stock used for reorder suggestions", async () => {
  const { admin, pair, receive, check } = await setup();
  await receive(3, "ORIGINAL", "2099-01-01");
  await receive(4);
  db.prepare("UPDATE products SET minimum_stock_quantity = 5 WHERE id = ?").run(pair.productId);
  const input = { ...pair, quantity: 6, requestId: randomUUID() };
  const { id } = await admin("/reservations", input);
  await admin("/reservations", { ...input, quantity: 1 }, 409);
  await check(7, 6, 1);
  const suggestion = (await admin("/reorder-suggestions")).items[0];
  assert.deepEqual([suggestion.available, suggestion.suggestedQuantity], [1, 4]);
  await receive(2, "NEW", "2097-01-01");
  await admin("/reservations/" + id + "/ship", {});
  await check(3, 0, 3);
  assert.deepEqual((await admin("/stock-lots")).items.map(row => [row.code, row.quantity]), [["NEW", 2]]);
});
