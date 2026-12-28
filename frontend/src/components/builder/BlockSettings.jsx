import { useEffect, useId, useState } from "react";
import { FieldList, Icon } from "../ui.js";
import { isBanner } from "../../render/render.js";
import { BLOCK_TYPES } from "../../blockTypes.js";
import { blockLayoutFields, cardFields } from "../WebsiteStyleSections.jsx";
import { changedKeys } from "./useEditHistory.js";

const LAST_ITEM_RE = /, (\w+)$/;

// The form a block edits with: its own, or for a retired block the one
// `becomes(props)` gives. A field's `fallback` is what the renderers use when
// the prop is unset.
export function blockForm(block) {
  const def = BLOCK_TYPES[block.type];
  const becomes = def.becomes ? def.becomes(block.props || {}) : null;
  const type = becomes ? becomes.type : block.type;
  const props = becomes ? becomes.props : block.props || {};
  const values = {
    ...Object.fromEntries(
      BLOCK_TYPES[type].fields
        .filter((f) => f.fallback !== undefined)
        .map((f) => [f.name, typeof f.fallback === "function" ? f.fallback(props) : f.fallback])
    ),
    ...props,
  };
  return { type, values };
}

// Fields shown for these values (showIf: fields that depend on another
// choice), with their club-dependent options filled in.
function shown(fields, values, clubData) {
  return fields
    .filter((f) => !f.showIf || f.showIf(values))
    .map((f) => (typeof f.options === "function" ? { ...f, options: f.options(clubData) } : f));
}

// The button's note: the button's words, or that there's none.
function buttonSummary(values) {
  const words = "moreText" in values ? values.moreText : values.buttonText;
  const text = "show_button" in values ? (values.show_button === true ? words || "Button" : "") : words;
  return text ? `“${text}”` : "None";
}

// Settings under "Background and button": the button's, what goes
// under the block's items, and (unless it is one) the banner's.
const MORE_FIELDS = ["show_button", "buttonText", "buttonUrl", "moreText", "moreUrl", "note"];
const BUTTON_FIELDS = new Set(MORE_FIELDS.slice(0, 5));

// Another block that opens a page: its heading in the club-color banner
// (render.js isHeaded).
const OPENING_BANNER = {
  name: "banner",
  label: "Club-color heading",
  type: "select",
  onOff: ["", "off"],
  hint: "The heading of a page's first block sits on your primary color, edge to edge, with your sport's field or court.",
};

// Heading first, then how it's displayed with what that choice needs (a
// carousel's controls, say), then the rest as listed.
const rank = (field) => ({ heading: 0, heading_size: 1, layout: 2, arrows: 3, seconds: 3, calendar: 3 })[field.name] ?? 4;

// Settings with a switch of their own (Background, Border): `toggle` is the
// switch, the rest show under it while showIf allows. No switch, nothing.
function ToggleBox({ fields, props, onChange }) {
  const toggle = fields.find((f) => f.toggle);
  if (!toggle) return null;
  const rest = fields.filter((f) => f !== toggle);
  return (
    <div className={rest.length ? "settings-box on" : "settings-box"}>
      <label className="switch-row">
        <span>{toggle.label}</span>
        <span className="checkbox switch">
          <input type="checkbox" checked={props[toggle.name] === true} onChange={(e) => onChange({ ...props, [toggle.name]: e.target.checked })} />
        </span>
      </label>
      {rest.length > 0 && <FieldList visual fields={rest} values={props} onChange={onChange} />}
    </div>
  );
}

// A section that folds: its title (and, folded, a note of what's set).
function Fold({ id, title, note, open, onToggle, children }) {
  return (
    <section className="block-fold">
      <button type="button" className="more-toggle" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        {title}
        {note && !open && <span className="summary-note">{note}</span>}
        <Icon name="chevron" size={18} />
      </button>
      {open ? <div id={id} className="block-more">
          {children}
        </div> : null}
    </section>
  );
}

