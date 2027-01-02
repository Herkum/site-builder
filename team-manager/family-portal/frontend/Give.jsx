// COPY of frontend/src/components/Give.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useState } from "react";
import { api, dollars, toCents } from "../../../frontend/src/common.js";
import StoreOrder from "./StoreOrder.jsx";
import { cameFromClub, storeHash } from "../../club-operations/frontend/storeLinks.js";
import { MockCheckout, OrderLines } from "../../club-operations/frontend/Billing.jsx";

// Giving and the store, from a published site's Payments block ("Give
// online") or Store block ("Buy"): #/club/<site_id>/give[/donation|support]
// and #/club/<site_id>/store[/<item_id>]. Anyone signed in with a verified
// email (never anonymous); the billing Lambda's give routes price and record
// it (a donation or support payment, or a sale, outside every family's
// balance) and email the receipt. Checkout: the mock provider until Stripe.
const AMOUNTS = [2500, 5000, 10000, 25000];
const GIFT_LABELS = { donation: "Donation", support: "Support payment" };

export default function Give({ siteId, mode, arg, paymentId }) {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const step = mode === "give" && (arg === "pay" || arg === "paid") ? arg : "";
  useEffect(() => {
    if (!step) api.getGiveInfo(siteId).then(setInfo, (e) => setError(e.message));
  }, [siteId, step]);

  let body;
  if (step === "pay") body = <MockCheckout siteId={siteId} paymentId={paymentId} give />;
  else if (step === "paid") body = <Paid siteId={siteId} paymentId={paymentId} />;
  else if (error) body = <div className="empty-state"><p>{error}</p></div>;
  else if (!info) body = <p className="muted">Loading…</p>;
  else if (!info.online) body = <div className="empty-state"><p>{info.club} doesn't take online payments yet.</p></div>;
  else if (mode === "store") body = <Store siteId={siteId} info={info} itemId={arg} />;
  else if (mode === "sponsor") body = <Sponsor siteId={siteId} info={info} levelId={arg} />;
  else body = <Gift siteId={siteId} info={info} purpose={arg} />;
  return <main className="give-page">{body}</main>;
}

function TestBanner({ info }) {
  return info?.online?.test_mode ? (
    <p className="billing-test-banner"><strong>Test mode.</strong> Practice payments only: no money moves.</p>
  ) : null;
}

