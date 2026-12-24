import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { duplexPair } from "node:stream";
import test from "node:test";
import { readCollection } from "../src/lib/agent-api.mjs";

const token = "bs_" + randomBytes(32).toString("hex");
const sha256 = createHash("sha256").update(token).digest("hex");
const line = { id: "a", bomId: "robot", sku: "C-12", name: "Bolt", quantity: 2, unit: "ea" };
const part = { id: "b", name: "Bolt", category: "COTS", sku: "C-12" };
const stock = { id: "c", material: "Aluminum", size: "1x2", unit: "in" };
const catalog = {
  boms: [
    { ...line, id: "z", published: true },
    { ...line, published: true, notes: "private" },
    { ...line, id: "hidden" },
  ],
  parts: [{ ...part, published: true }],
  "hardware-skus": [{ ...part, published: true }],
  "stock-sizes": [{ ...stock, published: true }],
  materials: [{ ...stock, unit: "ft", quantity: 1.5, published: true }],
};
const env = {
  SCAN_API_KEYS: JSON.stringify([{ sha256, scopes: [...Object.keys(catalog), "inventory"].map(k => k + ":read") }]),
  SCAN_CATALOG_JSON: JSON.stringify(catalog),
};
const inventory = async resource => resource === "inventory" ? [
  { id: "d", inventoryType: "GEAR", size: 30, quantity: 5, barcode: "G30", actor: "private", name: "Gear 30T" },
] : [{ id: "d", name: "Gear 30T", sku: "G30", category: "GEAR" }];

// Run Node's HTTP/1.1 client and server over paired streams, without binding a port.
function get(path, config = env, auth = "Bearer " + token, list = inventory) {
  return new Promise((resolve, reject) => {
    const [client, socket] = duplexPair();
    const server = createServer(async (req, res) => {
      const url = new URL(req.url, "http://localhost");
      const resource = url.pathname.split("/").pop();
      const response = await readCollection(new Request(url, { headers: req.headers }), resource, list, config);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    });
    server.emit("connection", socket);
    const req = request({
      path: "/api/v1/" + path, createConnection: () => client,
      headers: { ...(auth ? { authorization: auth } : {}), cookie: "session=irrelevant", connection: "close" },
    }, async res => {
      let raw = "";
      for await (const chunk of res) raw += chunk;
      resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(raw) });
    });
    req.on("error", reject);
    req.end();
  });
}

test("HTTP BOM search, stable pages, explicit publication and field filtering", async () => {
  const result = await get("boms?q=BOL&bomId=ROBOT&limit=1");
  assert.equal(result.status, 200);
  assert.match(result.headers["content-type"], /application\/json/);
  assert.match(result.headers["cache-control"], /no-store/);
  assert.deepEqual(result.body, {
    data: [line], pagination: { page: 1, limit: 1, total: 2, hasMore: true },
  });
  assert.equal((await get("boms?page=2&limit=1")).body.data[0].id, "z");
  assert.equal((await get("boms?q=private")).body.pagination.total, 0);
});

test("HTTP collection filters and live inventory projection", async () => {
  for (const route of ["parts?category=cots", "hardware-skus?sku=C-12"]) {
    assert.deepEqual((await get(route)).body.data, [part]);
  }
  assert.deepEqual((await get("stock-sizes?material=aluminum")).body.data, [stock]);
  assert.equal((await get("materials?size=1x2")).body.data[0].quantity, 1.5);
  assert.deepEqual((await get("inventory?inventoryType=gear")).body.data,
    [{ id: "d", inventoryType: "GEAR", size: 30, quantity: 5, barcode: "G30" }]);
});

test("reject missing, revoked, wrong and insufficient credentials before reading", async () => {
  for (const auth of ["", "Bearer bs_" + "0".repeat(64)]) {
    assert.equal((await get("boms", env, auth)).status, 401);
  }
  assert.equal((await get("boms", {})).status, 401);
  const restricted = { SCAN_API_KEYS: JSON.stringify([{ sha256, scopes: ["boms:read"] }]) };
  assert.equal((await get("inventory", restricted)).status, 403);
  assert.equal((await get("history")).status, 404);
});

test("reject ambiguous, invalid and unbounded queries", async () => {
  for (const query of ["page=0", "limit=101", "limit=2.5", "q=x&q=y", "actor=x", "q="]) {
    assert.equal((await get("boms?" + query)).status, 400);
  }
});

test("missing datasets and source failures are sanitized, empty datasets are explicit", async () => {
  const configured = SCAN_CATALOG_JSON => ({ ...env, SCAN_CATALOG_JSON });
  assert.equal((await get("materials", configured("{}"))).status, 503);
  assert.deepEqual((await get("materials", configured('{"materials":[]}'))).body.data, []);
  const result = await get("inventory", env, undefined, async () => { throw new Error("private"); });
  assert.equal(result.status, 503);
  assert.deepEqual(result.body, { error: "source_unavailable" });
});

test("scanner catalog fallback omits quantities and respects configured publication", async () => {
  for (const resource of ["parts", "hardware-skus"]) {
    const result = await get(resource, { SCAN_API_KEYS: env.SCAN_API_KEYS });
    assert.deepEqual(result.body.data, [{ id: "d", name: "Gear 30T", sku: "G30", category: "GEAR" }]);
    assert.equal((await get(resource, { ...env, SCAN_CATALOG_JSON: "{}" })).status, 503);
  }
});

test("approved HTTPS feed receives only its server token, never the agent key", async t => {
  const url = "https://catalog.example/export";
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json(catalog));
  const result = await get("boms?sku=C-12", { ...env, SCAN_CATALOG_URL: url, SCAN_CATALOG_TOKEN: "feed" });
  assert.equal(result.status, 200);
  const [target, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(String(target), url);
  assert.deepEqual(init.headers, { Authorization: "Bearer feed" });
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
});