// The selected block's settings: heading, display and options, then the Layout section (alignment, width, spacing; starts
// open) and the background and button (starts folded).
// onChange(nextBlock, undoKey). `opens`: "home" or "page" for a page's first block.
export default function BlockSettings({ block, opens = "", theme, clubData, onChange }) {
  const foldId = useId();
  const { type, values } = blockForm(block);
  const def = BLOCK_TYPES[type];
  const props = block.props || {};
  const [layoutOpen, setLayoutOpen] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes More when another block is picked
  useEffect(() => setMoreOpen(false), [block.id]);

  // The layout fields of the block it is (or becomes, for an older one):
  // text alignment, width and spacing, and the background and border boxes.
  const layoutAll = blockLayoutFields(type, theme).filter((f) => !f.showIf || f.showIf(props));
  const alignFields = layoutAll.filter((f) => f.content);
  const layoutFields = layoutAll.filter((f) => !f.background && !f.content);
  // Text alignment: a block from before it shows its older Layout
  // alignment, which the first change replaces (a banner ignores that one).
  const banner = type === "content" && isBanner(values, { opens });
  const older = banner ? "" : props.layout_align;
  const alignView = { ...props, content_align: props.content_align || older || "" };

  // An older block becomes its new block on its first edit.
  // The banner switch shows whether it is one: unset, that goes by where the
  // block is, and stays unset until it's switched. A Background color or photo
  // takes its place, so switching it on switches that off.
  const seen = type === "content" ? { ...values, banner: banner ? "on" : "off" } : values;
  const edit = (next) => {
    let saved = next;
    if (type === "content") {
      if (next.banner === seen.banner) saved = { ...next, banner: values.banner };
      else if (next.banner === "on" && !isBanner(next, { opens })) saved = { ...next, layout_bg_on: false };
      if (saved.banner === undefined) {
        const { banner: _, ...rest } = saved;
        saved = rest;
      }
    }
    onChange({ ...block, type, props: saved }, `block:${block.id}:${changedKeys(values, saved)}`);
  };
  const editLayout = (next) => onChange({ ...block, props: next }, `layout:${block.id}:${changedKeys(props, next)}`);
  const editAlign = (next) => {
    const { layout_align, ...rest } = next; // eslint-disable-line no-unused-vars
    editLayout(rest);
  };

  // No banner in a column (unless its row opens the page), and the next game
  // shows on Home's and on ones further down a page.
  const fields = shown(def.fields, seen, clubData).filter(
    (f) => !(f.name === "banner" && props.layout_span && !opens) && !(f.name === "next_game" && (opens === "page" || !banner))
  );
  // Switched off here, the banner setting stays put rather than jump away.
  const isMore = (f) => MORE_FIELDS.includes(f.name) || (f.group === "banner" && !banner && values.banner !== "off");
  const main = fields.filter((f) => !isMore(f)).sort((a, b) => rank(a) - rank(b));
  const more = fields.filter(isMore);
  const hasButton = more.some((f) => BUTTON_FIELDS.has(f.name));
  const cards = cardFields(type, values, theme);
  const boxes = [
    ...["background", "border"].map((box) => (
      <ToggleBox key={box} fields={layoutAll.filter((f) => f.background === box)} props={props} onChange={editLayout} />
    )),
    cards.length > 0 && <FieldList key="cards" visual fields={cards} values={props} onChange={editLayout} />,
  ];
  const moreTitle = ["Background", cards.length > 0 && "cards", hasButton && "button"].filter(Boolean).join(", ").replace(LAST_ITEM_RE, " and $1");
  return (
    <div className="block-form">
      {main.length > 0 && <FieldList visual fields={main} values={seen} onChange={edit} />}
      <Fold id={`${foldId}-layout`} title="Layout" open={layoutOpen} onToggle={() => setLayoutOpen(!layoutOpen)}>
        {alignFields.length > 0 && <FieldList visual fields={alignFields} values={alignView} onChange={editAlign} />}
        <FieldList visual fields={layoutFields} values={props} onChange={editLayout} />
        {opens === "page" && type !== "content" && type !== "html" && values.heading && <FieldList visual fields={[OPENING_BANNER]} values={props} onChange={editLayout} />}
      </Fold>
      {/* Nothing but the background to set: no need to fold it. */}
      {more.length === 0 ? (
        <div className="block-more block-background">{boxes}</div>
      ) : (
        <Fold
          id={`${foldId}-more`}
          title={moreTitle}
          note={hasButton && buttonSummary(values)}
          open={moreOpen}
          onToggle={() => setMoreOpen(!moreOpen)}
        >
          {boxes}
          <FieldList visual fields={more} values={seen} onChange={edit} />
        </Fold>
      )}
    </div>
  );
}
