import { useEffect, useRef, useState } from "react";
import { api, tooLarge } from "../api.js";
import { imagePreview, videoStill } from "../media.js";
import { InfoTip, TipLabel } from "./InfoTip.jsx";
import { CropDialog } from "./CropDialog.jsx";

// A typed color as #rrggbb: a hex code (#fc0, #ffcc00, with or without
// the #) or any CSS color name ("navy", "gold"), read by the browser's own
// parser (a canvas normalizes what it understands); "" if it isn't one.
export function parseColor(text) {
  let t = String(text || "").trim();
  if (!t) return "";
  if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(t)) t = `#${t}`;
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
  return a === b && /^#[0-9a-f]{6}$/i.test(a) ? a.toLowerCase() : "";
}

// A color: the picker, and a box to type a name or hex code (applied on
// Enter or leaving the box; something that isn't a color is shown in red
// and left alone).
// `typed: false` leaves out the typing box (beside a drop-down that already
// shows the color: just the picker).
export function ColorInput({ value, onChange, label, fallback = "#000000", typed = true }) {
  const hex = /^#[0-9a-f]{6}$/i.test(value || "") ? value.toLowerCase() : "";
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
      {typed && (
      <input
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
      />
      )}
    </span>
  );
}

// An image: upload one, or paste a URL. With `crop` (the shape the site
// shows it in, width / height), a picked file is cropped first; `crop: "any"`
// lets the person pick the shape (IMAGE_SHAPES), the photo's own by default.
const IMAGE_SHAPES = [
  ["Original", null],
  ["Landscape", 3 / 2],
  ["Wide", 16 / 9],
  ["Square", 1],
  ["Portrait", 4 / 5],
];
function ImageField({ field = {}, value, onChange }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cropping, setCropping] = useState(null); // the picked file, while it's cropped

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
    setError("");
    try {
      onChange(await api.uploadImage(file));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
      inputRef.current.value = "";
    }
  }

  return (
    <div className="image-field">
      {cropping && (
        <CropDialog
          file={cropping}
          aspect={field.crop === "any" ? 1 : field.crop}
          shapes={field.crop === "any" ? IMAGE_SHAPES : null}
          onClose={() => setCropping(null)}
          onUse={(cropped) => {
            setCropping(null);
            upload(cropped);
          }}
        />
      )}
      {value ? <img src={value} alt="" className="image-thumb" /> : <div className="image-thumb empty">No image</div>}
      <div className="image-actions">
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()} disabled={busy}>
          {busy ? "Uploading…" : value ? "Replace" : "Upload"}
        </button>
        {value && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onChange("")}>
            Remove
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(e) => pick(e.target.files[0])}
      />
      <input
        className="image-url"
        placeholder="…or paste an image URL"
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <p className="error-text">{error}</p>}
    </div>
  );
}

