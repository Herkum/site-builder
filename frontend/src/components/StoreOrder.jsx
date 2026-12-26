import { useState } from "react";
import { api } from "../api.js";
import { workspaceHref } from "../workspaces.js";
import { MAX_QUANTITY, addLine, changeCart, sameLine } from "../cart.js";
import { dollars } from "./Billing.jsx";
import { CartBox, useCartData } from "./Cart.jsx";
import { SectionBand, some } from "./HomeLook.jsx";
import { IconButton } from "./Icons.jsx";

// Buying from the club's store (Club Info › Store): pick an item's size and
// color, add it to the order, pay online. On the public page (Give.jsx) and
// parents' Store screen (StoreSection). The billing Lambda prices it.
// Checkout is a page of its own; a parent who left the club for it goes back
// to their Store screen, anyone else to the public one.
const FROM = "store-from-club";
export function cameFromClub(siteId) {
  try {
    return sessionStorage.getItem(FROM) === siteId;
  } catch {
    return false;
  }
}
export const storeHash = (siteId) => (cameFromClub(siteId) ? workspaceHref(siteId, "parent", "store") : `#/club/${siteId}/store`);
const lineName = (line) => [line.name, [line.size, line.color].filter(Boolean).join(", ")].filter(Boolean).join(" · ");

function Choice({ label, options, value, onChange }) {
  if (!options?.length) return null;
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {options.length > 1 && <option value="">Pick…</option>}
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}

function StoreItem({ item, chosen, onAdd }) {
  const only = (options) => (options?.length === 1 ? options[0] : "");
  const [size, setSize] = useState(only(item.sizes));
  const [color, setColor] = useState(only(item.colors));
  const [error, setError] = useState("");
  function add() {
    const missing = [item.sizes?.length && !size && "size", item.colors?.length && !color && "color"].filter(Boolean);
    setError(missing.length ? `Pick a ${missing.join(" and a ")}.` : "");
    if (!missing.length) onAdd({ item_id: item.item_id, name: item.name, price_cents: item.price_cents, size, color });
  }
  return (
    <li className={chosen ? "chosen" : ""}>
      {item.image && <img src={item.image} alt="" />}
      <div className="store-item-name">
        <strong>{item.name}</strong>
        <span>{dollars(item.price_cents)}</span>
      </div>
      {item.description && <p className="muted small">{item.description}</p>}
      <div className="store-choices">
        <Choice label="Size" options={item.sizes} value={size} onChange={setSize} />
        <Choice label="Color" options={item.colors} value={color} onChange={setColor} />
      </div>
      {error && <p className="error-text" role="alert">{error}</p>}
      <button type="button" className="btn" aria-label={`Add ${item.name}`} onClick={add}>Add</button>
    </li>
  );
}

export default function StoreOrder({ siteId, info, itemId, askName = false, inClub = false }) {
  const plain = (i) => !i.sizes?.length && !i.colors?.length;
  // "Buy" on the website: that item is in the order already, unless it has a size or color to pick.
  const [lines, setLines] = useState(() => info.store.filter((i) => i.item_id === itemId && plain(i)).map((i) => ({ ...i, size: "", color: "", quantity: 1 })));
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = lines.reduce((sum, line) => sum + line.price_cents * line.quantity, 0);

  function add(line) {
    setError("");
    setLines((now) => addLine(now, line));
  }

  async function pay(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const items = lines.map(({ item_id, quantity, size, color }) => ({ item_id, quantity, size, color }));
      const { checkout_url: url } = await api.startGive(siteId, { gift: "store", items, note, name });
      try {
        if (inClub) sessionStorage.setItem(FROM, siteId);
        else sessionStorage.removeItem(FROM);
      } catch {
        // Private browsing: they come back to the public store instead.
      }
      window.location.hash = url;
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="store-order">
      <ul className="store-items">
        {info.store.map((item) => <StoreItem key={item.item_id} item={item} chosen={item.item_id === itemId} onAdd={add} />)}
      </ul>
      <form className="home-needs store-cart" onSubmit={pay}>
        <h2>Your order</h2>
        {lines.length === 0 && <p className="muted">Nothing yet.</p>}
        {lines.map((line) => (
          <div className="store-line" key={`${line.item_id}|${line.size}|${line.color}`}>
            <span>{lineName(line)}</span>
            <select aria-label={`How many: ${lineName(line)}`} value={line.quantity}
              onChange={(e) => setLines((now) => now.map((x) => (sameLine(x, line) ? { ...x, quantity: Number(e.target.value) } : x)))}>
              {Array.from({ length: MAX_QUANTITY }, (_, n) => <option key={n + 1}>{n + 1}</option>)}
            </select>
            <strong>{dollars(line.price_cents * line.quantity)}</strong>
            <IconButton icon="trash" label="Remove" className="danger" onClick={() => setLines((now) => now.filter((x) => !sameLine(x, line)))} />
          </div>
        ))}
        {lines.length > 0 && (
          <>
            <label className="field">
              <span>Note for the club</span>
              <input value={note} maxLength={300} placeholder="e.g. a player's name and number" onChange={(e) => setNote(e.target.value)} />
            </label>
            {askName && (
              <label className="field">
                <span>Your name</span>
                <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </label>
            )}
          </>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy || !lines.length}>{busy ? "Starting…" : lines.length ? `Pay ${dollars(total)}` : "Pay"}</button>
      </form>
    </div>
  );
}

// Parents' Store screen, in Home's look: what they pick goes in their cart,
// with any registrations. (An older backend takes a store order by itself.)
export function StoreSection({ site }) {
  const siteId = site.site_id;
  const { data, error, gone } = useCartData(siteId);
  const info = data?.info;
  return (
    <div className="home-look">
      <SectionBand site={site} title="Store" note={info ? `${some(info.store.length, "item")} for sale.` : ""}
        tip="Your receipt is emailed to you. Orders aren't part of your family's balance in Billing." />
      {info?.online?.test_mode && <p className="billing-test-banner"><strong>Test mode.</strong> Practice payments only: no money moves.</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {!info && !error && <p className="muted">Loading…</p>}
      {info && (!info.online ? <p className="muted">{info.club} doesn&apos;t take online payments yet.</p>
        : !info.store.length ? <p className="muted">Nothing for sale right now.</p>
        : !info.cart ? <StoreOrder siteId={siteId} info={info} inClub />
        : (
          <div className="store-order">
            <ul className="store-items">
              {info.store.map((item) => (
                <StoreItem key={item.item_id} item={item} onAdd={(line) => changeCart(siteId, (c) => ({ ...c, items: addLine(c.items, line) }))} />
              ))}
            </ul>
            <CartBox siteId={siteId} data={data} gone={gone} brief />
          </div>
        ))}
    </div>
  );
}
