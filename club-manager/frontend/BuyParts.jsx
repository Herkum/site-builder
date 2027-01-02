// COPY of frontend/src/components/BuyParts.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (club-manager/architecture.md).
import { useState } from "react";
import { PRICED_FEATURES, api, countPriced, customPrice, domainWith, perClub, planSummary, priceLabel, soldOut } from "../../frontend/src/common.js";

// What My Clubs sells, as choices (MyClubs.jsx, ManagedClub.jsx): preset
// bundles, a bundle put together from options, and the checkout's discount code.

// Preset bundles as cards. `current`: the club's own (when renewing), which
// it can renew on even once it's sold out.
export function BundleCards({ plans, value, onChange, current = "" }) {
  return (
    <fieldset className="bundle-cards" aria-label="Preset bundles">
      {plans.map((p) => {
        const gone = soldOut(p) && p.plan_id !== current;
        return (
          <label key={p.plan_id} className={`bundle-card${value === p.plan_id ? " on" : ""}${gone ? " gone" : ""}`}>
            <input type="radio" name="plan" value={p.plan_id} checked={value === p.plan_id} disabled={gone} onChange={() => onChange(p.plan_id)} />
            <span className="bundle-card-head"><strong>{p.name}</strong>
              {gone ? <span className="pill">Sold out</span> : p.left ? <span className="pill pill-warn">{p.left} left</span> : null}</span>
            <span className="bundle-price"><strong>{priceLabel(Number(p.price_cents))}</strong> {perClub(p) ? "per club a year" : "a year"}</span>
            {p.description ? <span className="muted small">{p.description}</span> : null}
            <span className="bundle-includes">{planSummary(p.limits).map((line) => <span key={line}>{line}</span>)}</span>
            {p.approval ? <span className="muted small">Team Manager approves it before you pay.</span> : null}
          </label>
        );
      })}
    </fieldset>
  );
}

// "25", "50", … "Unlimited": amounts to pick from, in steps of what's priced.
const STEPS = [1, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40];
const STORAGE_STEPS = Array.from({ length: 40 }, (_, i) => i + 1);
function amounts(price, now, steps) {
  const set = price.cents !== null && price.cents !== undefined ? steps.map((n) => n * Number(price.per)) : [];
  if (Number(now) && set.length && !set.includes(Number(now))) set.push(Number(now));
  return set.sort((a, b) => a - b);
}
const isSet = (cents) => cents !== null && cents !== undefined;
const plus = (cents) => (Number(cents) ? `+${priceLabel(Number(cents))}` : "Included");

function CountRow({ label, unit, price, value, onChange, storage = false }) {
  const cost = (n) => (n ? Math.ceil(n / Number(price.per)) * Number(price.cents) : Number(price.unlimited));
  return (
    <label className="option-row">
      <span>{label}</span>
      <select value={String(Number(value) || 0)} onChange={(e) => onChange(Number(e.target.value))}>
        {storage ? <option value="0">0 GB</option> : null}
        {amounts(price, value, storage ? STORAGE_STEPS : STEPS).map((n) => <option key={n} value={n}>Up to {n.toLocaleString()} {unit}</option>)}
        {!storage && isSet(price.unlimited) ? <option value="0">Unlimited</option> : null}
      </select>
      <span className="option-price">{storage && !Number(value) ? priceLabel(0) : plus(cost(Number(value) || 0))}</span>
    </label>
  );
}

// Pick and choose: options at Platform's default prices, and what they come to.
export function OptionPicker({ prices, value, onChange }) {
  const set = (key) => (next) => onChange({ ...value, [key]: next });
  const total = customPrice(value, prices);
  return (
    <div className="option-picker">
      <div className="option-row fixed"><span>Teams, registration, billing and messages</span><span className="option-price">{plus(prices.base)}</span></div>
      {countPriced(prices.families) ? <CountRow label="Families" unit="families" price={prices.families} value={value.families} onChange={set("families")} />
        : <div className="option-row fixed"><span>Unlimited families</span><span className="option-price">Included</span></div>}
      {PRICED_FEATURES.filter(([key]) => isSet(prices[key])).map(([key, label]) => (
        <label key={key} className="option-row">
          <span className="checkbox"><input type="checkbox" checked={value[key] === true} onChange={(e) => set(key)(e.target.checked)} /> {label}</span>
          <span className="option-price">{plus(prices[key])}</span>
        </label>
      ))}
      {isSet(prices.storage_gb?.cents) ? <CountRow storage label="Photo album storage" unit="GB" price={prices.storage_gb} value={value.storage_gb} onChange={set("storage_gb")} /> : null}
      {[["own_domain", "Migrate domain name (one the club owns)"], ["register_domain", "Purchase domain name (we register one)"]].filter(([key]) => typeof prices[key] === "number").map(([key, label]) => {
        const on = domainWith(value.own_domain, { [key]: true }) === domainWith(value.own_domain);
        const without = key === "own_domain" ? domainWith(value.own_domain === "either" ? "register" : "") : domainWith(value.own_domain === "either" ? "connect" : "");
        return (
          <label key={key} className="option-row">
            <span className="checkbox"><input type="checkbox" checked={on} onChange={(e) => set("own_domain")(e.target.checked ? domainWith(value.own_domain, { [key]: true }) : without)} /> {label}</span>
            <span className="option-price">{plus(prices[key])}</span>
          </label>
        );
      })}
      <div className="option-total" role="status"><span>{total.problem || "A year, for one club"}</span><strong>{priceLabel(total.cents)}</strong></div>
    </div>
  );
}

// A discount code from Team Manager (Platform › Discount codes), typed at checkout.
// On the checkout page, once, off the final bill (decided 2026-12-30).
export function CheckoutCode({ purchase, onApplied }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(text) {
    setBusy(true);
    setError("");
    try {
      onApplied(await api.applyPurchaseCode(purchase.purchase_id, text));
      setCode("");
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  if (purchase.discount) {
    return (
      <p className="checkout-code small">
        Code {purchase.discount.code}: {priceLabel(purchase.discount.cents)} off.{" "}
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => send("")}>Remove</button>
      </p>
    );
  }
  return (
    <form className="checkout-code" onSubmit={(e) => { e.preventDefault(); void send(code.trim()); }}>
      <label className="field">
        <span>Discount code</span>
        <span className="checkout-code-row">
          <input value={code} maxLength={30} autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} />
          <button type="submit" className="btn" disabled={busy || !code.trim()}>{busy ? "Applying…" : "Apply"}</button>
        </span>
      </label>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
    </form>
  );
}

// Tabs of the ways to buy: [key, title, words].
export function WayTabs({ ways, value, onChange }) {
  return (
    <div className="buy-ways" role="tablist" aria-label="How to buy">
      {ways.map(([key, title, words]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}><strong>{title}</strong><span>{words}</span></button>
      ))}
    </div>
  );
}
