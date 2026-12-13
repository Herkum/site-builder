import { useRef, useState } from "react";
import { api, tooLarge } from "../api.js";
import { imagePreview, videoStill } from "../media.js";
import { TipLabel } from "./InfoTip.jsx";
import { CropDialog } from "./CropDialog.jsx";

// An image: upload one, or paste a URL. With `crop` (the shape the site
// shows it in, width / height), a picked file is cropped first.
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
          aspect={field.crop}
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

function ListField({ field, value, onChange }) {
  const items = Array.isArray(value) ? value : [];
  const update = (index, next) => onChange(items.map((item, i) => (i === index ? next : item)));
  const move = (index, delta) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    onChange(next);
  };

  return (
    <div className="list-field">
      {items.map((item, index) => (
        <fieldset key={index} className="list-item">
          <legend>
            {field.itemLabel} {index + 1}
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
              <button
                type="button"
                className="icon-btn"
                title="Remove"
                onClick={() => onChange(items.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </span>
          </legend>
          <FieldList fields={field.fields} values={item} onChange={(next) => update(index, next)} />
        </fieldset>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => onChange([...items, structuredClone(field.newItem)])}>
        + Add {field.itemLabel.toLowerCase()}
      </button>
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
  featured: ["featured"],
  inline: ["pills"],
  tiers: ["tier-big", "tier-small"],
  spotlight: ["spot"],
};

function LayoutPicture({ kind }) {
  return (
    <span className="pic" aria-hidden="true">
      {PICTURES[kind].map((part, i) => (
        <span key={i} className={`pic-${part}`}>
          {part === "cards" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "pills" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "tier-big" && [0, 1].map((n) => <i key={n} />)}
          {part === "tier-small" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "featured" && [0, 1, 2].map((n) => <i key={n} />)}
          {part === "media" && <i />}
          {part === "line" && <i />}
          {part === "spot" && <i />}
        </span>
      ))}
    </span>
  );
}

// Shorter words where a row of buttons has little room (the full label is
// the button's tooltip).
const SHORT_TITLES = { "Site default": "Default", "Full width": "Full" };

// One choice from a few, as radio buttons drawn as cards or pills.
function Choices({ field, value, onChange, kind }) {
  const current = value ?? field.options[0][0];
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
            onClick={() => onChange(optionValue)}
          >
            {kind === "pictures" && <LayoutPicture kind={optionValue} />}
            <span className="choice-title">{kind === "segmented" ? SHORT_TITLES[title] || title : title}</span>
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
  if (field.type !== "select" || !options || options.length < 2) return null;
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
    case "image":
      return <ImageField field={field} value={value} onChange={onChange} />;
    case "list":
      return <ListField field={field} value={value} onChange={onChange} />;
    case "photos":
      return <PhotosField field={field} value={value} onChange={onChange} />;
    case "date":
      return <input type="date" value={value || ""} min={field.min} onChange={(e) => onChange(e.target.value)} />;
    case "color":
      return <input type="color" value={/^#[0-9a-fA-F]{6}$/.test(value || "") ? value : "#eef1f6"} onChange={(e) => onChange(e.target.value)} />;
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
export function FieldList({ fields, values, onChange, visual = false }) {
  return (
    <div className={visual ? "field-grid visual" : "field-grid"}>
      {fields.map((field) => (
        <div key={field.name} className={field.half ? "field half" : "field"}>
          <TipLabel hint={field.hint}>{field.label}</TipLabel>
          {field.readOnly ? (
            <p className="read-only">{field.display ? field.display(values?.[field.name]) : values?.[field.name] || "—"}</p>
          ) : (
            <Field field={field} value={values?.[field.name]} visual={visual} onChange={(v) => onChange({ ...values, [field.name]: v })} />
          )}
        </div>
      ))}
    </div>
  );
}
