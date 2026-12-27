import { api } from "./api.js";
import { readCart, sameContents, saveCartsWith, takeServerCart, writeCart } from "./cart.js";

// Keeps this browser's cart and the person's cart on the server the same
// (billing Lambda, `.../family/billing/cart`), so it's there on their other
// devices and staff can see it. Each parent of a family has their own. Offline, or with a
// backend that doesn't keep carts, the browser's copy carries on by itself
// and is sent the next time the club is opened.
const saving = new Map(); // site id -> the save under way

async function send(siteId) {
  for (let tries = 0; tries < 5; tries += 1) {
    const cart = readCart(siteId);
    if (!cart.unsaved) return;
    try {
      const { cart: saved } = await api.saveCart(siteId, {
        registrations: cart.registrations,
        items: cart.items.map(({ item_id, quantity, size = "", color = "" }) => ({ item_id, quantity, size, color })),
        version: cart.version,
      });
      const now = readCart(siteId); // changed again meanwhile: once more
      writeCart(siteId, { ...now, version: saved.version, unsaved: !sameContents(now, cart) });
    } catch (e) {
      if (e.status !== 409 || !e.data?.cart) return;
      writeCart(siteId, takeServerCart(readCart(siteId), e.data.cart));
    }
  }
}

export function pushCart(siteId) {
  if (!saving.has(siteId)) {
    saving.set(siteId, send(siteId).finally(() => {
      saving.delete(siteId);
    }));
  }
  return saving.get(siteId);
}
saveCartsWith(pushCart);

export async function pullCart(siteId) {
  await saving.get(siteId);
  try {
    const { cart } = await api.getCart(siteId);
    writeCart(siteId, takeServerCart(readCart(siteId), cart));
  } catch {
    return; // this browser's copy will do
  }
  await pushCart(siteId);
}
