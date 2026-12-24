import { createHash, randomBytes } from "node:crypto";

const token = "bs_" + randomBytes(32).toString("hex");
const sha256 = createHash("sha256").update(token).digest("hex");
console.log("Private agent token (save securely):", token);
console.log("Server entry for SCAN_API_KEYS:", JSON.stringify([{ sha256, scopes: ["boms:read"] }]));
