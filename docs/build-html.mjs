// Builds ERP-MODULES-AND-FLOWS.html from the Markdown so it can be opened, read and printed in any browser.
// Usage: node docs/build-html.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const md = fs.readFileSync(path.join(dir, "ERP-MODULES-AND-FLOWS.md"), "utf8");
// Keep the Markdown inside a script tag; escape the only sequence that could close it early.
const safe = md.replace(/<\/script/gi, "<\\/script");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ERP Modules and Flows</title>
<style>
  :root { --bg:#ffffff; --fg:#1d2430; --muted:#5b6575; --line:#d9dee6; --head:#f3f5f8; --accent:#1f5fa8; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#14181f; --fg:#e4e8ef; --muted:#9aa5b5; --line:#2c3442; --head:#1c222c; --accent:#7fb1ee; } }
  :root[data-theme="dark"] { --bg:#14181f; --fg:#e4e8ef; --muted:#9aa5b5; --line:#2c3442; --head:#1c222c; --accent:#7fb1ee; }
  body { background:var(--bg); color:var(--fg); font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; margin:0; }
  main { max-width:1100px; margin:0 auto; padding:24px 16px 80px; }
  h1 { font-size:1.7rem; margin-top:0 } h2 { margin-top:2.4em; border-bottom:2px solid var(--line); padding-bottom:.2em } h3 { margin-top:1.8em }
  a { color:var(--accent) }
  table { border-collapse:collapse; width:100%; margin:12px 0; font-size:.92rem; display:block; overflow-x:auto }
  th, td { border:1px solid var(--line); padding:6px 8px; vertical-align:top; text-align:left }
  th { background:var(--head) }
  code { background:var(--head); padding:1px 4px; border-radius:4px; font-size:.9em }
  pre.mermaid { background:#fff; border:1px solid var(--line); border-radius:8px; padding:12px; overflow-x:auto; text-align:center }
  hr { border:0; border-top:1px solid var(--line); margin:2em 0 }
  @media print { body { font-size:11px } main { max-width:none } pre.mermaid, table { break-inside:avoid } h2 { break-before:page } }
</style>
</head>
<body>
<main id="doc">Loading…</main>
<script type="text/markdown" id="src">${safe}</script>
<script src="https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"></script>
<script>
  const src = document.getElementById("src").textContent;
  const renderer = new marked.Renderer();
  const baseCode = renderer.code.bind(renderer);
  renderer.code = (code, lang) => lang === "mermaid"
    ? '<pre class="mermaid">' + code.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</pre>"
    : baseCode(code, lang);
  renderer.heading = (text, level, raw) => {
    const id = raw.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/ /g, "-");
    return "<h" + level + ' id="' + id + '">' + text + "</h" + level + ">";
  };
  document.getElementById("doc").innerHTML = marked.parse(src, { renderer });
  mermaid.initialize({ startOnLoad: false, theme: "default", flowchart: { useMaxWidth: true, htmlLabels: true }, securityLevel: "strict" });
  mermaid.run({ querySelector: "pre.mermaid" });
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(dir, "ERP-MODULES-AND-FLOWS.html"), html);
console.log("Wrote docs/ERP-MODULES-AND-FLOWS.html");
