import { Barcode } from "@/lib/barcode";

const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** DD-MMM-YYYY as on the SOP forms (fixed English months; the browser locale would print "SEPT"). */
export const dmy = (d: string | null | undefined) => {
  if (!d) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m && +m[2] >= 1 && +m[2] <= 12 ? `${m[3]}-${MON[+m[2] - 1]}-${m[1]}` : d;
};
export const Box = ({ on }: { on: boolean }) => <span className="box">{on ? "✓" : ""}</span>;

/** Controlled-form header block (MST/001 style): form number, version / effective date, title / related SOP, QR to the record. */
export function FormHeader({ f, qr, record }: { f: { number: string; version: string; title: string; sop: string; effective: string }; qr: string; record: string }) {
  return (
    <table className="form mb-2">
      <tbody>
        <tr>
          <td rowSpan={3} style={{ width: "22%", textAlign: "center", verticalAlign: "middle", fontWeight: 700 }}>JRS</td>
          <td className="lbl">Form number</td><td>{f.number}</td>
          <td rowSpan={3} style={{ width: "18%", textAlign: "center" }}><Barcode svg={qr} className="h-20 w-20" /><div style={{ fontSize: "7pt" }}>{record}</div></td>
        </tr>
        <tr><td className="lbl">Form version / effective date</td><td>{f.version} / {f.effective}</td></tr>
        <tr><td className="lbl">Form title / related SOP</td><td><b>{f.title}</b> / {f.sop}</td></tr>
      </tbody>
    </table>
  );
}

export function PageFooter({ f, record }: { f: { number: string; version: string }; record: string }) {
  return <style>{`@page { @bottom-left { content: "Form No.: ${f.number}  Version ${f.version}   ·   ${record}"; font: 8pt Arial, sans-serif; } }`}</style>;
}
