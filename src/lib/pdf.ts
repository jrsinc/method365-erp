// Minimal PDF writer for photo reports: US Letter pages, a text header, one JPEG photo per page.
// No dependency. JPEGs are embedded as-is (DCTDecode); text uses the built-in Helvetica font.
import "server-only";

export type PdfPhoto = { jpeg: Buffer; caption: string };

/** Width and height from a JPEG's SOF marker, or null if it isn't a baseline/progressive JPEG. */
export function jpegSize(b: Buffer): { w: number; h: number; comps: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = b.readUInt16BE(i + 2);
    if ((m >= 0xc0 && m <= 0xc3) || (m >= 0xc5 && m <= 0xc7) || (m >= 0xc9 && m <= 0xcb) || (m >= 0xcd && m <= 0xcf)) {
      return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), comps: b[i + 9] };
    }
    i += 2 + len;
  }
  return null;
}

// PDF strings: Helvetica with standard encoding, so keep printable ASCII only.
const pdfText = (s: string) => s.normalize("NFKD").replace(/[–—]/g, "-").replace(/[^\x20-\x7e]/g, "").replace(/[\\()]/g, (c) => `\\${c}`);

/** Builds the PDF: every page repeats the header lines, then the photo (fitted, aspect kept) and its caption. */
export function photoPdf(header: string[], photos: PdfPhoto[]): Buffer {
  const W = 612, H = 792, M = 36;
  const objs: (Buffer | string)[] = [];
  const add = (o: Buffer | string) => { objs.push(o); return objs.length; };
  const catalog = add(""), pages = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  const list = photos.length ? photos : [null];
  list.forEach((p, n) => {
    const lines: string[] = [];
    let y = H - M - 14;
    header.forEach((t, k) => { lines.push(`BT /${k === 0 ? "F2" : "F1"} ${k === 0 ? 14 : 10} Tf ${M} ${y} Td (${pdfText(t)}) Tj ET`); y -= k === 0 ? 18 : 13; });
    lines.push(`0.6 w ${M} ${y + 4} m ${W - M} ${y + 4} l S`);
    let xobj = "";
    if (p) {
      const size = jpegSize(p.jpeg);
      const top = y - 8, bottom = M + 26;
      if (size) {
        const img = add(Buffer.concat([
          Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${size.w} /Height ${size.h} /ColorSpace /${size.comps === 1 ? "DeviceGray" : size.comps === 4 ? "DeviceCMYK" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`),
          p.jpeg, Buffer.from("\nendstream"),
        ]));
        const s = Math.min((W - 2 * M) / size.w, (top - bottom) / size.h);
        const w = size.w * s, h = size.h * s;
        lines.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((W - w) / 2).toFixed(2)} ${(top - h).toFixed(2)} cm /Im0 Do Q`);
        xobj = ` /XObject << /Im0 ${img} 0 R >>`;
      }
      lines.push(`BT /F1 9 Tf ${M} ${M + 8} Td (${pdfText(`${p.caption}   -   page ${n + 1} of ${list.length}`)}) Tj ET`);
    } else {
      lines.push(`BT /F1 12 Tf ${M} ${y - 30} Td (No photos yet.) Tj ET`);
    }
    const content = lines.join("\n");
    const c = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${font} 0 R /F2 ${bold} 0 R >>${xobj} >> /Contents ${c} 0 R >>`));
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    const body = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), typeof o === "string" ? Buffer.from(o, "latin1") : o, Buffer.from("\nendobj\n")]);
    offsets.push(pos);
    parts.push(body);
    pos += body.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${pos}\n%%EOF\n`));
  return Buffer.concat(parts);
}
