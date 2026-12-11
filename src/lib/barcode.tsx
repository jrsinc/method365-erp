import "server-only";
import bwipjs from "bwip-js/node";

/** Barcode as an SVG string (rendered on the server; the text is drawn as shapes, never as markup). */
export function barcodeSvg(kind: "qrcode" | "code128" | "gs1datamatrix" | "datamatrix", text: string, opts: { scale?: number; height?: number; includetext?: boolean } = {}) {
  try {
    return bwipjs.toSVG({ bcid: kind, text, scale: opts.scale ?? 2, ...(opts.height ? { height: opts.height } : {}), ...(opts.includetext ? { includetext: true, textxalign: "center" } : {}) });
  } catch (e) {
    console.error("[erp] barcode failed:", kind, (e as Error).message);
    return "";
  }
}

export function Barcode({ svg, className = "" }: { svg: string; className?: string }) {
  if (!svg) return null;
  return <span className={`inline-block [&>svg]:h-full [&>svg]:w-full ${className}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}
