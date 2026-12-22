// Minifies shared/site.css for published sites (run by `npm run build`).
// Terraform uploads infra/build/site.css as _assets/site.css and refuses a
// copy whose site.css.md5 doesn't match the source (an edit not rebuilt).
// Targets include iOS/Safari 15 so @media keeps min-/max-width: range syntax
// needs iOS 16.4 (docs/gotchas.md). @container may use range syntax: every
// browser with container queries supports it there.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { transform } from "lightningcss";

const root = new URL("../../", import.meta.url);
const source = readFileSync(new URL("shared/site.css", root));
const version = (major) => major << 16;
const { code } = transform({
  filename: "site.css",
  code: source,
  minify: true,
  targets: { safari: version(15), ios_saf: version(15), chrome: version(100), firefox: version(100), edge: version(100) },
});
if (/@media[^{]*width\s*[<>]/.test(code.toString())) throw new Error("site.css: minified @media uses range syntax");

const out = new URL("infra/build/", root);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("site.css", out), code);
writeFileSync(new URL("site.css.md5", out), createHash("md5").update(source).digest("hex"));
console.log(`site.css: ${source.length} -> ${code.length} bytes (infra/build/site.css)`);
