// COPY of frontend/src/components/platform/ClubSettings.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useEffect, useState } from "react";
import { CUSTOM_PLAN, FEATURES, api, formatDate, offsetIso } from "../../frontend/src/common.js";
import { FieldList } from "../../frontend/src/components/ui.js";
import { TypeName } from "./Shared.jsx";
import { sameName } from "./platform.js";

// Platform › Management, one club, Settings (sites/settings.py): putting a
// club's name, limits or paid year right by hand. Three steps so it isn't
// done by mistake: read, change, then a review with a reason and the club's
// name typed out. Logged with old and new values; its Club Managers are told.
const MAX_DAYS = 366 * 5;
const LIMITS = ["site_builder", "store", "albums", "storage_gb", "families", "own_domain"];
const count = (n) => (Number(n) ? String(n) : "");

const toForm = (s) => ({ name: s.name, paid_through: s.paid_through, plan_id: s.plan_id, ...formLimits(s.limits) });
const formLimits = (l) => ({ site_builder: l.site_builder === true, store: l.store === true, albums: l.albums === true, storage_gb: count(l.storage_gb), families: count(l.families),
  own_domain: l.own_domain || "" });

function fieldsFor(settings, meta) {
  const known = (meta?.plans || []).map((p) => [p.plan_id, p.name]);
  const own = settings.plan_id && settings.plan_id !== CUSTOM_PLAN && !known.some(([id]) => id === settings.plan_id) ? [[settings.plan_id, settings.plan_name]] : [];
  return [
    { name: "name", label: "Name", type: "text", half: true },
    { name: "paid_through", label: "Paid through", type: "date", half: true, min: offsetIso(0), max: offsetIso(MAX_DAYS),
      hint: "From today on. To end a club, cancel its subscription instead." },
    { name: "plan_id", label: "Bundle", type: "select", options: [...(settings.plan_id ? [] : [["", "None (no limits)"]]), ...own, ...known, [CUSTOM_PLAN, "Pick and choose"]],
      hint: "Picking one fills in what it includes below. Nothing is charged." },
    ...FEATURES.map(([name, label]) => ({ name, label, type: "checkbox", half: true, text: "Included" })),
    { name: "storage_gb", label: "Album space (GB)", type: "number", half: true, min: 0, placeholder: "No limit", showIf: (v) => v.albums },
    { name: "families", label: "Families", type: "number", half: true, min: 0, placeholder: "No limit" },
    { name: "own_domain", label: "Own domain", type: "select", half: true, options: Object.entries(meta?.own_domain_choices || { "": "No" }) },
  ];
}

function say(field, value) {
  if (field.type === "checkbox") return value ? "Included" : "Not included";
  if (field.type === "date") return value ? formatDate(value) : "Never paid for";
  if (field.type === "number") return Number(value) ? Number(value).toLocaleString() : "No limit";
  if (field.type === "select") return field.options.find(([k]) => String(k) === String(value))?.[1] || "—";
  return value || "—";
}

export default function ClubSettings({ club, settings, bundle, onSaved }) {
  const [meta, setMeta] = useState(null);
  const [values, setValues] = useState(null); // null: only reading
  const [reviewing, setReviewing] = useState(false);
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getPlatformPlans().then(setMeta, (e) => setError(e.message));
  }, []);
  const before = toForm(settings);
  const fields = fieldsFor(settings, meta);
  const shown = (v) => fields.filter((f) => !f.showIf || f.showIf(v));
  const changes = values ? fields.filter((f) => String(values[f.name] ?? "") !== String(before[f.name] ?? "") && (!f.showIf || f.showIf(values))) : [];
  const others = (bundle?.used || []).filter((c) => c.site_id !== club.site_id).map((c) => c.name);
  const sharesChange = changes.some((f) => f.name !== "name");

  function edit(next) {
    const preset = next.plan_id !== values.plan_id && meta?.plans.find((p) => p.plan_id === next.plan_id);
    setValues(preset ? { ...next, ...formLimits(preset.limits) } : next);
  }
  function stop() {
    setValues(null);
    setReviewing(false);
    setReason("");
    setTyped("");
    setError("");
  }
  async function save() {
    setBusy(true);
    setError("");
    const sent = {};
    for (const name of ["name", "paid_through"]) if (changes.some((f) => f.name === name)) sent[name] = values[name];
    if (changes.some((f) => f.name === "plan_id" || LIMITS.includes(f.name))) {
      Object.assign(sent, { plan_id: values.plan_id, limits: Object.fromEntries(LIMITS.map((k) => [k, k === "storage_gb" && !values.albums ? "0" : values[k] || (typeof values[k] === "boolean" ? false : k === "own_domain" ? "" : "0")])) });
    }
    try {
      await api.platformAction(club.site_id, { action: "settings", changes: sent, seen: settings, reason, confirm: typed });
      stop();
      await onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!values) {
    return (
      <>
        <dl className="detail-list">
          {shown(before).map((f) => <div key={f.name} className="detail-row"><dt>{f.label}</dt><dd>{say(f, before[f.name])}</dd></div>)}
        </dl>
        <p className="muted small">What the club bought sets these. Change them by hand only to put something right: add-ons aren't counted here, and renewing puts the club on its bundle as it's sold then.</p>
        {error ? <p className="error-text" role="alert">{error}</p> : null}
        <div><button type="button" className="btn" disabled={!meta} onClick={() => setValues(before)}>Change settings…</button></div>
      </>
    );
  }
  if (!reviewing) {
    return (
      <>
        <FieldList fields={fields} values={values} onChange={edit} />
        <div className="step-actions">
          <span className="muted small">{changes.length ? `${changes.length} changed. Nothing is saved until you review it.` : "Nothing changed yet."}</span>
          <button type="button" className="btn" onClick={stop}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!changes.length} onClick={() => setReviewing(true)}>Review changes</button>
        </div>
      </>
    );
  }
  return (
    <>
      <table className="home-table home-table-compact change-table">
        <thead><tr><th>Setting</th><th>Now</th><th>Will be</th></tr></thead>
        <tbody>{changes.map((f) => <tr key={f.name}><td>{f.label}</td><td className="muted">{say(f, before[f.name])}</td><td><strong>{say(f, values[f.name])}</strong></td></tr>)}</tbody>
      </table>
      {others.length && sharesChange ? <p className="danger-note">These clubs share one bundle, so everything but the name changes for {others.join(", ")} too.</p> : null}
      <label className="field">
        <span>Reason (kept in the club's history and emailed to its Club Managers)</span>
        {/* biome-ignore lint/a11y/noAutofocus: opens on request (a dialog or menu), so focus starts in it */}
        <textarea rows={2} value={reason} maxLength={500} autoFocus onChange={(e) => setReason(e.target.value)} />
      </label>
      <TypeName name={settings.name} value={typed} onChange={setTyped} />
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <div className="step-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => setReviewing(false)}>Back</button>
        <button type="button" className="btn btn-primary" disabled={busy || !reason.trim() || !sameName(typed, settings.name)} onClick={save}>{busy ? "Saving…" : "Save changes"}</button>
      </div>
    </>
  );
}
