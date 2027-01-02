// COPY of frontend/src/components/platform/Prices.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useEffect, useState } from "react";
import { PRICED_FEATURES as FEATURES, api, toCents } from "../../frontend/src/common.js";
import { InfoTip, SectionBand } from "../../frontend/src/components/ui.js";
import { OLD_BACKEND, centsText, moment } from "./platform.js";

// Platform › Default prices (sites/prices.py): what each option costs one
// club for a year on its own. Bundles are compared with these, and a
// pick-and-choose bundle costs their sum. Empty: no price, so it isn't sold
// on its own. One draft, saved from the bar.
// Families and album space: one price per fixed block (prices.COUNTS: 25
// families, 100 GB); never unlimited.
const COUNTS = [
  ["families", "Families per 25", "Charged per block of 25 families in a bundle's limit, rounded up: a limit of 30 families is 2 blocks."],
  ["storage_gb", "Photo albums per 100 GB", "Charged on the total space for all photo albums, website and team, per block of 100 GB, rounded up."],
];
const LISTS = ["integrations"];
// A club's own domain, two prices (prices.py DOMAINS), with what each costs
// us (AWS prices, checked 2026-12-30).
const DOMAINS = [
  ["own_domain", "Migrate domain name", "A domain the club already owns, pointed at its website. Our costs: Route 53 zone $6 a year; CloudFront tenant free for the first 10 domains, then $20 a month for up to 200."],
  ["register_domain", "Purchase domain name", "A new .com, .org or .net we register through Route 53 for the club. Our costs: registration up to $30 a year, plus the Route 53 zone and CloudFront tenant."],
];
// A row saved before the split has one price per way (prices.py load()).
const domainCents = (v, way) => (v && typeof v === "object" ? v[way] ?? v.either ?? null : v);
const textMap = (map) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [k, centsText(v)]));

function toDraft(p) {
  return {
    base: centsText(p.base), own_domain: centsText(domainCents(p.own_domain, "connect")),
    register_domain: centsText(p.register_domain !== undefined ? p.register_domain : domainCents(p.own_domain, "register")), ...Object.fromEntries(FEATURES.map(([k]) => [k, centsText(p[k])])),
    ...Object.fromEntries(COUNTS.map(([k]) => [k, centsText(p[k].cents)])),
    ...Object.fromEntries(LISTS.map((k) => [k, textMap(p[k])])),
  };
}
const cents = (text, what) => (String(text ?? "").trim() === "" ? null : toCents(text, what));
function toBody(d) {
  return {
    base: cents(d.base, "Club communications"), ...Object.fromEntries(DOMAINS.map(([k, label]) => [k, cents(d[k], label)])), ...Object.fromEntries(FEATURES.map(([k, label]) => [k, cents(d[k], label)])),
    ...Object.fromEntries(COUNTS.map(([k, label]) => [k, { cents: cents(d[k], label) }])),
    ...Object.fromEntries(LISTS.map((k) => [k, Object.fromEntries(Object.entries(d[k]).map(([key, text]) => [key, cents(text, "Price")]))])),
  };
}

function PriceInput({ label, value, onChange }) {
  return (
    <span className="input-prefix price-input">
      <span aria-hidden="true">$</span>
      <input inputMode="decimal" value={value} placeholder="Not sold" aria-label={`${label}: price a year in dollars`} onChange={(e) => onChange(e.target.value)} />
    </span>
  );
}

function Row({ label, hint, children }) {
  return <div className="price-row"><div>{label}{hint ? <> <InfoTip>{hint}</InfoTip></> : null}</div><div className="price-row-inputs">{children}</div></div>;
}

function Group({ title, note, children }) {
  return (
    <section className="home-needs price-group">
      <header><h2>{title}</h2></header>
      {note ? <p className="muted">{note}</p> : null}
      <div className="price-rows">{children}</div>
    </section>
  );
}


export default function Prices({ band, error, setError }) {
  const [meta, setMeta] = useState(null);
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api.getPlatformPlans().then((d) => {
      if (!d.prices) {
        setError(OLD_BACKEND);
        return;
      }
      setMeta(d);
      setDraft(toDraft(d.prices));
    }, (e) => setError(e.message));
  }, [setError]);
  const prices = meta?.prices;
  const changed = draft && JSON.stringify(draft) !== JSON.stringify(toDraft(prices));
  const set = (key, value) => { setSaved(false); setDraft((d) => ({ ...d, [key]: value })); };
  const setIn = (key, inner, value) => { setSaved(false); setDraft((d) => ({ ...d, [key]: { ...d[key], [inner]: value } })); };
  async function save() {
    setBusy(true);
    setProblem("");
    try {
      const next = await api.savePrices(toBody(draft));
      setMeta((m) => ({ ...m, prices: next }));
      setDraft(toDraft(next));
      setSaved(true);
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  }
  const view = band(!prices ? (error ? "Not available." : "Loading…") : prices.updated_at ? `Last changed ${moment(prices.updated_at)} by ${prices.updated_by}.` : "");
  return (
    <div className="home-look">
      <SectionBand site={view.site} title="Default prices" note={view.note}
        tip="What each option costs one club for a year, on its own. Bundles show how their price compares.">
        {view.below}
      </SectionBand>
      {view.notice}
      {draft ? (
        <>
          <Group title="Features" note="These prices apply to Pick and choose. A Platform Admin must approve each purchase before payment.">
            <Row label="Club communications" hint="What every club has whatever it buys: teams, registration, billing and messages. Added to every bundle's default price."><PriceInput label="Club communications" value={draft.base} onChange={(v) => set("base", v)} /></Row>
            {FEATURES.map(([key, label]) => <Row key={key} label={label}><PriceInput label={label} value={draft[key]} onChange={(v) => set(key, v)} /></Row>)}
            {COUNTS.map(([key, label, hint]) => (
              <Row key={key} label={label} hint={hint}><PriceInput label={label} value={draft[key]} onChange={(v) => set(key, v)} /></Row>
            ))}
            {DOMAINS.map(([key, label, hint]) => <Row key={key} label={label} hint={hint}><PriceInput label={label} value={draft[key]} onChange={(v) => set(key, v)} /></Row>)}
            {Object.entries(meta.integrations || {}).map(([k, label]) => (
              <Row key={k} label={`${label} (coming soon)`} hint="Counts toward a bundle's default price. Not offered in pick and choose until it's built."><PriceInput label={label} value={draft.integrations[k]} onChange={(v) => setIn("integrations", k, v)} /></Row>
            ))}
          </Group>
          {prices?.updated_at ? <p className="muted">{view.note}</p> : null}
          {changed || saved ? (
            <section className="settings-save" aria-label="Default prices">
              <span role="status">{problem ? <span className="error-text">{problem}</span> : changed ? "Unsaved changes. They apply as soon as you save." : "Saved."}</span>
              {changed ? <button type="button" className="btn" disabled={busy} onClick={() => { setDraft(toDraft(prices)); setProblem(""); }}>Discard</button> : null}
              {changed ? <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button> : null}
            </section>
          ) : null}
        </>
      ) : error ? null : <p className="muted">Loading…</p>}
    </div>
  );
}
