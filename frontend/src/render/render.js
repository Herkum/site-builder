// Turns a site's pages into static HTML.
//
// This file and backend/functions/publish/renderer.py are ports of each
// other: the editor preview renders with this one, publishing renders with
// the Python one, and backend/tests/test_renderer_parity.py fails if their
// output for the same input ever differs. Change both together.

export const FONT_PAIRS = {
  modern: {
    label: "Modern",
    families: ["Inter"],
    heading: "'Inter', system-ui, sans-serif",
    body: "'Inter', system-ui, sans-serif",
  },
  classic: {
    label: "Classic",
    families: ["Playfair Display", "Source Serif 4"],
    heading: "'Playfair Display', Georgia, serif",
    body: "'Source Serif 4', Georgia, serif",
  },
  friendly: {
    label: "Friendly",
    families: ["Poppins", "Nunito"],
    heading: "'Poppins', system-ui, sans-serif",
    body: "'Nunito', system-ui, sans-serif",
  },
  technical: {
    label: "Technical",
    families: ["Space Grotesk", "IBM Plex Sans"],
    heading: "'Space Grotesk', system-ui, sans-serif",
    body: "'IBM Plex Sans', system-ui, sans-serif",
  },
};

export const DEFAULT_THEME = {
  primary: "#2f5bea",
  background: "#ffffff",
  text: "#1d2330",
  fonts: "modern",
};

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const IMAGE_WIDTHS = ["full", "wide", "narrow"];

// Block props come from user-edited JSON, so anything that isn't the
// expected type is treated as empty rather than stringified.
function str(value) {
  return typeof value === "string" ? value : "";
}

function num(value) {
  return typeof value === "number" ? value : 0;
}

