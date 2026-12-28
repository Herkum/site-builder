import { useEffect, useRef, useState } from "react";
import { api, tooLarge } from "../common.js";
import { imagePreview, videoStill } from "../media.js";
import { InfoTip, TipLabel } from "./InfoTip.jsx";
import { CropDialog } from "./CropDialog.jsx";
import { IconButton } from "./Icons.jsx";

const HEX_DIGITS_RE = /^[0-9a-f]{3}([0-9a-f]{3})?$/i;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const LABEL_PARTS_RE = /^([^:(,]+?)\s*(?:[:,]\s*|\(\s*)(.+?)\)?$/;

// A typed color (hex with or without #, or a CSS name) as #rrggbb, via the
// browser's parser; "" if it isn't one.
export function parseColor(text) {
  let t = String(text || "").trim();
  if (!t) return "";
  if (HEX_DIGITS_RE.test(t)) t = `#${t}`;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return "";
  // Set two different colors first: one that doesn't parse leaves the
  // previous one, so it can't be told apart only if both runs agree.
  const read = (start) => {
    ctx.fillStyle = start;
    ctx.fillStyle = t;
    return ctx.fillStyle;
  };
  const a = read("#000000");
  const b = read("#ffffff");
  return a === b && HEX_COLOR_RE.test(a) ? a.toLowerCase() : "";
}

// What a color field shows before one is picked.
const CUSTOM_START = "#eef1f6";

// A color picker plus a box for a name or hex (applied on Enter or blur;
// invalid shows red). `typed: false` leaves out the box.
export function ColorInput({ value, onChange, label, fallback = "#000000", typed = true }) {
  const hex = HEX_COLOR_RE.test(value || "") ? value.toLowerCase() : "";
  const [draft, setDraft] = useState(null); // what's being typed
  const shown = draft ?? hex;
  const bad = draft !== null && draft.trim() !== "" && !parseColor(draft);
  const commit = () => {
    if (draft === null) return;
    const color = parseColor(draft);
    if (color) {
      if (color !== hex) onChange(color);
      setDraft(null);
    } else if (!draft.trim()) {
      setDraft(null);
    }
  };
  return (
    <span className="color-input">
      <input type="color" value={hex || fallback} aria-label={label} onChange={(e) => onChange(e.target.value)} />
      {typed ? <input
        type="text"
        className={bad ? "color-input-text bad" : "color-input-text"}
        value={shown}
        placeholder="name or #hex"
        aria-label={label ? `${label}: name or hex code` : "Color name or hex code"}
        aria-invalid={bad}
        title={bad ? "Not a color: try a name like navy or a code like #1b5e20" : "Type a color name (navy, gold) or a hex code"}
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            setDraft(null);
          }
        }}
      /> : null}
    </span>
  );
}

// An image: upload or paste a URL. With `crop` (width / height) a picked file
// is cropped first; `crop: "any"` offers IMAGE_SHAPES.
const IMAGE_SHAPES = [
  ["Original", null],
  ["Landscape", 3 / 2],
  ["Wide", 16 / 9],
  ["Square", 1],
  ["Portrait", 4 / 5],
];
export function ImageField({ field = {}, value, onChange, onBusy }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cropping, setCropping] = useState(null); // the picked file, while it's cropped
  const [linking, setLinking] = useState(false); // typing an image's URL

  function pick(file) {
    if (!file) return;
    if (field.crop && file.type !== "image/gif") {
      inputRef.current.value = "";
      setCropping(file);
    } else {
      upload(file);
    }
  }

  async function upload(file) {
    if (!file) return;
    setBusy(true);
    onBusy?.(true);
    setError("");
    try {
      if (field.preview) {
        // onChange(photo, its preview): FieldList stores `<name>_preview`.
        const { url, preview } = await api.uploadPhoto(file);
        onChange(url, preview);
      } else {
        onChange(await api.uploadImage(file));
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      onBusy?.(false);
      inputRef.current.value = "";
    }
  }

  return (
    <div className="image-field">
      {cropping ? <CropDialog
          file={cropping}
          aspect={field.crop === "any" ? 1 : field.crop}
          shapes={field.crop === "any" ? IMAGE_SHAPES : null}
          onClose={() => setCropping(null)}
          onUse={(cropped) => {
            setCropping(null);
            upload(cropped);
          }}
        /> : null}
      {value ? <img src={value} alt="" className={field.whole ? "image-thumb whole" : "image-thumb"} /> : <div className="image-thumb empty">No image</div>}
      <div className="image-actions">
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()} disabled={busy}>
          {busy ? "Uploading…" : value ? "Replace" : "Upload"}
        </button>
        {value ? <IconButton icon="trash" label="Remove picture" className="danger" onClick={() => onChange("", "")} /> : null}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(e) => pick(e.target.files[0])}
      />
      {/* Only until there's a picture: an uploaded one's URL is no use to anyone. */}
      {!field.uploadOnly && (!value || linking) && <input
        className="image-url"
        onFocus={() => setLinking(true)}
        onBlur={() => setLinking(false)}
        placeholder="…or paste an image URL"
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
      />}
      {error ? <p className="error-text">{error}</p> : null}
    </div>
  );
}