// Several photos for a grid on the page (an Image block's "Several photos"):
// pick many image files at once; they upload one at a time and appear as
// they finish, each as {src, alt}. No videos: those need an album, whose
// save converts them.
function ImagesField({ value, onChange }) {
  const inputRef = useRef(null);
  const [progress, setProgress] = useState(null); // { done, total }
  const [error, setError] = useState("");
  const images = Array.isArray(value) ? value : [];
  const latest = useRef({ images, onChange });
  latest.current = { images, onChange };

  async function upload(files) {
    const failed = [];
    const queue = [...files];
    setError("");
    setProgress({ done: 0, total: queue.length });
    for (const [i, file] of queue.entries()) {
      try {
        const src = await api.uploadImage(file);
        latest.current.onChange([...latest.current.images, { src, alt: "" }]);
      } catch (e) {
        failed.push(`${file.name}: ${e.message}`);
      }
      setProgress({ done: i + 1, total: queue.length });
    }
    if (failed.length) setError(failed.join(" "));
    setProgress(null);
    inputRef.current.value = "";
  }

  const update = (index, patch) => onChange(images.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const move = (index, delta) => {
    const next = [...images];
    const [image] = next.splice(index, 1);
    next.splice(index + delta, 0, image);
    onChange(next);
  };

  return (
    <div className="photos-field">
      <div className="photos-field-actions">
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()} disabled={!!progress}>
          {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…` : "+ Add photos"}
        </button>
        <span className="muted small">{images.length} photos. Pick several at once; each up to 10 MB.</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        hidden
        onChange={(e) => e.target.files.length && upload(e.target.files)}
      />
      {error && <p className="error-text">{error}</p>}
      {images.length > 0 && (
        <ul className="photos-grid">
          {images.map((image, index) => (
            <li key={`${image.src}-${index}`} className="photo-tile">
              <img src={image.src} alt="" />
              <div className="photo-tile-actions">
                <button type="button" className="icon-btn" title="Move earlier" disabled={index === 0} onClick={() => move(index, -1)}>
                  ←
                </button>
                <button type="button" className="icon-btn" title="Move later" disabled={index === images.length - 1} onClick={() => move(index, 1)}>
                  →
                </button>
                <button type="button" className="icon-btn" title="Remove" onClick={() => onChange(images.filter((_, i) => i !== index))}>
                  ×
                </button>
              </div>
              <input
                className="photo-caption"
                value={image.alt || ""}
                placeholder="Description"
                title="Read aloud by screen readers"
                maxLength={200}
                onChange={(e) => update(index, { alt: e.target.value })}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// A photo album's photos and videos: pick many files at once; they upload
// one at a time and appear as they finish. Each gets a scaled-down preview
// made here in the browser (a thumbnail, or a video's still frame) that
// pages show in grids. The first item with a picture is the album's cover.
function PhotosField({ field, value, onChange }) {
  const inputRef = useRef(null);
  const [progress, setProgress] = useState(null); // { done, total }
  const [error, setError] = useState("");
  const photos = Array.isArray(value) ? value : [];
  // Uploads finish after re-renders, so they add to the latest list (and
  // the latest onChange, whose form values are current) rather than the
  // ones captured when they started.
  const latest = useRef({ photos, onChange });
  latest.current = { photos, onChange };
  const max = field.max || 200;

  async function upload(files) {
    // Too-large files are turned away before anything uploads.
    const failed = [...files].map(tooLarge).filter(Boolean);
    const fits = [...files].filter((file) => !tooLarge(file));
    const room = max - latest.current.photos.length;
    const queue = fits.slice(0, Math.max(room, 0));
    if (fits.length > queue.length) failed.push(`An album holds up to ${max} photos and videos; ${fits.length - queue.length} weren't added.`);
    setError(failed.join(" ")); // shown right away, while the rest upload
    setProgress({ done: 0, total: queue.length });
    for (const [i, file] of queue.entries()) {
      try {
        const video = file.type.startsWith("video/");
        const preview = video ? await videoStill(file) : await imagePreview(file);
        const item = await api.uploadMedia(file, preview);
        latest.current.onChange([...latest.current.photos, item]);
      } catch (e) {
        failed.push(`${file.name}: ${e.message}`);
      }
      setProgress({ done: i + 1, total: queue.length });
    }
    if (failed.length) setError(failed.join(" "));
    setProgress(null);
    inputRef.current.value = "";
  }

  const update = (index, patch) => onChange(photos.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  const move = (index, delta) => {
    const next = [...photos];
    const [photo] = next.splice(index, 1);
    next.splice(index + delta, 0, photo);
    onChange(next);
  };

  return (
    <div className="photos-field">
      <div className="photos-field-actions">
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current.click()} disabled={!!progress || photos.length >= max}>
          {progress ? `Uploading ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…` : "+ Add photos"}
        </button>
        <span className="muted small">
          {photos.length} of {max}. Photos up to 10 MB, videos (MP4, MOV, WebM) up to 30 MB; videos are converted to MP4 after you
          save, and show on the site when that's done (usually a minute). The first one is the cover.
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
        multiple
        hidden
        onChange={(e) => e.target.files.length && upload(e.target.files)}
      />
      {error && <p className="error-text">{error}</p>}
      {photos.length > 0 && (
        <ul className="photos-grid">
          {photos.map((photo, index) => (
            <li key={`${photo.src}-${index}`} className="photo-tile">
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
              <div className="photo-tile-actions">
                <button type="button" className="icon-btn" title="Move earlier" disabled={index === 0} onClick={() => move(index, -1)}>
                  ←
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title="Move later"
                  disabled={index === photos.length - 1}
                  onClick={() => move(index, 1)}
                >
                  →
                </button>
                <button type="button" className="icon-btn" title="Remove" onClick={() => onChange(photos.filter((_, i) => i !== index))}>
                  ×
                </button>
              </div>
              <input
                className="photo-caption"
                value={photo.caption || ""}
                placeholder="Caption"
                maxLength={200}
                onChange={(e) => update(index, { caption: e.target.value })}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// A list of items, each a small form. With `collapsible`, each item folds
// to its header (its first field's value, e.g. a card's title); new items
// start open.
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
    next.has(index) ? next.delete(index) : next.add(index);
    return next;
  });

  return (
    <div className="list-field">
      {items.map((item, index) => {
        const shut = field.collapsible && !open.has(index);
        const name = String(item?.[field.fields[0].name] || "").trim();
        return (
          <div key={index} className={shut ? "list-item shut" : "list-item"} role="group" aria-label={`${field.itemLabel} ${index + 1}`}>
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
              <span className="list-item-actions">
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
              </span>
            </div>
            {!shut && (
              <div className="list-item-body">
                <FieldList fields={field.fields} values={item} onChange={(next) => update(index, next)} />
              </div>
            )}
          </div>
        );
      })}
      <button type="button" className="btn btn-sm" onClick={add}>
        + Add {field.itemLabel.toLowerCase()}
      </button>
    </div>
  );
}

// A drop-down of colors, each with a swatch of the color it is on this site
// (options are [value, label, css color]; no color draws a rainbow, for
// Custom). Unset is the first option.
// The standard color picker: Website Style's text colors use it too.
// With `onCustom`, choosing "custom" opens the system color picker (from
// `customColor`) and reports the color picked; nothing else is shown.
export function ColorSelect({ field, value, onChange, onCustom, customColor = "#000000" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const picker = useRef(null);
  const current = field.options.find(([v]) => v === value) || field.options[0];
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const swatch = (color) => <span className={color ? "swatch" : "swatch swatch-any"} style={color ? { background: color } : undefined} aria-hidden="true" />;
  const pick = (v) => {
    setOpen(false);
    if (v === "custom" && onCustom && picker.current) {
      picker.current.value = /^#[0-9a-f]{6}$/i.test(customColor) ? customColor : "#000000";
      if (picker.current.showPicker) picker.current.showPicker();
      else picker.current.click();
      return;
    }
    onChange(v);
  };
  return (
    <div className="color-select" ref={ref} onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button type="button" className="color-select-button" aria-haspopup="listbox" aria-expanded={open} aria-label={field.label} onClick={() => setOpen(!open)}>
        {swatch(current[2])}
        <span className="color-select-label">{current[1]}</span>
        <span className="color-select-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <ul className="color-select-menu" role="listbox" aria-label={field.label}>
          {field.options.map(([v, label, color]) => (
            <li key={v} role="option" aria-selected={v === current[0]}>
              <button type="button" className={v === current[0] ? "on" : ""} onClick={() => pick(v)}>
                {swatch(color)}
                {label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {onCustom && (
        <input
          ref={picker}
          type="color"
          className="color-select-picker"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => onCustom(e.target.value)}
        />
      )}
    </div>
  );
}

// Several picks from a list: chips (× removes) and a drop-down of the rest.
// A value no longer among the options (e.g. a coach who lost the Coach
// role) still shows, flagged by `staleLabel`, so it can be removed.
function MultiSelectField({ field, value, onChange }) {
  const selected = Array.isArray(value) ? value : [];
  const labels = Object.fromEntries(field.options);
  const remaining = field.options.filter(([v]) => !selected.includes(v));
  const full = field.max && selected.length >= field.max;
  const label = (v) => labels[v] || (field.staleLabel ? field.staleLabel(v) : v);
  return (
    <div className="multi-select">
      {selected.length > 0 && (
        <div className="multi-select-chips">
          {selected.map((v) => (
            <span key={v} className={labels[v] ? "tag" : "tag tag-stale"}>
              {label(v)}
              <button type="button" aria-label={`Remove ${label(v)}`} onClick={() => onChange(selected.filter((x) => x !== v))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {field.options.length === 0 ? (
        <p className="muted small">{field.emptyText}</p>
      ) : (
        <select value="" disabled={full || remaining.length === 0} onChange={(e) => e.target.value && onChange([...selected, e.target.value])}>
          <option value="">{full ? `Up to ${field.max}` : remaining.length ? field.placeholder || "Add…" : "Everyone is added"}</option>
          {remaining.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

// --- Visual controls (block settings: FieldList with `visual`) -------------
// The same values as the drop-downs they replace, so saved blocks and the
// published site don't change; only how the choice is shown.

// "Table: number, name, ..." -> "Table" and "number, name, ...";
// "Normal (a section heading)" -> "Normal" and "a section heading".
function splitLabel(label) {
  const m = String(label).match(/^([^:(,]+?)\s*(?:[:,]\s*|\(\s*)(.+?)\)?$/);
  return m ? [m[1], m[2]] : [String(label), ""];
}

// A small drawing of each block layout (see LayoutPicture in styles.css).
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
};

function LayoutPicture({ kind }) {
  return (
    <span className="pic" aria-hidden="true">
      {PICTURES[kind].map((part, i) => (
        <span key={i} className={`pic-${part}`}>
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
      <svg {...box}>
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
      <svg {...box}>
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
      <svg {...box}>
        <path d={`M4 15 V${3 + radii[kind]} Q4 3 ${4 + radii[kind]} 3 H17`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </svg>
    );
  }
  // Block alignment: a small block inside the page's frame, at its left,
  // middle, or right.
  const spots = { "block-left": 3, "block-center": 7, "block-right": 11 };
  if (spots[kind] !== undefined) {
    return (
      <svg {...box}>
        <rect x="0.5" y="1.5" width="19" height="13" rx="2" fill="none" stroke="currentColor" opacity="0.45" />
        <rect x={spots[kind]} y="4" width="6" height="8" rx="1" fill="currentColor" />
      </svg>
    );
  }
  // Icon sizes: a filled square, bigger for each.
  const boxes = { "box-s": 6, "box-m": 10, "box-l": 14 };
  if (boxes[kind]) {
    const b = boxes[kind];
    return (
      <svg {...box}>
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
      <svg {...box}>
        <rect x={x + 0.5} y={y + 0.5} width={w - 1} height={h - 1} rx="1.5" fill="none" stroke="currentColor" strokeWidth="1" />
        <path d={`M${x + 1.5} ${y + h - 1.5} L${x + w * 0.4} ${y + h * 0.45} L${x + w * 0.6} ${y + h * 0.7} L${x + w * 0.72} ${y + h * 0.55} L${x + w - 1.5} ${y + h - 1.5} Z`} fill="currentColor" />
      </svg>
    );
  }
  // The site default: a blank square.
  if (kind === "default") {
    return (
      <svg {...box}>
        <rect x="3.5" y="1.5" width="13" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  // Width: the content's share of the page. Spacing: room above and below.
  const widths = { "width-narrow": 6, "width-normal": 10, "width-wide": 14 };
  if (widths[kind]) {
    const w = widths[kind];
    return (
      <svg {...box}>
        <rect x="0.5" y="1.5" width="19" height="13" rx="2" fill="none" stroke="currentColor" opacity="0.45" />
        <rect x={10 - w / 2} y="4" width={w} height="8" rx="1" fill="currentColor" />
      </svg>
    );
  }
  const gaps = { "spacing-compact": 1, "spacing-normal": 3, "spacing-roomy": 5 };
  if (gaps[kind] !== undefined) {
    const g = gaps[kind];
    return (
      <svg {...box}>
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

// One choice from a few, as radio buttons drawn as cards or pills.
function Choices({ field, value, onChange, kind }) {
  // Unset is the empty option where there is one (as the renderers read it).
  const current = value ?? (field.options.some(([v]) => v === "") ? "" : field.options[0][0]);
  return (
    <div className={`choices choices-${kind}`} role="radiogroup" aria-label={field.label}>
      {field.options.map(([optionValue, label]) => {
        const [title, detail] = splitLabel(label);
        const on = optionValue === current;
        return (
          <button
            key={optionValue}
            type="button"
            role="radio"
            aria-checked={on}
            className={on ? "choice on" : "choice"}
            title={kind === "segmented" ? label : undefined}
            aria-label={kind === "icons" ? label : undefined}
            data-tip={kind === "icons" ? label : undefined}
            onClick={() => onChange(optionValue)}
          >
            {kind === "pictures" && <LayoutPicture kind={optionValue} />}
            {kind === "icons" ? (
              field.icons[optionValue] ? <ChoiceIcon kind={field.icons[optionValue]} /> : <span className="choice-title">{SHORT_TITLES[title] || title}</span>
            ) : (
              <span className="choice-title">{kind === "segmented" ? SHORT_TITLES[title] || title : title}</span>
            )}
            {kind === "cards" && detail && <span className="choice-detail">{detail}</span>}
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
  const selected = Array.isArray(value) ? value : [];
  return (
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
            onClick={() => onChange(on ? selected.filter((v) => v !== optionValue) : [...selected, optionValue])}
          >
            {on && <span aria-hidden="true">✓ </span>}
            {splitLabel(label)[0]}
          </button>
        );
      })}
    </div>
  );
}

// Which visual control a field gets, or null for the plain one. Long lists
// (teams, albums) stay drop-downs.
// Pick some of the options and put them in order: the picked ones as a
// list with ↑ ↓ and ×, and a menu (or "Add all") for the rest. Picked values
// that are no longer options (a deleted team) show so they can be removed.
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

function visualKind(field) {
  const options = Array.isArray(field.options) ? field.options : null;
  if (field.type === "checklist" && options && options.length && options.length <= 6) return "chips";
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

function Field({ field, value, onChange, visual }) {
  const kind = visual ? visualKind(field) : null;
  if (kind === "chips") return <ToggleChips field={field} value={value} onChange={onChange} />;
  if (kind === "stepper") return <Stepper field={field} value={value} onChange={onChange} />;
  if (kind) return <Choices field={field} value={value} onChange={onChange} kind={kind} />;
  switch (field.type) {
    case "textarea":
      return (
        <textarea rows={field.rows || 3} value={value || ""} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      );
    case "select":
      return (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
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
      return <input type="date" value={value || ""} min={field.min} onChange={(e) => onChange(e.target.value)} />;
    case "color":
      // Just the picker: typing a color name is only on Website Style's Colors tab.
      return <ColorInput value={value} fallback="#eef1f6" label={field.label} typed={false} onChange={onChange} />;
    case "time":
      return <input type="time" value={value || ""} onChange={(e) => onChange(e.target.value)} />;
    case "multiselect":
      return <MultiSelectField field={field} value={value} onChange={onChange} />;
    case "ordered":
      return <OrderedField field={field} value={value} onChange={onChange} />;
    case "checklist": {
      const selected = Array.isArray(value) ? value : [];
      // Ticked values that are no longer options (e.g. a coach who lost the
      // Coach role) still show, so they can be unticked; saving with them
      // would be refused.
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
          <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
          {field.text}
          {/* No label above it: the hint goes beside the words. */}
          {!field.label && field.hint && <InfoTip>{field.hint}</InfoTip>}
        </label>
      );
    case "url":
      return (
        <input value={value || ""} placeholder={field.placeholder || "https://… or /page/"} onChange={(e) => onChange(e.target.value)} />
      );
    default:
      return <input value={value || ""} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
}

// Fields sit in a two-column grid: `half: true` takes one column (pair two
// short fields, like date and time), anything else the full width. With
// `visual` (block settings), choices show as pictures, buttons, cards,
// steppers, and chips instead of drop-downs where they fit.
// A field's label, hint, and placeholder may be functions of the values
// (a payment method's "Registered to" changes with its type), and showIf
// hides a field the values don't need.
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
    if (field.inline && rows.length) rows[rows.length - 1].inline.push(field);
    else rows.push({ field, inline: [] });
  }
  const control = (field) =>
    field.readOnly ? (
      <p className="read-only">{field.display ? field.display(values?.[field.name]) : values?.[field.name] || "—"}</p>
    ) : (
      <Field field={field} value={values?.[field.name]} visual={visual} onChange={(v) => onChange({ ...values, [field.name]: v })} />
    );
  return (
    <div className={visual ? "field-grid visual" : "field-grid"}>
      {rows.map(({ field, inline }) => (
        <div key={field.name} className={field.half ? "field half" : "field"}>
          {field.label ? <TipLabel hint={field.hint}>{field.label}</TipLabel> : null}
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
