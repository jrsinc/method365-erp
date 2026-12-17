/**
 * The CRM owns every shared table and runs the migrations. It stamps the database with its schema version
 * (`PRAGMA user_version`, set at the end of the CRM's migrate()). The ERP only runs against the exact version
 * it was built and tested for: when the CRM changes a shared table it raises the number, and the ERP must be
 * updated to match (update the CRM first, then the ERP).
 */
export const EXPECTED_CRM_SCHEMA_VERSION = 1;

/** The ERP's own tables (all named erp_*). Raise when an ERP migration is added in db.ts. */
export const ERP_SCHEMA_VERSION = 14;

export class SchemaMismatchError extends Error {
  constructor(public found: number) {
    super(
      found === 0
        ? "The CRM database has no schema version yet. Update and start the CRM first (it stamps the version), then start the ERP."
        : `The CRM database is at schema version ${found}, but this ERP build expects ${EXPECTED_CRM_SCHEMA_VERSION}. ` +
          (found > EXPECTED_CRM_SCHEMA_VERSION ? "Update the ERP to the release that matches the CRM." : "Update the CRM first."),
    );
    this.name = "SchemaMismatchError";
  }
}