// A grid of uploaded photos: many files at once, uploaded one at a time.
// Too-large files and any past `max` are turned away first. `uploadOne(file)`
// resolves to the item, `picture(item, index)` draws its tile, `caption`
// names its text field.
function UploadGrid({ items, onChange, max = Number.POSITIVE_INFINITY, overMax, accept, note, uploadOne, picture, caption }) {
  const inputRef = useRef(null);
  const [progress, setProgress] = useState(null); // { done, total }
  const [error, setError] = useState("");
  // Uploads finish after re-renders, so they add to the latest list and
  // onChange.
  const latest = useRef({ items, onChange });
  latest.current = { items, onChange };

  async function upload(files) {
    const failed = [...files].map(tooLarge).filter(Boolean);
    const fits = [...files].filter((file) => !tooLarge(file));
    const room = max - latest.current.items.length;
    const queue = fits.slice(0, Math.max(room, 0));
    if (fits.length > queue.length) failed.push(overMax(fits.length - queue.length));
    setError(failed.join(" ")); // shown right away, while the rest upload
    setProgress({ done: 0, total: queue.length });
    for (const [i, file] of queue.entries()) {
      try {
        const item = await uploadOne(file);
        latest.current.onChange([...latest.current.items, item]);
      } catch (e) {
        failed.push(`${file.name}: ${e.message}`);
      }
      setProgress({ done: i + 1, total: queue.length });
    }
    if (failed.length) setError(failed.join(" "));
    setProgress(null);
    inputRef.current.value = "";
  }

  const update = (index, patch) => onChange(items.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const move = (index, delta) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };

  return (
    <div className="photos-field">
      <div className="photos-field-actions">
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()} disabled={!!progress || items.length >= max}>
          {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…` : "+ Add photos"}
        </button>
        <span className="muted small">{note}</span>
      </div>
      <input ref={inputRef} type="file" accept={accept} multiple hidden onChange={(e) => e.target.files.length && upload(e.target.files)} />
      {error ? <p className="error-text">{error}</p> : null}
      {items.length > 0 && (
        <ul className="photos-grid">
          {items.map((item, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id, and one made from the row would change as it's typed in
              key={`${item.src}-${index}`} className="photo-tile">
              {picture(item, index)}
              <div className="photo-tile-actions">
                <button type="button" className="icon-btn" title="Move earlier" disabled={index === 0} onClick={() => move(index, -1)}>
                  ←
                </button>
                <button type="button" className="icon-btn" title="Move later" disabled={index === items.length - 1} onClick={() => move(index, 1)}>
                  →
                </button>
                <button type="button" className="icon-btn" title="Remove" onClick={() => onChange(items.filter((_, i) => i !== index))}>
                  ×
                </button>
              </div>
              <input
                className="photo-caption"
                value={item[caption.key] || ""}
                placeholder={caption.placeholder}
                title={caption.title}
                maxLength={200}
                onChange={(e) => update(index, { [caption.key]: e.target.value })}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// An Image block's "Several photos", as {src, alt}. No videos (only album
// saves convert them).
function ImagesField({ value, onChange }) {
  const images = Array.isArray(value) ? value : [];
  return (
    <UploadGrid
      items={images}
      onChange={onChange}
      accept="image/jpeg,image/png,image/webp,image/gif"
      note={`${images.length} photos. Pick several at once; each up to 10 MB.`}
      uploadOne={async (file) => ({ src: await api.uploadImage(file), alt: "" })}
      picture={(image) => <img src={image.src} alt="" />}
      caption={{ key: "alt", placeholder: "Description", title: "Read aloud by screen readers" }}
    />
  );
}

// An album's photos and videos, each with a browser-made preview. The first
// item with a picture is the cover.
function PhotosField({ field, value, onChange }) {
  const photos = Array.isArray(value) ? value : [];
  const max = field.max || 200;
  const [making, setMaking] = useState(null); // { done, total } while making previews
  const [madeNote, setMadeNote] = useState("");
  // Photos from before previews (or whose preview failed): the grid and the
  // site load the full photo. Read it from the sites address (CORS on
  // uploads/), scale it here, store the preview beside it.
  const missing = photos.filter((p) => p.type !== "video" && !p.preview && !p.status && p.src);
  async function makePreviews() {
    const made = {};
    let failed = 0;
    setMadeNote("");
    setMaking({ done: 0, total: missing.length });
    for (const [i, photo] of missing.entries()) {
      try {
        const response = await fetch(photo.src, { mode: "cors" });
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        const preview = await imagePreview(blob);
        made[photo.src] = preview ? await api.uploadPreviewFor(photo.src, preview) : photo.src; // small: the photo is its own preview
      } catch {
        failed += 1;
      }
      setMaking({ done: i + 1, total: missing.length });
    }
    onChange(photos.map((p) => (made[p.src] ? { ...p, preview: made[p.src] } : p)));
    setMaking(null);
    setMadeNote(`${Object.keys(made).length} preview${Object.keys(made).length === 1 ? "" : "s"} made${failed ? `, ${failed} couldn't be read` : ""}. Save the album to keep them.`);
  }
  return (
    <>
    {(missing.length > 0 || madeNote) && (
      <div className="make-previews">
        {missing.length > 0 && (
          <button type="button" className="btn btn-sm" disabled={!!making} onClick={makePreviews}>
            {making ? `Making previews… ${making.done} of ${making.total}` : `Make previews (${missing.length})`}
          </button>
        )}
        <span className="muted small">{madeNote || "Smaller copies load faster in grids and on the site."}</span>
      </div>
    )}
    <UploadGrid
      items={photos}
      onChange={onChange}
      max={max}
      overMax={(n) => `An album holds up to ${max} photos and videos; ${n} weren't added.`}
      accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
      note={
        `${photos.length} of ${max}. Photos up to 10 MB, videos (MP4, MOV, WebM) up to 30 MB; videos are converted to MP4 after you ` +
        "save, and show on the site when that's done (usually a minute). The first one is the cover."
      }
      uploadOne={async (file) => {
        const preview = file.type.startsWith("video/") ? await videoStill(file) : await imagePreview(file);
        return api.uploadMedia(file, preview);
      }}
      picture={(photo, index) => (
        <>
          {photo.preview || photo.type !== "video" ? (
            <img src={photo.preview || photo.src} alt="" />
          ) : (
            <div className="photo-novideo-still">No still frame</div>
          )}
          {index === 0 && <span className="photo-cover">Cover</span>}
          {photo.type === "video" && <span className="photo-video">▶ Video</span>}
          {/* Set by the server: videos are converted to MP4 after the album is saved. */}
          {photo.status === "processing" && <span className="photo-status">Converting… (reload to check)</span>}
          {photo.status === "failed" && <span className="photo-status failed">Couldn't convert. Remove it and try another file.</span>}
        </>
      )}
      caption={{ key: "caption", placeholder: "Caption" }}
    />
    </>
  );
}

// A list of items, each a small form. With `collapsible`, each item folds
// to its header (`itemTitle(item)`, else its first field's value, e.g. a
// card's title); new items start open.
function ListField({ field, value, onChange }) {
  const items = Array.isArray(value) ? value : [];
  const [open, setOpen] = useState(() => new Set());
  const update = (index, next) => onChange(items.map((item, i) => (i === index ? next : item)));
  // Which items are open follows them as they move or go.
  const move = (index, delta) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    setOpen((was) => new Set([...was].map((i) => (i === index ? index + delta : i === index + delta ? index : i))));
    onChange(next);
  };
  const remove = (index) => {
    setOpen((was) => new Set([...was].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i))));
    onChange(items.filter((_, i) => i !== index));
  };
  const add = () => {
    setOpen((was) => new Set([...was, items.length]));
    onChange([...items, structuredClone(field.newItem)]);
  };
  const toggle = (index) => setOpen((was) => {
    const next = new Set(was);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  });

  return (
    <div className="list-field">
      {items.map((item, index) => {
        const shut = field.collapsible && !open.has(index);
        const name = String((field.itemTitle ? field.itemTitle(item || {}) : item?.[field.fields[0].name]) || "").trim();
        return (
          // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id, and one made from the row would change as it's typed in
            key={index} className={shut ? "list-item shut" : "list-item"} role="group" aria-label={`${field.itemLabel} ${index + 1}`}>
            <div className="list-item-head">
              {field.collapsible ? (
                <button type="button" className="list-item-toggle" aria-expanded={!shut} onClick={() => toggle(index)}>
                  <span className="settings-caret" aria-hidden="true">
                    {shut ? "▸" : "▾"}
                  </span>
                  <span className="list-item-name">{name || `${field.itemLabel} ${index + 1}`}</span>
                </button>
              ) : (
                <span className="list-item-name">
                  {field.itemLabel} {index + 1}
                </span>
              )}
              {!field.fixed && <span className="list-item-actions">
                <button type="button" className="icon-btn" title="Move up" disabled={index === 0} onClick={() => move(index, -1)}>
                  ↑
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="Move down"
                  disabled={index === items.length - 1}
                  onClick={() => move(index, 1)}
                >
                  ↓
                </button>
                <button type="button" className="icon-btn" title="Remove" onClick={() => remove(index)}>
                  ×
                </button>
              </span>}
            </div>
            {!shut && (
              <div className="list-item-body">
                <FieldList fields={field.fields} values={item} onChange={(next) => update(index, next)} />
              </div>
            )}
          </div>
        );
      })}
      {!field.fixed && (
        <button type="button" className="btn btn-sm" disabled={!!field.max && items.length >= field.max} onClick={add}>
          {field.max && items.length >= field.max ? `Up to ${field.max}` : `+ Add ${field.itemLabel.toLowerCase()}`}
        </button>
      )}
    </div>
  );
}

