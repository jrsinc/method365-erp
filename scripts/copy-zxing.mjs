// Copies the barcode reader (zxing-cpp compiled to WebAssembly) into public/, so the phone loads it from this site
// and not from a CDN. Runs before `npm run build` and `npm run dev`.
import { copyFileSync, mkdirSync } from "node:fs";
mkdirSync("public/zxing", { recursive: true });
copyFileSync("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", "public/zxing/zxing_reader.wasm");
