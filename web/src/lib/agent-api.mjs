import { createHash, timingSafeEqual } from "node:crypto";

// Only these columns can leave the server. Never spread an upstream object.
const columns = new Map([
  ["boms", ["id", "bomId", "name", "sku", "quantity", "unit"]],
  ["parts", ["id", "name", "sku", "category"]],
  ["hardware-skus", ["id", "name", "sku", "category"]],
  ["stock-sizes", ["id", "material", "size", "unit"]],
  ["materials", ["id", "material", "size", "quantity", "unit"]],
  ["inventory", ["id", "inventoryType", "size", "quantity", "barcode"]],
]);

function reply(status, body) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };
  if (status === 401) headers["WWW-Authenticate"] = "Bearer";
  return Response.json(body, { status, headers });
}

function authorize(request, resource, config) {
  const match = /^Bearer (bs_[0-9a-f]{64})$/i.exec(request.headers.get("authorization") ?? "");
  if (!match) return 401;
  const digest = createHash("sha256").update(match[1]).digest();
  const keys = JSON.parse(config ?? "[]");
  if (!Array.isArray(keys) || !keys.every(key =>
    /^[a-f0-9]{64}$/.test(key.sha256) && Array.isArray(key.scopes) &&
    key.scopes.every(scope => [...columns.keys()].some(name => scope === name + ":read"))
  )) throw new Error("Invalid key configuration");
  const key = keys.find(entry => timingSafeEqual(digest, Buffer.from(entry.sha256, "hex")));
  if (!key) return 401;
  return key.scopes.includes(resource + ":read") ? 200 : 403;
}

async function catalogRows(resource, env, listInventory) {
  // With no external catalog, the four existing scanner categories are available.
  // Once a catalog is configured its publication decisions are authoritative.
  if (!env.SCAN_CATALOG_URL && !env.SCAN_CATALOG_JSON &&
      (resource === "parts" || resource === "hardware-skus")) {
    const items = await listInventory();
    return items.map(item => ({
      id: item.id, sku: item.barcode, name: item.name, category: item.inventoryType,
    }));
  }
  let catalog;
  if (env.SCAN_CATALOG_URL) {
    const url = new URL(env.SCAN_CATALOG_URL);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error();
    const response = await fetch(url, {
      headers: env.SCAN_CATALOG_TOKEN ? { Authorization: "Bearer " + env.SCAN_CATALOG_TOKEN } : {},
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error();
    catalog = await response.json();
  } else {
    catalog = JSON.parse(env.SCAN_CATALOG_JSON);
  }
  if (!Array.isArray(catalog[resource])) throw new Error();
  return catalog[resource].filter(row => row?.published === true);
}

function project(row, fields) {
  const result = {};
  for (const field of fields) {
    const value = row[field];
    if (field === "quantity") {
      if (!Number.isFinite(value) || value < 0) throw new Error();
    } else if (field === "size" && Number.isFinite(value)) {
      if (value <= 0) throw new Error();
    } else if (typeof value !== "string" || !value.trim() || value.length > 256) {
      throw new Error();
    }
    result[field] = value;
  }
  return result;
}

function parseQuery(url, fields) {
  const params = new URL(url).searchParams;
  const filters = new Map();
  for (const [key, value] of params) {
    if (!value.trim() || value.length > 256 || params.getAll(key).length !== 1) return null;
    if (fields.includes(key)) filters.set(key, value.toLowerCase());
    else if (!["q", "page", "limit"].includes(key)) return null;
  }
  const page = params.get("page") ?? "1";
  const limit = params.get("limit") ?? "25";
  if (!/^[1-9]\d{0,8}$/.test(page) || !/^(?:[1-9]\d?|100)$/.test(limit)) return null;
  const q = params.get("q")?.trim().toLowerCase();
  return {
    page: Number(page), limit: Number(limit),
    matches(row) {
      for (const [key, value] of filters) {
        if (String(row[key]).toLowerCase() !== value) return false;
      }
      return !q || Object.values(row).some(value => String(value).toLowerCase().includes(q));
    },
  };
}

export async function readCollection(request, resource, listInventory, env = process.env) {
  const fields = columns.get(resource);
  if (!fields) return reply(404, { error: "unknown_resource" });
  try {
    const status = authorize(request, resource, env.SCAN_API_KEYS);
    if (status !== 200) return reply(status, { error: status === 401 ? "unauthorized" : "forbidden" });
    const query = parseQuery(request.url, fields);
    if (!query) return reply(400, { error: "invalid_query" });
    const rows = resource === "inventory" ? await listInventory() : await catalogRows(resource, env, listInventory);
    const projected = rows.map(row => project(row, fields));
    if (new Set(projected.map(row => row.id)).size !== projected.length) throw new Error();
    const results = projected.filter(query.matches);
    results.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const { page, limit } = query;
    const start = (page - 1) * limit;
    return reply(200, {
      data: results.slice(start, start + limit),
      pagination: { page, limit, total: results.length, hasMore: start + limit < results.length },
    });
  } catch {
    return reply(503, { error: "source_unavailable" });
  }
}
