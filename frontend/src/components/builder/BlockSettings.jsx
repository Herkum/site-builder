import { useEffect, useState } from "react";
import { BLOCK_TYPES } from "../../blockTypes.js";
import { FieldList } from "../Fields.jsx";
import { blockLayoutFields } from "../WebsiteStyleSections.jsx";
import { changedKeys } from "./useEditHistory.js";

// The form a block edits with: its own, or for an older block that's now
// part of another (hero/text/cta -> Content, gallery/album/albums ->
// Photos: `becomes(props)` gives its new type and props) that block's.
// Fields' `fallback` is what the renderers use when a block has no value
// (e.g. Contact blocks from before "Show").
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

// Fields shown for these values: onlyIfSet is an old setting, shown only
// where it's in use; showIf, fields that depend on another choice.
function shown(fields, values, clubData) {
  return fields
    .filter((f) => (!f.onlyIfSet || values[f.name]) && (!f.showIf || f.showIf(values)))
    .map((f) => (typeof f.options === "function" ? { ...f, options: f.options(clubData) } : f));
}

// The Button section's header: the button's words, or that there's none.
function buttonSummary(values) {
  const text = "show_button" in values ? (values.show_button === true ? values.buttonText || "Button" : "") : values.moreText;
  return text ? `“${text}”` : "None";
}

