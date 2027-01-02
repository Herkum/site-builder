// Reads {site, pages, ctx} JSON on stdin and prints every page rendered by
// render.js, for test_renderer_parity.py.
import { renderPage } from "../../team-manager/web-builder/frontend/render/render.js";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", () => {
  const { site, pages, ctx } = JSON.parse(input);
  process.stdout.write(JSON.stringify(pages.map((page) => renderPage(site, pages, page, ctx))));
});