// The standard color drop-down: each option ([value, label, css color]) with
// a swatch (none = rainbow, for Custom); unset is the first. With `onCustom`,
// "custom" opens the system picker (from `customColor`) and reports the pick.
export function ColorSelect({ field, value, onChange, onCustom, customColor = "#000000" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const picker = useRef(null);
  const current = field.options.find(([v]) => v === value) || field.options[0];
  useEffect(() => {
    if (!open) return ;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  // No color: Custom's rainbow, or "none" crossed out.
  const swatch = (color) =>
    color && color !== "none" ? (
      <span className="swatch" style={{ background: color }} aria-hidden="true" />
    ) : (
      <span className={color ? "swatch swatch-none" : "swatch swatch-any"} aria-hidden="true" />
    );
  const pick = (v) => {
    setOpen(false);
    if (v === "custom" && onCustom && picker.current) {
      picker.current.value = HEX_COLOR_RE.test(customColor) ? customColor : "#000000";
      if (picker.current.showPicker) picker.current.showPicker();
      else picker.current.click();
      return;
    }
    onChange(v);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: handles events from the buttons inside it (Escape, drop targets, closing)
    <div className="color-select" ref={ref} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="color-select-button" aria-haspopup="true" aria-expanded={open} aria-label={field.label} onClick={() => setOpen(!open)}>
        {swatch(current[2])}
        <span className="color-select-label">{current[1]}</span>
        <span className="color-select-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? <ul className="color-select-menu" aria-label={field.label}>
          {field.options.map(([v, label, color]) => (
            <li key={v}>
              <button type="button" className={v === current[0] ? "on" : ""} aria-pressed={v === current[0]} onClick={() => pick(v)}>
                {swatch(color)}
                {label}
              </button>
            </li>
          ))}
        </ul> : null}
      {onCustom ? <input
          ref={picker}
          type="color"
          className="color-select-picker"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => onCustom(e.target.value)}
        /> : null}
    </div>
  );
}

// `typed`: emails typed in (suggesting `options`), for a list of anyone,
// like a team's Scorekeepers.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function TypedEmails({ field, selected, onChange }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const full = field.max && selected.length >= field.max;
  const listId = `typed-${field.name}`;
  function add() {
    const email = text.trim().toLowerCase();
    if (!email) return;
    if (!EMAIL.test(email)) return setError("Enter an email address.");
    if (!selected.includes(email)) onChange([...selected, email]);
    setText("");
    setError("");
  }
  return (
    <div className="typed-emails">
      <input type="email" aria-label={field.label} list={listId} value={text} maxLength={254} disabled={field.disabled || full}
        placeholder={full ? `Up to ${field.max}` : field.placeholder || "Add an email…"}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
      <datalist id={listId}>{field.options.filter(([v]) => !selected.includes(v)).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</datalist>
      <button type="button" className="btn btn-sm" disabled={field.disabled || full || !text.trim()} onClick={add}>Add</button>
      {error ? <span className="error-text small" role="alert">{error}</span> : null}
    </div>
  );
}

// Several picks: chips (× removes) and a drop-down of the rest. Values no
// longer offered still show (`staleLabel`) so they can be removed.
function MultiSelectField({ field, value, onChange }) {
  const selected = Array.isArray(value) ? value : [];
  const labels = Object.fromEntries(field.options);
  const remaining = field.options.filter(([v]) => !selected.includes(v));
  const full = field.max && selected.length >= field.max;
  const label = (v) => labels[v] || (field.typed ? v : field.staleLabel ? field.staleLabel(v) : v);
  return (
    <div className="multi-select">
      {selected.length > 0 && (
        <div className="multi-select-chips">
          {selected.map((v) => (
            <span key={v} className={labels[v] || field.typed ? "tag" : "tag tag-stale"}>
              {label(v)}
              <button type="button" aria-label={`Remove ${label(v)}`} onClick={() => onChange(selected.filter((x) => x !== v))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {field.typed ? (
        <TypedEmails field={field} selected={selected} onChange={onChange} />
      ) : field.options.length === 0 ? (
        <p className="muted small">{field.emptyText}</p>
      ) : (
        <select aria-label={field.label} value="" disabled={field.disabled || full || remaining.length === 0} onChange={(e) => e.target.value && onChange([...selected, e.target.value])}>
          <option value="">{full ? `Up to ${field.max}` : remaining.length ? field.placeholder || "Add…" : field.allSelectedText || "Everyone is added"}</option>
          {remaining.map(([v, optionLabel, disabled]) => (
            <option key={v} value={v} disabled={disabled}>
              {optionLabel}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// --- Visual controls (FieldList `visual`): same values as the drop-downs
// they replace; only the look differs.

// "Table: number, name, ..." -> "Table" and "number, name, ...";
// "Normal (a section heading)" -> "Normal" and "a section heading".
function splitLabel(label) {
  const m = String(label).match(LABEL_PARTS_RE);
  return m ? [m[1], m[2]] : [String(label), ""];
}

// A small drawing of each block layout (see LayoutPicture in styles.css). A
// new `layout` choice needs one here, or its field falls back to words.
const PICTURES = {
  table: ["row", "row", "row", "row"],
  cards: ["cards"],
  compact: ["line", "line", "line"],
  list: ["media", "media"],
  list2: ["media2", "media2"],
  featured: ["featured"],
  inline: ["pills"],
  tiers: ["tier-big", "tier-small"],
  spotlight: ["spot"],
  calendar: ["cal"],
  carousel: ["slides"],
};

function LayoutPicture({ kind }) {
  return (
    <span className="pic" aria-hidden="true">
      {PICTURES[kind].map((part, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a list drawn from data, never edited or reordered in place
          key={i} className={`pic-${part}`}>
          {part === "cards" && [0, 1, 2, 3].map((n) => <i key={n} />)}
          {part === "pills" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "tier-big" && [0, 1].map((n) => <i key={n} />)}
          {part === "tier-small" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "featured" && [0, 1, 2, 3].map((n) => <i key={n} />)}
          {part === "media" && <i />}
          {part === "media2" &&
            [0, 1].map((n) => (
              <span key={n} className="pic-media">
                <i />
              </span>
            ))}
          {part === "line" && <i />}
          {part === "spot" && <i />}
          {part === "slides" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "cal" && [0, 1, 2, 3, 4, 5, 6, 7].map((n) => <i key={n} />)}
        </span>
      ))}
    </span>
  );
}

// Small drawings for the Layout settings' choices (a field's `icons`:
// option value -> one of these); the label is the tooltip.
const ICONS = {
  "align-left": [[2, 3, 14], [2, 7, 10], [2, 11, 12]],
  "align-center": [[3, 3, 14], [5, 7, 10], [4, 11, 12]],
  "align-right": [[4, 3, 14], [8, 7, 10], [6, 11, 12]],
};

export function ChoiceIcon({ kind }) {
  const box = { width: 20, height: 16, viewBox: "0 0 20 16", "aria-hidden": true, className: "choice-icon" };
  if (ICONS[kind]) {
    return (
      <svg {...box} aria-hidden="true">
        {ICONS[kind].map(([x, y, w]) => (
          <rect key={y} x={x} y={y} width={w} height="2" rx="1" fill="currentColor" />
        ))}
      </svg>
    );
  }
  // A letter: heading sizes (H), text sizes (A, bigger for each), and
  // weights (B, heavier for each). [letter, size, weight, outline]
  const letters = {
    "h-small": ["H", 9, 700],
    "h-medium": ["H", 12, 700],
    "h-large": ["H", 16, 700],
    "size-s": ["A", 8, 600],
    "size-m": ["A", 11, 600],
    "size-l": ["A", 14, 600],
    "size-xl": ["A", 17, 600],
    // Weights are far apart (and bold is outlined too), so the three
    // read differently at this size.
    "weight-regular": ["B", 16, 300],
    "weight-semibold": ["B", 16, 600],
    "weight-bold": ["B", 16, 900, 0.5],
  };
  if (letters[kind]) {
    const [letter, size, weight, stroke = 0] = letters[kind];
    return (
      <svg {...box} aria-hidden="true">
        <text
          x="10"
          y="14"
          textAnchor="middle"
          fontSize={size}
          fontWeight={weight}
          fontFamily="system-ui, sans-serif"
          fill="currentColor"
          stroke={stroke ? "currentColor" : undefined}
          strokeWidth={stroke || undefined}
          strokeLinejoin="round"
        >
          {letter}
        </text>
      </svg>
    );
  }
  // How round a panel's corners are: one corner, drawn rounder for each.
  const radii = { "radius-small": 2, "radius-medium": 5, "radius-large": 9 };
  if (radii[kind]) {
    return (
      <svg {...box} aria-hidden="true">
        <path d={`M4 15 V${3 + radii[kind]} Q4 3 ${4 + radii[kind]} 3 H17`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    );
  }
  // Block width: the block's share of a row, from the left.
  const spans = { "span-full": 16, "span-2-3": 10.5, "span-1-2": 8, "span-1-3": 5.5 };
  if (spans[kind]) {
    return (
      <svg {...box} aria-hidden="true">
        <rect x="0.5" y="1.5" width="19" height="13" rx="2" fill="none" stroke="currentColor" opacity="0.45" />
        <rect x="2" y="4" width={spans[kind]} height="8" rx="1" fill="currentColor" />
      </svg>
    );
  }
  // Icon sizes: a filled square, bigger for each.
  const boxes = { "box-s": 6, "box-m": 10, "box-l": 14 };
  if (boxes[kind]) {
    const b = boxes[kind];
    return (
      <svg {...box} aria-hidden="true">
        <rect x={10 - b / 2} y={8 - b / 2} width={b} height={b} rx="2" fill="currentColor" />
      </svg>
    );
  }
  // Image sizes: a picture (frame and mountain), bigger for each.
  const pictures = { "img-small": 8, "img-medium": 12, "img-large": 16 };
  if (pictures[kind]) {
    const w = pictures[kind];
    const h = Math.round(w * 0.8);
    const x = 10 - w / 2;
    const y = 8 - h / 2;
    return (
      <svg {...box} aria-hidden="true">
        <rect x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx="1.5" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d={`M${x + 1.5} ${y + h - 1.5} L${x + w * 0.4} ${y + h * 0.45} L${x + w * 0.6} ${y + h * 0.7} L${x + w * 0.72} ${y + h * 0.55} L${x + w - 1.5} ${y + h - 1.5} Z`} fill="currentColor" />
      </svg>
    );
  }
  // Images & photos Display: a grid of small tiles, a grid of squares that
  // fills the box, or a row of pictures with ‹ › (the auto one with a play
  // mark under it). [x, y, w, h] tiles.
  const displays = {
    "display-all": [[1, 2, 5, 5], [7.5, 2, 5, 5], [14, 2, 5, 5], [1, 9, 5, 5]],
    "display-fit": [[2, 1, 7, 6.5], [11, 1, 7, 6.5], [2, 8.5, 7, 6.5], [11, 8.5, 7, 6.5]],
    "display-carousel": [[5, 4, 4.5, 8], [10.5, 4, 4.5, 8]],
    "display-auto": [[5, 2, 4.5, 7], [10.5, 2, 4.5, 7]],
  };
  if (displays[kind]) {
    const row = kind === "display-carousel" || kind === "display-auto";
    const y = kind === "display-auto" ? 5.5 : 8;
    return (
      <svg {...box} aria-hidden="true">
        {displays[kind].map(([x, ty, w, h]) => (
          <rect key={`${x}-${ty}`} x={x} y={ty} width={w} height={h} rx="1" fill="currentColor" />
        ))}
        {row ? <path d={`M3 ${y - 2} L1 ${y} L3 ${y + 2} M17 ${y - 2} L19 ${y} L17 ${y + 2}`} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" /> : null}
        {kind === "display-auto" && <path d="M8.5 11 L12.5 13 L8.5 15 Z" fill="currentColor" />}
      </svg>
    );
  }
  // Images & photos Scrolling: a picture, with ‹ › beside it and/or dots
  // under it.
  const scrolls = { "scroll-off": [0, 0], "scroll-arrows": [1, 0], "scroll-dots": [0, 1], "scroll-both": [1, 1] };
  if (scrolls[kind]) {
    const [arrows, dots] = scrolls[kind];
    const h = dots ? 8 : 11;
    return (
      <svg {...box} aria-hidden="true">
        <rect x="5" y="1.5" width="10" height={h} rx="1" fill="currentColor" />
        {arrows ? (
          <path d={`M3 ${1.5 + h / 2 - 2} L1 ${1.5 + h / 2} L3 ${1.5 + h / 2 + 2} M17 ${1.5 + h / 2 - 2} L19 ${1.5 + h / 2} L17 ${1.5 + h / 2 + 2}`} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
        ) : null}
        {dots
          ? [7, 10, 13].map((cx) => <circle key={cx} cx={cx} cy="13.5" r="1.25" fill="currentColor" opacity={cx === 10 ? 1 : 0.45} />)
          : null}
      </svg>
    );
  }
  // The site default: a blank square.
  if (kind === "default") {
    return (
      <svg {...box} aria-hidden="true">
        <rect x="3.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  // Spacing: room above and below.
  const gaps = { "spacing-compact": 1, "spacing-normal": 3, "spacing-roomy": 5 };
  if (gaps[kind] !== undefined) {
    const g = gaps[kind];
    return (
      <svg {...box} aria-hidden="true">
        <rect x="2" y="1" width="16" height="1.5" rx="0.75" fill="currentColor" opacity="0.45" />
        <rect x="2" y="13.5" width="16" height="1.5" rx="0.75" fill="currentColor" opacity="0.45" />
        <rect x="5" y={2.5 + g} width="10" height={11 - 2 * g} rx="1" fill="currentColor" />
      </svg>
    );
  }
  return null;
}

// Shorter words where a row of buttons has little room (the full label is
// the button's tooltip).
const SHORT_TITLES = { "Site default": "Default", "Full width": "Full" };

// One choice from a few, as radio buttons: pictures or icons where there are
// some, else words. The rest of a choice's label is only its tooltip.
function Choices({ field, value, onChange, kind }) {
  // Unset is the empty option where there is one (as the renderers read it).
  const current = value ?? (field.options.some(([v]) => v === "") ? "" : field.options[0][0]);
  return (
    <div className={`choices choices-${kind}`} role="radiogroup" aria-label={field.label}>
      {field.options.map(([optionValue, label]) => {
        const [title] = splitLabel(label);
        const on = optionValue === current;
        return (
          // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
          <button
            key={optionValue}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? "choice on" : "choice"}
            title={kind === "icons" ? undefined : label}
            aria-label={kind === "icons" ? label : undefined}
            data-tip={kind === "icons" ? label : undefined}
            onClick={() => onChange(optionValue)}
          >
            {kind === "pictures" && <LayoutPicture kind={optionValue} />}
            {kind === "icons" ? (
              field.icons[optionValue] ? <ChoiceIcon kind={field.icons[optionValue]} /> : <span className="choice-title">{SHORT_TITLES[title] || title}</span>
            ) : (
              <span className="choice-title">
                {/* biome-ignore lint/suspicious/noLeakedRender: text either way, never a stray 0 */}
                {kind === "segmented" ? SHORT_TITLES[title] || title : title}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// How many: − / + through the options, with "All" (the empty value) last.
function Stepper({ field, value, onChange }) {
  const steps = [...field.options.filter(([v]) => v !== ""), ...field.options.filter(([v]) => v === "")];
  const index = Math.max(0, steps.findIndex(([v]) => v === (value ?? "")));
  const go = (i) => onChange(steps[Math.max(0, Math.min(steps.length - 1, i))][0]);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
    <div className="stepper" role="group" aria-label={field.label}>
      <button type="button" aria-label="Fewer" disabled={index === 0} onClick={() => go(index - 1)}>
        −
      </button>
      <output aria-live="polite">{steps[index][1]}</output>
      <button type="button" aria-label="More" disabled={index === steps.length - 1} onClick={() => go(index + 1)}>
        +
      </button>
    </div>
  );
}

// Several picks from a short list, as chips that toggle.
function ToggleChips({ field, value, onChange }) {
  const picked = (Array.isArray(value) ? value : []).filter((v) => !field.emptyIsAll || field.options.some(([known]) => known === v));
  // `emptyIsAll`: saved as nothing picked while every one is on, so choices
  // added later show too. The last one can't be switched off.
  const all = field.options.map(([v]) => v);
  const selected = field.emptyIsAll && !value?.length ? all : picked;
  const save = (next) => {
    if (field.emptyIsAll && !next.length) return;
    onChange(field.emptyIsAll && next.length === all.length ? [] : next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
    <div className="toggle-chips" role="group" aria-label={field.label}>
      {field.options.map(([optionValue, label]) => {
        const on = selected.includes(optionValue);
        return (
          <button
            key={optionValue}
            type="button"
            aria-pressed={on}
            className={on ? "chip on" : "chip"}
            title={label}
            onClick={() => save(on ? selected.filter((v) => v !== optionValue) : [...selected, optionValue])}
          >
            {on && <span aria-hidden="true">✓ </span>}
            {splitLabel(label)[0]}
          </button>
        );
      })}
    </div>
  );
}

// Pick and order options: picked ones listed with ↑ ↓ ×, a menu (or "Add
// all") for the rest. Picked values no longer offered show so they can be
// removed.
function OrderedField({ field, value, onChange }) {
  const options = field.options || [];
  const labels = new Map(options);
  const picked = Array.isArray(value) ? value : [];
  const rest = options.filter(([v]) => !picked.includes(v));
  const move = (i, delta) => {
    const next = [...picked];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    onChange(next);
  };
  return (
    <div className="ordered-field">
      {picked.length ? (
        <ol className="ordered-list">
          {picked.map((v, i) => {
            const label = labels.get(v) || field.missingLabel || v;
            return (
              <li key={v} className={labels.has(v) ? "" : "missing"}>
                <span className="ordered-label">{label}</span>
                <span className="ordered-actions">
                  <button type="button" className="icon-btn" aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                    ↑
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Move ${label} down`} disabled={i === picked.length - 1} onClick={() => move(i, 1)}>
                    ↓
                  </button>
                  <button type="button" className="icon-btn" aria-label={`Remove ${label}`} onClick={() => onChange(picked.filter((x) => x !== v))}>
                    ×
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="muted small">{field.emptyText}</p>
      )}
      {rest.length > 0 && (
        <div className="ordered-add">
          <select value="" aria-label={field.addLabel} onChange={(e) => e.target.value && onChange([...picked, e.target.value])}>
            <option value="">{field.addLabel}</option>
            {rest.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
          {rest.length > 1 && (
            <button type="button" className="btn btn-sm" onClick={() => onChange([...picked, ...rest.map(([v]) => v)])}>
              Add all
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Which visual control a field gets, or null for the plain one (long lists
// stay drop-downs).
function visualKind(field) {
  const options = Array.isArray(field.options) ? field.options : null;
  if (field.type === "checklist" && options && options.length && (options.length <= 6 || field.emptyIsAll)) return "chips";
  if (field.type !== "select" || field.dropdown || !options || options.length < 2) return null;
  if (field.icons) return "icons";
  if (field.segmented) return "segmented";
  if (field.name === "layout" && options.every(([v]) => PICTURES[v])) return "pictures";
  if (field.name === "limit" || field.name === "days") return "stepper";
  const short = options.every(([, label]) => splitLabel(label)[0].length <= 12);
  const plain = options.every(([, label]) => !splitLabel(label)[1]);
  if (options.length <= 5 && short && (plain || field.name.startsWith("layout_"))) return "segmented";
  if (options.length <= 4) return "cards";
  return null;
}

// A two-way choice (`onOff`: its on and off values) as a switch, its name on
// the left.
function SwitchRow({ field, value, onChange }) {
  const [on, off] = field.onOff;
  return (
    <label className="switch-row">
      <span className="label-with-tip">
        <span>{field.label}</span>
        {field.hint ? <InfoTip>{field.hint}</InfoTip> : null}
      </span>
      <span className="checkbox switch">
        <input type="checkbox" checked={(value ?? "") === on} onChange={(e) => onChange(e.target.checked ? on : off)} />
      </span>
    </label>
  );
}

function Field({ field, value, onChange, visual }) {
  if (visual && field.onOff) return <SwitchRow field={field} value={value} onChange={onChange} />;
  const kind = field.chips ? "chips" : visual ? visualKind(field) : null; // `chips`: a checklist as buttons anywhere
  if (kind === "chips") return <ToggleChips field={field} value={value} onChange={onChange} />;
  if (kind === "stepper") return <Stepper field={field} value={value} onChange={onChange} />;
  if (kind) return <Choices field={field} value={value} onChange={onChange} kind={kind} />;
  // A control of the screen's own (the schedule's tags).
  if (field.control) return field.control(value, onChange);
  switch (field.type) {
    case "textarea":
      return (
        <textarea aria-label={field.label} rows={field.rows || 3} value={value || ""} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      );
    case "select":
      return (
        <select aria-label={field.label} value={value} disabled={field.disabled} onChange={(e) => onChange(e.target.value)}>
          {field.options.map(([optionValue, label]) => (
            <option key={optionValue} value={optionValue}>
              {label}
            </option>
          ))}
        </select>
      );
    case "colorselect":
      return <ColorSelect field={field} value={value} onChange={onChange} />;
    case "image":
      return <ImageField field={field} value={value} onChange={onChange} />;
    case "list":
      return <ListField field={field} value={value} onChange={onChange} />;
    case "photos":
      return <PhotosField field={field} value={value} onChange={onChange} />;
    case "images":
      return <ImagesField field={field} value={value} onChange={onChange} />;
    case "date":
      return <input type="date" aria-label={field.label} value={value || ""} min={field.min} onChange={(e) => onChange(e.target.value)} />;
    case "color":
      // Just the picker: typing a color name is only on Website Style's Colors tab.
      return <ColorInput value={value} fallback={CUSTOM_START} label={field.label} typed={false} onChange={onChange} />;
    case "time":
      return <input type="time" aria-label={field.label} value={value || ""} onChange={(e) => onChange(e.target.value)} />;
    case "number":
      // Kept as typed text (props are strings); the renderers check the range.
      return (
        <input
          type="number"
          aria-label={field.label}
          inputMode="numeric"
          min={field.min}
          max={field.max}
          step="1"
          value={value || ""}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "multiselect":
      return <MultiSelectField field={field} value={value} onChange={onChange} />;
    case "ordered":
      return <OrderedField field={field} value={value} onChange={onChange} />;
    case "checklist": {
      const selected = Array.isArray(value) ? value : [];
      // Ticked values no longer offered still show so they can be unticked
      // (saving with them is refused).
      const known = new Set(field.options.map(([v]) => v));
      const stale = selected.filter((v) => !known.has(v)).map((v) => [v, field.staleLabel ? field.staleLabel(v) : `${v} (no longer available)`]);
      if (field.options.length === 0 && stale.length === 0) return <p className="muted small">{field.emptyText}</p>;
      return (
        <div className="checklist">
          {[...field.options, ...stale].map(([optionValue, label]) => (
            <label key={optionValue} className="checkbox">
              <input
                type="checkbox"
                checked={selected.includes(optionValue)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...selected, optionValue] : selected.filter((v) => v !== optionValue))
                }
              />
              {label}
            </label>
          ))}
        </div>
      );
    }
    case "checkbox":
      return (
        <label className="checkbox">
          <input type="checkbox" checked={value === true} disabled={field.disabled} onChange={(e) => onChange(e.target.checked)} />
          {field.text}
          {/* No label above it: the hint goes beside the words. */}
          {!field.label && field.hint && <InfoTip>{field.hint}</InfoTip>}
        </label>
      );
    case "url":
      return (
        <input aria-label={field.label} value={value || ""} placeholder={field.placeholder || "https://… or /page/"} onChange={(e) => onChange(e.target.value)} />
      );
    default:
      return <input aria-label={field.label} value={value || ""} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
}

// Fields sit in two columns (`half: true` takes one). `visual` swaps
// drop-downs for pictures, buttons, steppers, and chips. Label, hint, and
// placeholder may be functions of the values; showIf hides fields.
function resolveField(field, values) {
  const at = (v) => (typeof v === "function" ? v(values || {}) : v);
  return { ...field, label: at(field.label), hint: at(field.hint), placeholder: at(field.placeholder) };
}

// A field with `inline: true` sits beside the one before it (the Content
// block's heading size, next to the heading), without a label of its own.
export function FieldList({ fields, values, onChange, visual = false }) {
  const shown = fields.filter((f) => !f.showIf || f.showIf(values || {})).map((f) => resolveField(f, values));
  const rows = [];
  for (const field of shown) {
    if (field.inline && rows.length) rows.at(-1).inline.push(field);
    else rows.push({ field, inline: [] });
  }
  // Picking Custom starts its color (the field named by `custom`) at the one
  // there was, so the picker shows what the block has.
  const started = (field, v) => {
    if (v !== "custom" || !field.custom || values?.[field.custom]) return {};
    const before = (field.options.find(([o]) => o === values?.[field.name]) || field.options[0])[2];
    return { [field.custom]: parseColor(before || "") || CUSTOM_START };
  };
  const control = (field) =>
    field.readOnly ? (
      <p className="read-only">{field.display ? field.display(values?.[field.name]) : values?.[field.name] || "—"}</p>
    ) : (
      <Field field={field} value={values?.[field.name]} visual={visual} onChange={(v, preview) => onChange({ ...values, [field.name]: v, ...started(field, v), ...(field.preview ? { [`${field.name}_preview`]: preview || "" } : {}) })} />
    );
  return (
    <div className={visual ? "field-grid visual" : "field-grid"}>
      {rows.map(({ field, inline }) => (
        <div key={field.name} className={field.half ? "field half" : "field"}>
          {field.label && !(visual && field.onOff) ? <TipLabel hint={field.hint}>{field.label}</TipLabel> : null}
          {inline.length ? (
            <div className="field-inline">
              {control(field)}
              {inline.map((f) => (
                <span key={f.name} className="field-inline-extra">
                  {control(f)}
                </span>
              ))}
            </div>
          ) : (
            control(field)
          )}
        </div>
      ))}
    </div>
  );
}
