// Reads {site, pages, ctx} JSON on stdin and prints a JSON array of every
// page rendered by the editor's renderer. Used by
// backend/tests/test_renderer_parity.py to diff against the Python port.
import { renderPage } from "../src/render/render.js";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const { site, pages, ctx } = JSON.parse(input);
  process.stdout.write(JSON.stringify(pages.map((page) => renderPage(site, pages, page, ctx))));
});
