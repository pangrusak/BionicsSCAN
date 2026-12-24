import assert from "node:assert/strict";

const origin = new URL(process.env.SCAN_ORIGIN);
assert.equal(origin.protocol, "https:");
assert.ok(process.env.SCAN_AGENT_TOKEN, "Set SCAN_AGENT_TOKEN in the shell");

async function check(path, status, authenticated = true, method = "GET") {
  const response = await fetch(new URL("/api/v1/" + path, origin), {
    method, redirect: "error", signal: AbortSignal.timeout(15000),
    headers: authenticated ? { Authorization: "Bearer " + process.env.SCAN_AGENT_TOKEN } : {},
  });
  assert.equal(response.status, status, method + " " + path + " returned " + response.status);
  if (status === 405) return;
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  return response.json();
}

await check("boms", 401, false);
await check("boms", 405, true, "POST");
await check("boms?limit=101", 400);
const first = await check("boms?limit=1", 200);
assert.equal(first.data.length, 1, "Expected a published BOM line");
const { id, sku } = first.data[0];
const search = await check("boms?" + new URLSearchParams({ q: sku, id }), 200);
assert.deepEqual(search.data, first.data);
console.log("BOM authentication, read-only access, pagination and SKU search passed.");