function Gift({ siteId, info, purpose }) {
  const [gift, setGift] = useState(info.gifts.includes(purpose) ? purpose : info.gifts[0]);
  const [preset, setPreset] = useState(AMOUNTS[1]);
  const [other, setOther] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const amount = other.trim() ? toCents(other, "Amount") : preset;
      // A typed "$" alone (or 0) is no amount, not a $0 gift.
      if (!amount) throw new Error("Pick or enter an amount, $1 or more.");
      const { checkout_url: url } = await api.startGive(siteId, { gift, amount_cents: amount, name });
      window.location.hash = url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form className="record-section give-card" onSubmit={go}>
      <TestBanner info={info} />
      <h1>Give to {info.club}</h1>
      {info.gifts.length > 1 && (
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <div className="segmented" role="group" aria-label="Kind of gift">
          {info.gifts.map((g) => (
            <button type="button" key={g} className={gift === g ? "active" : ""} aria-pressed={gift === g} onClick={() => setGift(g)}>
              {GIFT_LABELS[g]}
            </button>
          ))}
        </div>
      )}
      <p className="muted">
        {gift === "donation"
          ? `${info.club} is a non-profit${info.ein ? ` (EIN ${info.ein})` : ""}. Your receipt says no goods or services were given for it.`
          : `A gift that supports ${info.club}'s programs.`}
      </p>
      <div className="give-amounts">
        {AMOUNTS.map((a) => (
          <button type="button" key={a} className={!other.trim() && preset === a ? "btn btn-primary" : "btn"} onClick={() => { setPreset(a); setOther(""); }}>
            {dollars(a)}
          </button>
        ))}
        <label className="field give-other">
          <span>Other amount</span>
          <input inputMode="decimal" placeholder="$" value={other} onChange={(e) => setOther(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>Your name <span className="muted small">(for the club's thank-you)</span></span>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      {error ? <p className="error-text">{error}</p> : null}
      <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? "Starting…" : "Continue to payment"}</button>
    </form>
  );
}

// Buying a sponsorship (a Sponsor packages block's Buy, decided 2026-12-26):
// priced from the level by the billing Lambda; paying makes the buyer the
// club's Sponsor (My Sponsorship), shown once the club approves.
function Sponsor({ siteId, info, levelId }) {
  const levels = info.sponsorships || [];
  const [pick, setPick] = useState(levels.some((l) => l.level_id === levelId) ? levelId : levels[0]?.level_id || "");
  const [business, setBusiness] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!levels.length) return <div className="empty-state"><p>{info.club} has no sponsorships for sale online right now.</p></div>;
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { checkout_url: url } = await api.startGive(siteId, { gift: "sponsor", level_id: pick, business });
      window.location.hash = url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <form className="record-section give-card" onSubmit={go}>
      <TestBanner info={info} />
      <h1>Sponsor {info.club}</h1>
      <div className="give-levels" role="radiogroup" aria-label="Sponsorship">
        {levels.map((l) => (
          <label key={l.level_id} className={`give-level${pick === l.level_id ? " active" : ""}`}>
            <input type="radio" name="level" checked={pick === l.level_id} onChange={() => setPick(l.level_id)} />
            <strong>{l.name}</strong> {dollars(l.price_cents)}
            {l.period || l.start_date ? <span className="muted small"> · {l.period || [l.start_date, l.end_date].filter(Boolean).join(" to ")}</span> : null}
            {l.description ? <span className="muted small"> · {l.description}</span> : null}
          </label>
        ))}
      </div>
      <label className="field">
        <span>Business or family name</span>
        <input value={business} maxLength={100} required onChange={(e) => setBusiness(e.target.value)} />
      </label>
      <p className="muted small">After paying, add your logo, link and message. They show on the website once the club approves them.</p>
      {error ? <p className="error-text">{error}</p> : null}
      <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !business.trim()}>{busy ? "Starting…" : "Continue to payment"}</button>
    </form>
  );
}

function Store({ siteId, info, itemId }) {
  if (!info.store.length) return <div className="empty-state"><p>{info.club}'s store has nothing for sale right now.</p></div>;
  return (
    <div className="record-section give-card">
      <TestBanner info={info} />
      <h1>{info.club} store</h1>
      <StoreOrder siteId={siteId} info={info} itemId={itemId} askName />
    </div>
  );
}

function Paid({ siteId, paymentId }) {
  const [payment, setPayment] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getGiveCheckout(siteId, paymentId).then(setPayment, (e) => setError(e.message));
  }, [siteId, paymentId]);
  if (error) return <div className="empty-state"><p>{error}</p></div>;
  if (!payment) return <p className="muted">Loading…</p>;
  // Landing here doesn't mean it went through: thank only for a paid one.
  if (payment.status !== "paid") {
    return (
      <div className="record-section give-card">
        <h1>Payment not completed</h1>
        <p>Nothing was charged{payment.error ? `: ${payment.error}` : "."}</p>
        {payment.status === "open" ? (
          <a className="btn btn-primary" href={`#/club/${siteId}/give/pay/${paymentId}`}>Finish paying</a>
        ) : (
          <a className="btn" href={payment.gift === "store" ? storeHash(siteId) : `#/club/${siteId}/give`}>Start again</a>
        )}
      </div>
    );
  }
  return (
    <div className="record-section give-card">
      <h1>Thank you!</h1>
      <p>
        {payment.club} received {dollars(payment.amount_cents)}
        {payment.gift === "store" ? " for your order" : payment.gift === "sponsor" ? ` for your ${payment.level_name} sponsorship` : ""}. A receipt is on its way to your email.
      </p>
      {payment.gift === "sponsor" && (
        <a className="btn btn-primary" href={`#/sites/${siteId}/sponsor/sponsorship`}>Add your logo, link and message</a>
      )}
      {payment.items?.length > 0 && <OrderLines items={payment.items} />}
      {payment.gift === "sponsor" ? null : payment.gift === "store" && cameFromClub(siteId)
        ? <a className="btn btn-primary" href={storeHash(siteId)}>Back to the store</a>
        : <p className="muted small">You can close this page.</p>}
    </div>
  );
}
