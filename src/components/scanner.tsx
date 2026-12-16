"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Barcode input for warehouse scanning. Works with:
 *  - USB / Bluetooth handheld scanners (they type into the focused box and press Enter);
 *  - the phone or tablet camera (button "Camera"), reading GS1 DataMatrix, GS1-128, QR, EAN/UPC.
 * The camera uses zxing-cpp (WebAssembly, served from /zxing/) on every phone: iPhones have no built-in barcode
 * reader, and it also reads white-on-black (laser-etched) DataMatrix codes, which most readers miss.
 * Calls onScan with the raw text (GS1 group separators kept).
 */
type Reader = typeof import("zxing-wasm/reader");
let reader: Promise<Reader> | null = null;
function loadReader() {
  reader ??= import("zxing-wasm/reader").then((m) => {
    m.prepareZXingModule({ overrides: { locateFile: (path: string) => (path.endsWith(".wasm") ? `/zxing/${path}` : path) } });
    return m;
  });
  return reader;
}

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
  const [ready, setReady] = useState(false);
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
        const zx = await loadReader();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        const end = () => stream.getTracks().forEach((t) => t.stop());
        stop = end;
        const formats: ("DataMatrix" | "QRCode" | "Code128" | "EAN13" | "UPCA" | "EAN8" | "UPCE" | "Code39")[] = twoD
          ? ["DataMatrix", "QRCode", "Code128"]
          : ["DataMatrix", "Code128", "QRCode", "EAN13", "UPCA", "EAN8", "UPCE", "Code39"];
        const opts = { formats, tryHarder: true, tryInvert: true, tryRotate: true, tryDownscale: true, textMode: "Plain" as const, maxNumberOfSymbols: continuous ? 8 : 1 };
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        setReady(true);
        // One frame at a time: grab, read, short pause, repeat. Big frames are scaled down to keep it quick.
        while (!cancelled) {
          if (v.videoWidth) {
            const scale = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
            canvas.width = Math.round(v.videoWidth * scale);
            canvas.height = Math.round(v.videoHeight * scale);
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const found = (await zx.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), opts)).filter((r) => r.isValid && r.text);
            if (cancelled) break;
            if (found.length && continuous) found.forEach((r) => hit(r.text));
            else if (found.length) {
              cancelled = true;
              navigator.vibrate?.(80);
              handler.current(found[0].text);
              end();
              setCamera(false);
              break;
            }
          }
          await new Promise((r) => setTimeout(r, 100));
        }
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
        <button type="button" onClick={() => { setError(null); setCount(0); setReady(false); setCamera((c) => !c); }} className="inline-flex min-h-14 shrink-0 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-accent-ink">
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
            {continuous ? <><b className="text-lg">{count}</b> read · {ready ? "hold one or more packs in view: each code counts once" : "starting the camera…"} · press Stop when done</> : ready ? "Point at the barcode" : "Starting the camera…"}
          </p>
        </div>
      )}
    </div>
  );
}
