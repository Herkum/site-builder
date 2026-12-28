import { useSyncExternalStore } from "react";
import { currentEmail } from "./auth.js";
import { MAX_QUANTITY } from "./constants.js";

// A parent's cart in one club: registrations waiting to be paid (their ids;
// they're sent to the club when submitted, so the place is asked for either
// way) and store items. This browser's copy, per club and person; the
// one they share with their other devices is on the server (cartSync.js), where staff see it in Billing.
// `version` is the server's copy this one comes from, `unsaved` whether
// it has changes the server doesn't. The billing Lambda prices everything
// again (_cart_checkout). Tests: scripts/cart.test.js.
const EMPTY = { registrations: [], items: [], paying: "", version: "", unsaved: false };

const memory = new Map(); // where storage isn't allowed
const listeners = new Set();
function keyOf(siteId) {
  let who = "";
  try {
    who = (currentEmail() || "").toLowerCase();
  } catch {
    // No storage, so no sign-in to read (tests).
  }
  return `cart:${siteId}:${who}`;
}
const list = (value) => (Array.isArray(value) ? value : []);

function stored(key) {
  try {
    return globalThis.localStorage.getItem(key) || "";
  } catch {
    return memory.get(key) || "";
  }
}

export function parseCart(text) {
  try {
    const cart = JSON.parse(text) || {};
    return {
      registrations: list(cart.registrations).filter((id) => typeof id === "string"),
      items: list(cart.items).filter((i) => i?.item_id && i.quantity > 0),
      paying: String(cart.paying || ""),
      version: String(cart.version || ""),
      unsaved: cart.unsaved === true,
    };
  } catch {
    return EMPTY;
  }
}

export const readCart = (siteId) => parseCart(stored(keyOf(siteId)));
export const cartCount = (cart) => cart.registrations.length + cart.items.reduce((n, i) => n + i.quantity, 0);

const lineKey = (line) => [line.item_id, line.size || "", line.color || ""].join("|");
const contents = (cart) => JSON.stringify([cart.registrations, cart.items.map((i) => [lineKey(i), i.quantity])]);
export const sameContents = (a, b) => contents(a) === contents(b);

let save = () => {}; // cartSync.js: sends a change to the server
export const saveCartsWith = (fn) => {
  save = fn;
};

// A change someone made: it's kept here, then sent to the server.
export function changeCart(siteId, change) {
  const before = readCart(siteId);
  const after = change(before);
  const changed = !sameContents(before, after);
  writeCart(siteId, { ...after, unsaved: before.unsaved || changed });
  if (changed) save(siteId);
}

// Both copies in one: everything in either, the larger number of an item.
export function mergeCarts(a, b) {
  const items = [...a.items];
  for (const line of b.items) {
    const at = items.findIndex((x) => sameLine(x, line));
    if (at < 0) items.push(line);
    else if (line.quantity > items[at].quantity) items[at] = { ...items[at], quantity: line.quantity };
  }
  return { ...a, registrations: [...new Set([...a.registrations, ...b.registrations])], items };
}

// This copy after hearing the server's. A cart from before carts were on the
// server has no version: it counts as unsaved.
export function takeServerCart(cart, server) {
  const unsaved = cart.unsaved || (!cart.version && cartCount(cart) > 0);
  if (server.version === cart.version) return { ...cart, unsaved };
  const theirs = { ...cart, registrations: server.registrations, items: server.items, version: server.version, unsaved: false };
  if (!unsaved) return theirs;
  const both = { ...mergeCarts(cart, theirs), version: server.version };
  return { ...both, unsaved: !sameContents(both, theirs) };
}

export function writeCart(siteId, cart) {
  const key = keyOf(siteId);
  const text = JSON.stringify(cart);
  try {
    globalThis.localStorage.setItem(key, text);
  } catch {
    memory.set(key, text);
  }
  listeners.forEach((tell) => { tell(); });
}

export function useCart(siteId) {
  const text = useSyncExternalStore(
    (tell) => {
      listeners.add(tell);
      window.addEventListener("storage", tell); // another tab
      return () => {
        listeners.delete(tell);
        window.removeEventListener("storage", tell);
      };
    },
    () => stored(keyOf(siteId)),
  );
  return parseCart(text);
}

export const sameLine = (a, b) => a.item_id === b.item_id && (a.size || "") === (b.size || "") && (a.color || "") === (b.color || "");

// One more of an item, size and color: on its own line, or added to it.
export const addLine = (lines, line) =>
  lines.some((x) => sameLine(x, line))
    ? lines.map((x) => (sameLine(x, line) ? { ...x, quantity: Math.min(MAX_QUANTITY, x.quantity + 1) } : x))
    : [...lines, { ...line, quantity: 1 }];

export const addRegistration = (cart, id) => (cart.registrations.includes(id) ? cart : { ...cart, registrations: [...cart.registrations, id] });

// The cart against what the club says now: registrations still to be paid,
// items still for sale in that size and color, at today's price. `gone`
// names the items that aren't.
export function refreshCart(cart, payable, store) {
  const has = (options, value) => (options?.length ? options.includes(value) : !value);
  const items = [];
  const gone = [];
  for (const line of cart.items) {
    const item = store.find((i) => i.item_id === line.item_id);
    if (item && has(item.sizes, line.size) && has(item.colors, line.color)) items.push({ ...line, name: item.name, price_cents: item.price_cents });
    else gone.push(line.name);
  }
  return { cart: { ...cart, registrations: cart.registrations.filter((id) => payable.includes(id)), items }, gone };
}

// Back from paying: empties the cart that was paid, and only that one.
export function finishCart(siteId, paymentId) {
  if (readCart(siteId).paying === paymentId) writeCart(siteId, EMPTY); // the server took out what was paid
}
