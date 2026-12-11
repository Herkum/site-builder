import { useRef, useState } from "react";
import { api } from "../api.js";

function ImageField({ value, onChange }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
        onChange={(e) => upload(e.target.files[0])}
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

function Field({ field, value, onChange }) {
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
      return <ImageField value={value} onChange={onChange} />;
    case "list":
      return <ListField field={field} value={value} onChange={onChange} />;
    case "date":
      return <input type="date" value={value || ""} min={field.min} onChange={(e) => onChange(e.target.value)} />;
    case "time":
      return <input type="time" value={value || ""} onChange={(e) => onChange(e.target.value)} />;
    case "checklist": {
      const selected = Array.isArray(value) ? value : [];
      if (field.options.length === 0) return <p className="muted small">{field.emptyText}</p>;
      return (
        <div className="checklist">
          {field.options.map(([optionValue, label]) => (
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
// short fields, like date and time), anything else the full width.
export function FieldList({ fields, values, onChange }) {
  return (
    <div className="field-grid">
      {fields.map((field) => (
        <div key={field.name} className={field.half ? "field half" : "field"}>
          <span>{field.label}</span>
          {field.readOnly ? (
            <p className="read-only">{field.display ? field.display(values?.[field.name]) : values?.[field.name] || "—"}</p>
          ) : (
            <Field field={field} value={values?.[field.name]} onChange={(v) => onChange({ ...values, [field.name]: v })} />
          )}
          {field.hint && <small>{field.hint}</small>}
        </div>
      ))}
    </div>
  );
}
