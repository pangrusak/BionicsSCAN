# Read-only agent API

Use the origin of the existing BionicsSCAN Next.js deployment. The BOM website may be hosted separately. No web login, cookies or browser automation are needed. Keys grant only the specified collection reads. They cannot update stock or authorize website requests.

## Configure access

1. From `web/` run `node scripts/issue-api-key.mjs` privately once per integration. Store the token in the agent's secret store. Never include it in a URL, prompt, logs or source control.
2. In the existing Vercel project with root `web`, set the server variable `SCAN_API_KEYS` to the printed JSON array. Append entries to the same array for more agents. The server stores SHA-256 digests. The generated scope is `boms:read`. Add only the scopes the agent needs. All rows in a granted collection are visible to that agent.
3. Keep the website credentials and Bionic Inventory configuration unchanged. Configure the catalog below, then redeploy. To revoke a key, remove its entry and redeploy. Restrict access to previous deployments that still hold old settings. Use separate preview credentials.
4. Give the agent the deployment origin and configure its HTTP client to send the secret using the Bearer scheme over HTTPS. A browsing tool that cannot set headers will need an HTTP integration.

## Collections

Each path accepts GET. The scope is the final path segment followed by `:read`.

| Path | Returned fields and exact filters | Source |
| --- | --- | --- |
| `/api/v1/boms` | id, bomId, name, sku, quantity, unit | Published BOM lines. Filter by bomId to retrieve one BOM across pages. |
| `/api/v1/parts` | id, name, sku, category | Published parts including COTS |
| `/api/v1/hardware-skus` | id, name, sku, category | Published hardware |
| `/api/v1/stock-sizes` | id, material, size, unit | Available stock dimensions |
| `/api/v1/materials` | id, material, size, quantity, unit | Measured material on hand |
| `/api/v1/inventory` | id, inventoryType, size, quantity, barcode | Live Bionic Inventory scanner items |

With no catalog configured, parts and hardware return scanner items using their barcode as SKU and scanner type as category. This covers belts, gears and sprockets. Grant those scopes only if the scanner catalog may be shared. Live quantities require `inventory:read`. The inventory endpoint uses the existing server-side Bionic Inventory client and its four supported categories. The agent never receives the backend token.

Add `q` for a case-insensitive substring match across returned values. Field filters are case-insensitive exact matches. All conditions must match. Each parameter may appear once. Values must contain 1–256 characters. Results sort by unique string id. Page numbers start at 1 and `limit` defaults to 25 with a maximum of 100. Keep the same filters and increment `page` while `hasMore` is true. Changes to the source between requests can shift page boundaries.

```sh
# Set SCAN_ORIGIN and SCAN_AGENT_TOKEN securely in the client environment.
curl -fsS -H "Authorization: Bearer $SCAN_AGENT_TOKEN" \
  "$SCAN_ORIGIN/api/v1/boms?bomId=demo&q=bolt&page=1&limit=10"
curl -fsS -H "Authorization: Bearer $SCAN_AGENT_TOKEN" \
  "$SCAN_ORIGIN/api/v1/parts?category=COTS"
curl -fsS -H "Authorization: Bearer $SCAN_AGENT_TOKEN" \
  "$SCAN_ORIGIN/api/v1/inventory?inventoryType=GEAR"
```

Example response using synthetic data

```json
{
  "data": [{"id":"line1","bomId":"demo","name":"Bolt","sku":"C-12","quantity":2,"unit":"ea"}],
  "pagination": {"page":1,"limit":10,"total":1,"hasMore":false}
}
```

A successful search with no matches returns 200 and an empty data array. GET errors have the form `{"error":"forbidden"}`. Codes are 400 invalid_query, 401 unauthorized, 403 forbidden, 404 unknown_resource and 503 source_unavailable. Check server configuration, credentials and dataset validity on 503. Unsupported writes receive 405 from Next.js.

## Supply approved catalog data

The inventory client contract documents quantities and part metadata. It does not establish a BOM endpoint. The following is the **input format for this adapter**. Confirm the upstream export and map its records to this format before enabling BOM access. Do not point the adapter at an HTML page or pass a producer token to an agent.

Set `SCAN_CATALOG_URL` to a trusted HTTPS JSON export. Optional `SCAN_CATALOG_TOKEN` is sent as a Bearer token only to that URL. Redirects are rejected. Alternatively set `SCAN_CATALOG_JSON` to a small JSON snapshot in the server environment. The URL takes precedence. The whole export is read on each catalog request and filtered in memory, so use a bounded export. Snapshot updates require redeployment.

Example input with synthetic records

```json
{
  "boms": [{"published":true,"id":"line1","bomId":"demo","name":"Bolt","sku":"C-12","quantity":2,"unit":"ea"}],
  "parts": [{"published":true,"id":"part1","name":"Bolt","sku":"C-12","category":"COTS"}],
  "hardware-skus": [{"published":true,"id":"sku1","name":"Bolt","sku":"C-12","category":"Fastener"}],
  "stock-sizes": [{"published":true,"id":"size1","material":"Aluminum","size":"1x2","unit":"in"}],
  "materials": [{"published":true,"id":"lot1","material":"Aluminum","size":"1x2 in","quantity":1.5,"unit":"ft"}]
}
```

Only rows marked `published: true` are eligible. Review every returned field for disclosure before publishing. Extra metadata, notes and actors are excluded from output and search. Each listed field is required. Use unique string IDs per collection, nonblank strings of at most 256 characters, positive numeric or descriptive sizes and nonnegative numeric quantities.

There is no confirmed metal count. Omit the materials collection until measured data exists. Record grade and form in material, dimensions with units in size, and the measured balance and its unit separately. Keep different grades, sizes and units separate. Stock dimensions alone give no evidence of quantities. No Lexan data is assumed. An omitted collection returns 503, while an explicitly empty array means a known empty dataset. No scanner schema change or database migration is needed.

## Verify

Run `node --test tests/agent-api.test.mjs` with Node 22.19+ for standalone HTTP tests using paired streams, fixtures and a mocked export. Run `npm run verify` with dependencies installed for the full application.

After deployment set `SCAN_ORIGIN` to the HTTPS origin and `SCAN_AGENT_TOKEN` to a key with BOM access in a private shell. Run `node scripts/check-agent-api.mjs`. It expects at least one published line, checks rejection of anonymous and write requests, and searches for the first line by SKU and ID without printing records or credentials.
