"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Barcode input for warehouse scanning. Works with:
 *  - USB / Bluetooth handheld scanners (they type into the focused box and press Enter);
 *  - the phone or tablet camera (button "Camera"), reading GS1 DataMatrix, GS1-128, QR, EAN/UPC.
 * Calls onScan with the raw text (GS1 group separators kept).
 */
type Detector = { detect: (src: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/** Short beep for each pack read (the phone may be in a noisy warehouse, so it vibrates too). */
let audio: AudioContext | null = null;
function beep() {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 1500; g.gain.value = 0.08;
    o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.07);
  } catch { /* no sound */ }
  navigator.vibrate?.(60);
}

export function ScanInput({ onScan, placeholder = "Scan or type a barcode, then Enter", autoFocus = true, twoD = false, continuous = false }: {
  onScan: (code: string) => void; placeholder?: string; autoFocus?: boolean;
  /** Camera stays on and reads pack after pack (several in one picture where the phone supports it). */
  continuous?: boolean;
  /** Camera reads only 2D / GS1-128 codes (DataMatrix carries lot, expiry and serial; the UPC on a pack doesn't). */
  twoD?: boolean;
}) {
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [count, setCount] = useState(0);
  const [multi, setMulti] = useState(false);
  // Latest onScan without restarting the camera when the parent re-renders.
  const handler = useRef(onScan);
  useEffect(() => { handler.current = onScan; }, [onScan]);

  useEffect(() => {
    if (!camera) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    // Continuous: a code counts once while it stays in view; the same code counts again only after it has been out of
    // view for 2.5 s (identical packs without a serial). Codes with a serial differ per pack anyway.
    const lastSeen = new Map<string, number>();
    const hit = (text: string) => {
      const now = Date.now(), prev = lastSeen.get(text);
      lastSeen.set(text, now);
      if (prev && now - prev < 2500) return;
      beep();
      setCount((c) => c + 1);
      handler.current(text);
    };
    (async () => {
      try {
        // Android Chrome: the built-in detector finds every code in the picture at once.
        const BD = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
        const want = twoD ? ["data_matrix", "qr_code", "code_128"] : ["data_matrix", "code_128", "qr_code", "ean_13", "upc_a", "ean_8", "code_39"];
        const formats = continuous && BD?.getSupportedFormats ? (await BD.getSupportedFormats()).filter((x) => want.includes(x)) : [];
        if (continuous && BD && formats.includes("data_matrix")) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } } });
          if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
          const v = video.current!;
          v.srcObject = stream;
          await v.play();
          setMulti(true);
          const det = new BD({ formats });
          let timer = 0;
          const loop = async () => {
            if (cancelled) return;
            try { for (const c of await det.detect(v)) if (c.rawValue) hit(c.rawValue); } catch { /* frame not ready */ }
            timer = window.setTimeout(loop, 120);
          };
          loop();
          stop = () => { clearTimeout(timer); stream.getTracks().forEach((t) => t.stop()); };
          return;
        }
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
            if (result && !cancelled && continuous) { hit(result.getText()); return; }
            if (result && !cancelled) {
              cancelled = true;
              if (navigator.vibrate) navigator.vibrate(80);
              handler.current(result.getText());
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
  }, [camera, twoD, continuous]);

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
        <button type="button" onClick={() => { setError(null); setCount(0); setMulti(false); setCamera((c) => !c); }} className="inline-flex min-h-14 shrink-0 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-accent-ink">
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.8} aria-hidden="true"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M7 12h10" /></svg>
          {camera ? "Stop" : "Camera"}
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
      {camera && (
        <div className="relative mt-3 overflow-hidden rounded-xl bg-black">
          <video ref={video} className="aspect-video w-full object-cover" muted playsInline />
          <div className="pointer-events-none absolute inset-8 rounded-lg border-4 border-white/70" />
          <p className="absolute inset-x-0 bottom-2 text-center text-sm text-white">
            {continuous ? <><b className="text-lg">{count}</b> read · {multi ? "hold several packs in view: each code counts once" : "move from pack to pack: each code counts once"} · press Stop when done</> : "Point at the barcode"}
          </p>
        </div>
      )}
    </div>
  );
}
