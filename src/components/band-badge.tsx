import { BAND_CSS, type Band } from "@/lib/temperature";

export function BandBadge({ band }: { band: Band }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${BAND_CSS[band]}`}>{band}</span>;
}
