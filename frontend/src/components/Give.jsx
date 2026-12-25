import { useEffect, useState } from "react";
import { api } from "../api.js";
import { toCents } from "../registration.js";
import { MockCheckout, dollars } from "./Billing.jsx";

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
      {error && <p className="error-text">{error}</p>}
      <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? "Starting…" : "Continue to payment"}</button>
    </form>
  );
}

function Store({ siteId, info, itemId }) {
  const [quantities, setQuantities] = useState(() => (info.store.some((i) => i.item_id === itemId) ? { [itemId]: 1 } : {}));
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lines = info.store.filter((i) => quantities[i.item_id] > 0);
  const total = lines.reduce((sum, i) => sum + i.price_cents * quantities[i.item_id], 0);
  async function go(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const items = lines.map((i) => ({ item_id: i.item_id, quantity: quantities[i.item_id] }));
      const { checkout_url: url } = await api.startGive(siteId, { gift: "store", items, note, name });
      window.location.hash = url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  if (!info.store.length) return <div className="empty-state"><p>{info.club}'s store has nothing for sale right now.</p></div>;
  return (
    <form className="record-section give-card" onSubmit={go}>
      <TestBanner info={info} />
      <h1>{info.club} store</h1>
      <ul className="give-store">
        {info.store.map((i) => (
          <li key={i.item_id}>
            {i.image && <img src={i.image} alt="" />}
            <div>
              <strong>{i.name}</strong> <span className="muted">{dollars(i.price_cents)}</span>
              {i.description && <div className="muted small">{i.description}</div>}
            </div>
            <label className="give-qty">
              <span className="small">Qty</span>
              <input type="number" min={0} max={20} value={quantities[i.item_id] || 0}
                onChange={(e) => setQuantities((q) => ({ ...q, [i.item_id]: Math.max(0, Math.min(20, Number(e.target.value) || 0)) }))} />
            </label>
          </li>
        ))}
      </ul>
      <label className="field">
        <span>Note for the club <span className="muted small">(sizes, a player's name…)</span></span>
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="field">
        <span>Your name</span>
        <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </label>
      {error && <p className="error-text">{error}</p>}
      <button className="btn btn-primary btn-lg" disabled={busy || !lines.length}>
        {busy ? "Starting…" : lines.length ? `Pay ${dollars(total)}` : "Choose an item"}
      </button>
    </form>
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
          <a className="btn" href={`#/club/${siteId}/${payment.gift === "store" ? "store" : "give"}`}>Start again</a>
        )}
      </div>
    );
  }
  return (
    <div className="record-section give-card">
      <h1>Thank you!</h1>
      <p>
        {payment.club} received {dollars(payment.amount_cents)}
        {payment.gift === "store" ? " for your order" : ""}. A receipt is on its way to your email.
      </p>
      <p className="muted small">You can close this page.</p>
    </div>
  );
}
