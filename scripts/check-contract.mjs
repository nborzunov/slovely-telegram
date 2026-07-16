import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../typescript/src/generated/api.ts", import.meta.url), "utf8");
const requiredPaths = ["/health", "/ready", "/v1/users/{user_id}/upsert"];
const missing = requiredPaths.filter((path) => !source.includes(`\"${path}\"`));
if (missing.length > 0) throw new Error(`Generated REST contract is missing: ${missing.join(", ")}`);
process.stdout.write(`Telegram REST contract contains ${requiredPaths.length} required paths.\n`);
