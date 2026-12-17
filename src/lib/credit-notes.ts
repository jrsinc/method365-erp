// Credit notes to customers, e.g. after a customer rejects a shipment and it comes back under an RA.
import "server-only";
import { all, get } from "./db";

export type CnLine = { product_id: string | null; description: string; lot: string | null; qty: number; unit_price: number };
export type CreditNote = {
  id: string; number: string; status: string; return_id: string | null; shipment_id: string | null; so_id: string | null; account_id: string | null;
  bill_to: string | null; currency: string | null; reason: string | null; lines: string; total: number;
  issued_by: string | null; issued_at: string | null; created_by: string; created_at: string;
  account_name: string | null; so_number: string | null; customer_po: string | null; return_number: string | null; shipment_number: string | null; invoice_no: string | null;
};
const SELECT = `SELECT c.*, a.name AS account_name, so.number AS so_number, so.customer_po, r.number AS return_number, sh.number AS shipment_number, sh.invoice_no
  FROM erp_credit_notes c LEFT JOIN accounts a ON a.id = c.account_id LEFT JOIN sales_orders so ON so.id = c.so_id
  LEFT JOIN erp_returns r ON r.id = c.return_id LEFT JOIN erp_shipments sh ON sh.id = c.shipment_id`;
export const getCreditNote = (id: string) => get<CreditNote>(`${SELECT} WHERE c.id = ?`, id) ?? null;
export const listCreditNotes = () => all<CreditNote>(`${SELECT} ORDER BY c.created_at DESC LIMIT 300`);
export const creditNotesOfReturn = (returnId: string) => all<{ id: string; number: string; status: string; total: number; currency: string | null }>(
  "SELECT id, number, status, total, currency FROM erp_credit_notes WHERE return_id = ? AND status <> 'Cancelled' ORDER BY created_at", returnId);
export const cnLines = (c: Pick<CreditNote, "lines">): CnLine[] => { try { return JSON.parse(c.lines) as CnLine[]; } catch { return []; } };
export const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
