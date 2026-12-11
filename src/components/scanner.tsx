"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Barcode input for warehouse scanning. Works with:
 *  - USB / Bluetooth handheld scanners (they type into the focused box and press Enter);
 *  - the phone or tablet camera (button "Camera"), reading GS1 DataMatrix, GS1-128, QR, EAN/UPC.
 * Calls onScan with the raw text (GS1 group separators kept).
 */
export function ScanInput({ onScan, placeholder = "Scan or type a barcode, then Enter", autoFocus = true, twoD = false }: {
  onScan: (code: string) => void; placeholder?: string; autoFocus?: boolean;
  /** Camera reads only 2D / GS1-128 codes (DataMatrix carries lot, expiry and serial; the UPC on a pack doesn't). */
  twoD?: boolean;
}) {
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!camera) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    (async () => {
      try {
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, twoD
          ? [BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]
          : [BarcodeFormat.DATA_MATRIX, BarcodeFormat.CODE_128, BarcodeFormat.QR_CODE, BarcodeFormat.EAN_13, BarcodeFormat.UPC_A, BarcodeFormat.EAN_8, BarcodeFormat.CODE_39]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } } },
          video.current!,
          (result) => {
            if (result && !cancelled) {
              cancelled = true;
              if (navigator.vibrate) navigator.vibrate(80);
              onScan(result.getText());
              controls.stop();
              setCamera(false);
            }
          },
        );
        stop = () => controls.stop();
        if (cancelled) stop();
      } catch (e) {
        setError(e instanceof Error && /Permission|NotAllowed/i.test(e.name + e.message) ? "Camera permission was refused. Allow the camera for this site, or use a handheld scanner." : "The camera could not be started on this device.");
        setCamera(false);
      }
    })();
    return () => { cancelled = true; stop?.(); };
  }, [camera, onScan, twoD]);

  return (
    <div>
      <div className="flex gap-2">
        <input
          ref={box}
          autoFocus={autoFocus}
          inputMode="text"
          autoComplete="off"
          placeholder={placeholder}
          aria-label="Barcode"
          className="min-h-14 w-full rounded-xl border-2 border-accent/50 bg-surface px-4 font-mono text-lg outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
          onKeyDown={(e) => {
            // Keyboard-wedge scanners send the GS1 group separator as Ctrl+] (or a raw GS key): keep it, so lot and
            // serial can't run into the next field.
            if (e.key === "\u001d" || (e.ctrlKey && (e.key === "]" || e.code === "BracketRight"))) {
              e.preventDefault();
              const el = e.currentTarget, at = el.selectionStart ?? el.value.length;
              el.value = el.value.slice(0, at) + "\u001d" + el.value.slice(el.selectionEnd ?? at);
              el.setSelectionRange(at + 1, at + 1);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              const v = e.currentTarget.value;
              e.currentTarget.value = "";
              if (v.trim()) onScan(v);
            }
          }}
        />
        <button type="button" onClick={() => { setError(null); setCamera((c) => !c); }} className="inline-flex min-h-14 shrink-0 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-accent-ink">
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M7 12h10" /></svg>
          {camera ? "Stop" : "Camera"}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {camera && (
        <div className="relative mt-3 overflow-hidden rounded-xl bg-black">
          <video ref={video} className="aspect-video w-full object-cover" muted playsInline />
          <div className="pointer-events-none absolute inset-8 rounded-lg border-4 border-white/70" />
          <p className="absolute inset-x-0 bottom-2 text-center text-sm text-white">Point at the barcode</p>
        </div>
      )}
    </div>
  );
}
