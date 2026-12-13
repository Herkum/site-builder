// Writes the social-link icons into shared/site.css (between the
// "social-icons" markers): one CSS mask per site, so each icon takes the
// link's color. The brand marks come from the simple-icons package (CC0,
// made for links like these); the Website globe is our own. Run after
// changing SOCIAL_LINKS (render.js / renderer.py) or updating simple-icons:
//   npm install && node scripts/social-icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { siFacebook, siInstagram, siThreads, siTiktok, siX, siYoutube } from "simple-icons";

const CSS = new URL("../../shared/site.css", import.meta.url);
const START = "/* social-icons:start (written by frontend/scripts/social-icons.mjs) */";
const END = "/* social-icons:end */";

const GLOBE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2">' +
  '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/></svg>';
const brand = (icon) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${icon.path}"/></svg>`;

// Same keys as SOCIAL_LINKS.
const ICONS = {
  website: GLOBE,
  instagram: brand(siInstagram),
  x: brand(siX),
  facebook: brand(siFacebook),
  tiktok: brand(siTiktok),
  youtube: brand(siYoutube),
  threads: brand(siThreads),
};

const url = (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}")`;
const rules = Object.entries(ICONS)
  .map(([key, svg]) => `.sb-social-${key}::before {\n  -webkit-mask-image: ${url(svg)};\n  mask-image: ${url(svg)};\n}`)
  .join("\n\n");

const css = readFileSync(CSS, "utf8");
const at = css.indexOf(START);
const end = css.indexOf(END);
if (at < 0 || end < at) throw new Error(`shared/site.css needs the ${START} and ${END} markers.`);
writeFileSync(CSS, css.slice(0, at + START.length) + "\n" + rules + "\n" + css.slice(end));
console.log(`Wrote ${Object.keys(ICONS).length} social icons into shared/site.css`);
