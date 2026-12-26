import { useEffect, useState } from "react";
import { api } from "../api.js";
import { MAX_QUANTITY, addRegistration, cartCount, changeCart, refreshCart, sameLine, useCart } from "../cart.js";
import { pullCart } from "../cartSync.js";
import { money, personName, toCents } from "../registration.js";
import { workspaceHref } from "../workspaces.js";
import { dollars } from "./Billing.jsx";
import { SectionBand, some } from "./HomeLook.jsx";
import { IconButton } from "./Icons.jsx";

// A parent's cart: registrations to pay for and store items, in one
// payment. On its own screen (CartSection) and beside the store.

export const cartHref = (siteId) => workspaceHref(siteId, "parent", "cart");
const lineName = (line) => [line.name, [line.size, line.color].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

// "Add a donation?", when a non-profit club's program asks: the suggested
// amounts, or another. Tells `onChange` the cents, or null while what's
// typed isn't an amount.
export function DonationPick({ donation, onChange }) {
  const [pick, setPick] = useState(""); // "", a suggested amount in cents, or "other"
  const [other, setOther] = useState("");
  const [error, setError] = useState("");
  function set(choice, typed) {
    setPick(choice);
    setOther(typed);
    try {
      onChange(choice === "other" ? (typed.trim() ? toCents(typed, "Donation") : 0) : Number(choice) || 0);
      setError("");
    } catch (e) {
      setError(e.message);
      onChange(null);
    }
  }
  return (
    <fieldset className="reg-donation">
      <legend>Add a donation?</legend>
      {donation.message && <p>{donation.message}</p>}
      <div className="chips">
        {[["", "No donation"], ...donation.amounts.map((a) => [String(a), money(a)]), ["other", "Other amount"]].map(([v, l]) => (
          <button key={v} type="button" className={pick === v ? "chip on" : "chip"} aria-pressed={pick === v} onClick={() => set(v, other)}>
            {l}
          </button>
        ))}
      </div>
      {pick === "other" && (
        <label className="field">
          Donation ($)
          <input inputMode="decimal" value={other} onChange={(e) => set("other", e.target.value)} />
        </label>
      )}
      {error && <p className="error-text">{error}</p>}
      <p className="muted small">The club is a non-profit. A donation is optional and doesn&apos;t affect the registration.</p>
    </fieldset>
  );
}

// What the cart is checked against: the family's registrations and the store.
export function useCartData(siteId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [gone, setGone] = useState([]);
  useEffect(() => {
    Promise.all([api.getMyRegistrations(siteId), api.getGiveInfo(siteId), pullCart(siteId)]).then(([family, info]) => {
      const payable = family.registrations.filter((r) => r.pay_now && r.fee_cents > 0);
      changeCart(siteId, (cart) => {
        const now = refreshCart(cart, payable.map((r) => r.registration_id), info.store);
        setGone(now.gone);
        return now.cart;
      });
      setData({ info, payable, programs: Object.fromEntries(family.programs.map((p) => [p.program_id, p])) });
    }, (e) => setError(e.message));
  }, [siteId]);
  return { data, error, gone };
}

// `brief`: beside the store, only what's in it and the way to the cart.
export function CartBox({ siteId, data, gone, title = "Your cart", brief = false }) {
  const cart = useCart(siteId);
  const [gift, setGift] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { payable, programs } = data;
  const inCart = payable.filter((r) => cart.registrations.includes(r.registration_id));
  const notYet = payable.filter((r) => !cart.registrations.includes(r.registration_id));
  const asks = inCart.find((r) => programs[r.program_id]?.donation);
  const donation = asks ? gift : 0;
  const total = inCart.reduce((sum, r) => sum + r.fee_cents, 0) + cart.items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0) + (donation || 0);
  const update = (change) => {
    setError("");
    changeCart(siteId, change);
  };
  const what = (r) => {
    const program = programs[r.program_id];
    return [program?.name, program?.divisions.find((d) => d.division_id === r.division_id)?.name].filter(Boolean).join(", ");
  };

  async function pay(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const checkout = await api.startCart(siteId, {
        registrations: inCart.map((r) => ({ registration_id: r.registration_id, donation_cents: r === asks ? donation : 0 })),
        items: cart.items.map(({ item_id, quantity, size, color }) => ({ item_id, quantity, size, color })),
        note: cart.items.length ? note : "",
      });
      changeCart(siteId, (c) => ({ ...c, paying: checkout.payment_id }));
      window.location.hash = checkout.checkout_url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  const registration = (r, action) => (
    <div className="store-line" key={r.registration_id}>
      <span>
        {personName(r)}
        <small>{what(r)}{r.status === "waitlisted" ? " · Waitlist" : ""}</small>
      </span>
      <strong>{dollars(r.fee_cents)}</strong>
      {action}
    </div>
  );

  return (
    <form className="home-needs store-cart" onSubmit={pay}>
      <h2>{title}</h2>
      {gone.length > 0 && <p className="error-text" role="status">No longer for sale, so taken out: {gone.join(", ")}.</p>}
      {cartCount(cart) === 0 && <p className="muted">Nothing yet.</p>}
      {inCart.map((r) => registration(r,
        <IconButton icon="trash" label="Take out (pay later)" className="danger"
          onClick={() => update((c) => ({ ...c, registrations: c.registrations.filter((id) => id !== r.registration_id) }))} />))}
      {cart.items.map((line) => (
        <div className="store-line" key={`${line.item_id}|${line.size}|${line.color}`}>
          <span>{lineName(line)}</span>
          <select aria-label={`How many: ${lineName(line)}`} value={line.quantity}
            onChange={(e) => update((c) => ({ ...c, items: c.items.map((x) => (sameLine(x, line) ? { ...x, quantity: Number(e.target.value) } : x)) }))}>
            {Array.from({ length: MAX_QUANTITY }, (_, n) => <option key={n + 1}>{n + 1}</option>)}
          </select>
          <strong>{dollars(line.price_cents * line.quantity)}</strong>
          <IconButton icon="trash" label="Take out" className="danger" onClick={() => update((c) => ({ ...c, items: c.items.filter((x) => !sameLine(x, line)) }))} />
        </div>
      ))}
      {asks && !brief && <DonationPick key={asks.program_id} donation={programs[asks.program_id].donation} onChange={setGift} />}
      {cart.items.length > 0 && !brief && (
        <label className="field">
          <span>Note for the club</span>
          <input value={note} maxLength={300} placeholder="e.g. a player's name and number" onChange={(e) => setNote(e.target.value)} />
        </label>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {brief && total > 0 && <a className="btn btn-primary" href={cartHref(siteId)}>Go to cart · {dollars(total)}</a>}
      {!brief && <button className="btn btn-primary" disabled={busy || donation === null || total < 100}>{busy ? "Starting…" : total ? `Pay ${dollars(total)}` : "Pay"}</button>}
      {notYet.length > 0 && !brief && (
        <section className="cart-later">
          <h3>Registrations not in your cart</h3>
          {notYet.map((r) => registration(r,
            <button type="button" className="btn btn-sm" aria-label={`Add ${personName(r)}, ${what(r)}`} onClick={() => update((c) => addRegistration(c, r.registration_id))}>Add</button>))}
        </section>
      )}
    </form>
  );
}

export function CartSection({ site }) {
  const siteId = site.site_id;
  const { data, error, gone } = useCartData(siteId);
  const count = cartCount(useCart(siteId));
  return (
    <div className="home-look">
      <SectionBand site={site} title="Cart" note={count ? `${some(count, "thing")} to pay for.` : "Your cart is empty."}
        tip="Pay for registrations and store items together. A registration you take out isn't withdrawn: pay it later, or the club bills it when it accepts. The club can see what's in your cart." />
      {data?.info.online?.test_mode && <p className="billing-test-banner"><strong>Test mode.</strong> Practice payments only: no money moves.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && <div className="cart-page"><CartBox siteId={siteId} data={data} gone={gone} title="To pay" /></div>}
    </div>
  );
}
