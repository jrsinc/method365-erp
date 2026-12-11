/**
 * Runs once when the server starts. The ERP refuses to start unless the database exists and the CRM's schema version
 * is the one this build expects (src/lib/schema.ts). The check repeats every minute while running (src/lib/db.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