// A choice's label, short enough for a section header: "Cards: date
// tiles" -> "Cards", "Normal (a section heading)" -> "Normal".
function shortChoice(field, value) {
  const options = Array.isArray(field.options) ? field.options : [];
  const option = options.find(([v]) => v === (value ?? "")) || options[0];
  return option ? option[1].split(/: | \(|, /)[0] : "";
}

// A section's note when it has no note of its own: what its first choice
// is set to.
function choiceNote(fields, values) {
  const field = fields.find((f) => f.type === "select");
  return field ? shortChoice(field, values[field.name]) : "";
}

// The sections a block's settings can have, in this order (Layout, the
// block's spacing and background, always comes last). A field's `group`
// (in blockTypes.js) picks its section; no group means Content.
const SETTINGS_GROUPS = [
  { id: "content", title: "Content" },
  { id: "cards", title: "Cards", note: (v) => `${(v.items || []).length} cards` },
  { id: "photos", title: "Photos", note: (v, f) => choiceNote(f, v) },
  { id: "show", title: "What to show", note: (v, f) => allChoicesNote(f, v) },
  { id: "people", title: "People", note: (v, f) => choiceNote(f, v) },
  { id: "players", title: "Teams", note: (v) => {
    const n = Array.isArray(v.teams) ? v.teams.length : 0;
    return n ? `${n} team${n === 1 ? "" : "s"}` : "None chosen";
  } },
  { id: "display", title: "Display", note: (v, f) => choiceNote(f, v) },
  { id: "button", title: "Button", note: (v) => buttonSummary(v) },
  { id: "sponsor", title: "Sponsor", note: (v) => (v.sponsor_on === true ? `On the ${v.sponsor_side === "left" ? "left" : "right"}` : "Off") },
];

// Every choice in a section, e.g. "All teams · Upcoming", with a
// checklist as how many of its items are on ("4 shown").
function allChoicesNote(fields, values) {
  return fields
    .map((f) => (f.type === "select" ? shortChoice(f, values[f.name]) : f.type === "checklist" ? `${(values[f.name] || []).length} shown` : ""))
    .filter(Boolean)
    .join(" · ");
}

// A box of settings with an on/off switch in its title (Background,
// Border): its `toggle` field is the switch, the rest show below it while
// their showIf allows. No switch shown (Border without a background), no box.
function ToggleBox({ fields, props, onChange }) {
  const toggle = fields.find((f) => f.toggle);
  if (!toggle) return null;
  const rest = fields.filter((f) => f !== toggle);
  return (
    <fieldset className="settings-box">
      <legend>
        <label className="checkbox switch">
          <input type="checkbox" checked={props[toggle.name] === true} onChange={(e) => onChange({ ...props, [toggle.name]: e.target.checked })} />
          {toggle.label}
        </label>
      </legend>
      {rest.length > 0 && <FieldList visual fields={rest} values={props} onChange={onChange} />}
    </fieldset>
  );
}

// One of the settings' sections: a header that opens and closes it, with a
// short note of what's set inside.
export function Section({ id, title, note, open, onToggle, children }) {
  return (
    <section className={open ? "settings-section open" : "settings-section"}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span className="settings-caret" aria-hidden="true">
            {open ? "▾" : "▸"}
          </span>
          {title}
          {note && <span className="summary-note">{note}</span>}
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

// The selected block's settings, in sections (Content, then what the block
// shows, how it looks, its button, and Layout), one open at a time, so the
// panel stays short. The first opens for each block. onChange(nextBlock,
// undoKey).
export default function BlockSettings({ block, theme, clubData, onChange }) {
  const { type, values } = blockForm(block);
  // [id, section] pairs in the block's own order (its `sectionOrder` in
  // blockTypes.js: ids first, in that order), else as listed (Layout last).
  const sectionOrder = BLOCK_TYPES[type].sectionOrder || [];
  const rank = (id) => (sectionOrder.includes(id) ? sectionOrder.indexOf(id) : sectionOrder.length);
  const orderSections = (pairs) =>
    pairs
      .map((pair, i) => [...pair, i])
      .sort((a, b) => rank(a[0]) - rank(b[0]) || a[2] - b[2])
      .map(([, section]) => section);
  const all = BLOCK_TYPES[type].fields;
  const props = block.props || {};
  // The layout fields of the block it is (or becomes, for an older one).
  const layoutAll = blockLayoutFields(type, theme).filter((f) => (!f.showIf || f.showIf(props)) && (!f.onlyIfSet || props[f.name]));
  // The block's background and border (Layout props) are set in its Content
  // section, each in its own box (ToggleBox).
  const backgroundFields = layoutAll.filter((f) => f.background);
  const contentFields = layoutAll.filter((f) => f.content);
  const layoutFields = layoutAll.filter((f) => !f.background && !f.content);
  // Text alignment: a block from before it shows its older Layout
  // alignment, which the first change replaces.
  const alignView = { ...props, content_align: props.content_align || props.layout_align || "" };
  // An Image block from before the standard Width shows its own width as
  // the nearest one; the first Width change replaces it.
  const OLD_IMAGE_WIDTHS = { narrow: "narrow", wide: "normal", full: "wide" };
  const oldImageWidth = type === "image" && !props.layout_width ? OLD_IMAGE_WIDTHS[props.width] : undefined;
  const layoutView = oldImageWidth ? { ...props, layout_width: oldImageWidth } : props;
  const editLayoutFields = (next) => {
    if (type === "image" && next.layout_width !== layoutView.layout_width) {
      const { width, ...rest } = next; // eslint-disable-line no-unused-vars
      editLayout(rest);
    } else editLayout(oldImageWidth ? { ...next, layout_width: props.layout_width } : next);
  };
  const editAlign = (next) => {
    const { layout_align, ...rest } = next; // eslint-disable-line no-unused-vars
    editLayout(rest);
  };
  const sections = SETTINGS_GROUPS.map((group) => ({
    ...group,
    fields: shown(
      all.filter((f) => (f.group || "content") === group.id),
      values,
      clubData,
    ),
  })).filter((group) => group.fields.length > 0 || group.id === "content");
  const first = sections[0]?.id || "layout";
  const [openSection, setOpenSection] = useState(first);
  useEffect(() => setOpenSection(first), [block.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const customLayout = layoutFields.some((f) => layoutView[f.name]);
  // An older block becomes its new block on its first edit.
  const edit = (next) => onChange({ ...block, type, props: next }, `block:${block.id}:${changedKeys(values, next)}`);
  const editLayout = (next) => onChange({ ...block, props: next }, `layout:${block.id}:${changedKeys(props, next)}`);
  const toggle = (id) => () => setOpenSection(openSection === id ? null : id);
  return (
    <div className="stack">
      <p className="muted small block-description">{BLOCK_TYPES[type].description}</p>
      <div className="settings-sections">
        {orderSections([
          ...sections.map((group) => [
            group.id,
          <Section
            key={group.id}
            id={`block-${group.id}`}
            title={group.title}
            note={group.note ? group.note(values, group.fields) : null}
            open={openSection === group.id}
            onToggle={toggle(group.id)}
          >
            {group.id !== "content" ? (
              <FieldList visual fields={group.fields} values={values} onChange={edit} />
            ) : (
              <>
                {(group.fields.length > 0 || contentFields.length > 0) && (
                  <fieldset className="settings-box">
                    {group.fields.length > 0 && <FieldList visual fields={group.fields} values={values} onChange={edit} />}
                    {contentFields.length > 0 && <FieldList visual fields={contentFields} values={alignView} onChange={editAlign} />}
                  </fieldset>
                )}
                {["background", "border"].map((box) => (
                  <ToggleBox key={box} fields={backgroundFields.filter((f) => f.background === box)} props={props} onChange={editLayout} />
                ))}
              </>
            )}
          </Section>,
          ]),
          [
            "layout",
            <Section
              key="layout"
              id="block-layout"
              title="Layout"
              note={customLayout ? "Custom" : "Site default"}
              open={openSection === "layout"}
              onToggle={toggle("layout")}
            >
              <FieldList visual fields={layoutFields} values={layoutView} onChange={editLayoutFields} />
            </Section>,
          ],
        ])}
      </div>
    </div>
  );
}