function obj(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function list(value) {
  return Array.isArray(value)
    ? value.filter((item) => item && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function esc(value) {
  return str(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(value) {
  const url = str(value).trim();
  if (!url) return "";
  if (/^(https?:|mailto:|tel:)/i.test(url) || url.startsWith("/") || url.startsWith("#")) return url;
  return "#";
}

// For url('...') inside a style attribute. HTML-escaping alone isn't enough
// there: the parser decodes &#39; back to ' before CSS sees it, so the
// characters that could end the url() are percent-encoded instead.
function cssUrl(value) {
  return safeUrl(value).replace(
    /[\s'"()\\]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")
  );
}

function paragraphs(value) {
  return str(value)
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter((p) => p)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

function heading(tag, value) {
  return str(value) ? `<${tag}>${esc(value)}</${tag}>` : "";
}

function button(text, url) {
  if (!str(text)) return "";
  return `<a class="sb-button" href="${esc(safeUrl(url) || "#")}">${esc(text)}</a>`;
}

function placeholder(ctx, label) {
  return ctx.preview ? `<div class="sb-placeholder">${esc(label)}</div>` : "";
}

function section(block, classes, inner, extra = "") {
  const cls = ["sb-block", `sb-${block.type}`, ...classes].join(" ");
  return `<section class="${cls}" data-block-id="${esc(block.id)}"${extra}><div class="sb-inner">${inner}</div></section>`;
}

const RENDERERS = {
  hero(block, p) {
    const image = cssUrl(p.image);
    const classes = [`sb-align-${p.align === "left" ? "left" : "center"}`];
    if (image) classes.push("sb-has-image");
    let inner = `<h1>${esc(p.heading)}</h1>`;
    if (str(p.subheading)) inner += `<p class="sb-lead">${esc(p.subheading)}</p>`;
    inner += button(p.buttonText, p.buttonUrl);
    const style = image ? ` style="background-image:url('${esc(image)}')"` : "";
    return section(block, classes, inner, style);
  },

  text(block, p) {
    return section(block, [], `<div class="sb-narrow">${heading("h2", p.heading)}${paragraphs(p.body)}</div>`);
  },

  image(block, p, ctx) {
    const src = safeUrl(p.src);
    const width = IMAGE_WIDTHS.includes(p.width) ? p.width : "wide";
    if (!src) {
      const empty = placeholder(ctx, "Add an image");
      return empty ? section(block, [`sb-width-${width}`], empty) : "";
    }
    const caption = str(p.caption) ? `<figcaption>${esc(p.caption)}</figcaption>` : "";
    const figure = `<figure class="sb-figure"><img src="${esc(src)}" alt="${esc(p.alt)}" loading="lazy">${caption}</figure>`;
    return section(block, [`sb-width-${width}`], figure);
  },

  features(block, p) {
    const cards = list(p.items)
      .map((item) => `<div class="sb-card">${heading("h3", item.title)}${paragraphs(item.text)}</div>`)
      .join("");
    return section(block, [], `${heading("h2", p.heading)}<div class="sb-grid">${cards}</div>`);
  },

  gallery(block, p, ctx) {
    const images = list(p.images)
      .filter((item) => safeUrl(item.src))
      .map((item) => `<img src="${esc(safeUrl(item.src))}" alt="${esc(item.alt)}" loading="lazy">`)
      .join("");
    const body = images ? `<div class="sb-gallery">${images}</div>` : placeholder(ctx, "Add some photos");
    return section(block, [], heading("h2", p.heading) + body);
  },

  cta(block, p) {
    return section(block, [], heading("h2", p.heading) + paragraphs(p.text) + button(p.buttonText, p.buttonUrl));
  },

  contact(block, p) {
    const rows = [];
    if (str(p.email)) {
      rows.push(`<li><span>Email</span><a href="mailto:${esc(p.email.trim())}">${esc(p.email)}</a></li>`);
    }
    if (str(p.phone)) {
      rows.push(`<li><span>Phone</span><a href="tel:${esc(p.phone.replace(/[^0-9+]/g, ""))}">${esc(p.phone)}</a></li>`);
    }
    if (str(p.address)) {
      rows.push(`<li><span>Address</span><div>${esc(p.address.replace(/\r\n/g, "\n")).replace(/\n/g, "<br>")}</div></li>`);
    }
    const details = rows.length ? `<ul class="sb-contact">${rows.join("")}</ul>` : "";
    return section(block, [], `<div class="sb-narrow">${heading("h2", p.heading)}${details}</div>`);
  },
};

export function renderBlock(block, ctx) {
  block = obj(block);
  const type = str(block.type);
  if (!Object.prototype.hasOwnProperty.call(RENDERERS, type)) return "";
  return RENDERERS[type]({ id: str(block.id), type }, obj(block.props), ctx);
}

export function sortPages(pages) {
  return [...list(pages)].sort((a, b) => {
    const byOrder = num(a.order) - num(b.order);
    if (byOrder) return byOrder;
    const pa = str(a.path);
    const pb = str(b.path);
    return pa < pb ? -1 : pa > pb ? 1 : 0;
  });
}

export function pageHref(basePath, page) {
  const path = str(page.path);
  return basePath + (path ? `${path}/` : "");
}

export function resolveTheme(theme) {
  theme = obj(theme);
  const color = (key) => (HEX_COLOR.test(str(theme[key])) ? theme[key] : DEFAULT_THEME[key]);
  const fonts = Object.prototype.hasOwnProperty.call(FONT_PAIRS, str(theme.fonts)) ? theme.fonts : DEFAULT_THEME.fonts;
  return { primary: color("primary"), background: color("background"), text: color("text"), fonts };
}

// ctx: { basePath, cssHref | inlineCss, preview, year }
export function renderPage(site, pages, page, ctx) {
  site = obj(site);
  page = obj(page);
  const theme = resolveTheme(site.theme);
  const pair = FONT_PAIRS[theme.fonts];
  const siteName = str(site.name) || "Untitled site";
  const pageTitle = str(page.title) || "Untitled";
  const title = str(page.path) ? `${pageTitle} | ${siteName}` : siteName;
  const description = str(page.description) || str(site.description);
  const fontsUrl =
    "https://fonts.googleapis.com/css2?" +
    pair.families.map((f) => `family=${f.replace(/ /g, "+")}:wght@400;600;700`).join("&") +
    "&display=swap";

  const nav = sortPages(pages)
    .filter((p) => p.showInNav !== false)
    .map((p) => {
      const active = str(p.page_id) === str(page.page_id) ? ' class="sb-active"' : "";
      return `<a href="${esc(pageHref(ctx.basePath, p))}" data-page-id="${esc(p.page_id)}"${active}>${esc(str(p.title) || "Untitled")}</a>`;
    })
    .join("");

  let main = list(page.blocks)
    .map((block) => renderBlock(block, ctx))
    .filter((html) => html)
    .join("\n");
  if (!main && ctx.preview) main = '<div class="sb-inner"><div class="sb-empty">This page has no blocks yet.</div></div>';

  const lines = [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(title)}</title>`,
    description ? `<meta name="description" content="${esc(description)}">` : null,
    '<link rel="preconnect" href="https://fonts.googleapis.com">',
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
    `<link rel="stylesheet" href="${esc(fontsUrl)}">`,
    typeof ctx.inlineCss === "string"
      ? `<style>${ctx.inlineCss}</style>`
      : `<link rel="stylesheet" href="${esc(ctx.cssHref)}">`,
    `<style>:root{--sb-primary:${theme.primary};--sb-bg:${theme.background};--sb-text:${theme.text};` +
      `--sb-heading-font:${pair.heading};--sb-body-font:${pair.body}}</style>`,
    "</head>",
    "<body>",
    `<header class="sb-header"><div class="sb-inner"><a class="sb-brand" href="${esc(ctx.basePath)}">${esc(siteName)}</a><nav class="sb-nav">${nav}</nav></div></header>`,
    "<main>",
    main,
    "</main>",
    `<footer class="sb-footer"><div class="sb-inner">&copy; ${ctx.year} ${esc(siteName)}</div></footer>`,
    "</body>",
    "</html>",
  ];
  return lines.filter((line) => line !== null).join("\n") + "\n";
}
