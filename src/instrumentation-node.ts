// Node.js only (loaded from instrumentation.ts).
import { getDb } from "./lib/db";

if (process.env.NEXT_PHASE !== "phase-production-build") {
  try {
    getDb();
    console.log("[erp] Database OK: CRM schema version matches.");
  } catch (e) {
    console.error(`[erp] Not starting: ${(e as Error).message}`);
    process.exit(1);
  }
}
