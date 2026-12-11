import { Barcode } from "@/lib/barcode";

export const dmy = (d: string | null | undefined) => {
  if (!d) return "";
  const t = new Date(d.slice(0, 10) + "T00:00:00Z");
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).toUpperCase().replace(/ /g, "-");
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
