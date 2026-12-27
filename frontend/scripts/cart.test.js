import test from "node:test";
import assert from "node:assert/strict";
import { addLine, addRegistration, cartCount, changeCart, finishCart, parseCart, readCart, refreshCart, takeServerCart } from "../src/cart.js";

// node --test scripts/cart.test.js

const jersey = { item_id: "j", name: "Jersey", price_cents: 4000, size: "YM", color: "" };

test("the same item, size and color shares a line; another size is its own", () => {
  let lines = addLine(addLine([], jersey), jersey);
  lines = addLine(lines, { ...jersey, size: "AL" });
  assert.deepEqual(lines.map((l) => [l.size, l.quantity]), [["YM", 2], ["AL", 1]]);
  assert.equal(addLine([{ ...jersey, quantity: 20 }], jersey)[0].quantity, 20);
});

test("a cart that can't be read is an empty one", () => {
  for (const text of ["", "x", "null", "[]", '{"items":5,"registrations":[1]}']) assert.equal(cartCount(parseCart(text)), 0, text);
});

test("what's been paid, withdrawn or taken off sale leaves the cart; prices follow the store", () => {
  const cart = { registrations: ["a", "b"], items: [{ ...jersey, quantity: 2 }, { ...jersey, size: "AL", quantity: 1 }, { item_id: "x", name: "Hat", quantity: 1 }], paying: "" };
  const now = refreshCart(cart, ["b"], [{ item_id: "j", name: "Jersey", price_cents: 4500, sizes: ["YM"], colors: [] }]);
  assert.deepEqual(now.cart.registrations, ["b"]);
  assert.deepEqual(now.cart.items.map((i) => [i.size, i.quantity, i.price_cents]), [["YM", 2, 4500]]);
  assert.deepEqual(now.gone, ["Jersey", "Hat"]);
});

test("only the cart that was paid is emptied", () => {
  changeCart("s", (c) => ({ ...addRegistration(addRegistration(c, "a"), "a"), paying: "p1" }));
  finishCart("s", "old");
  assert.equal(cartCount(readCart("s")), 1);
  finishCart("s", "p1");
  assert.equal(cartCount(readCart("s")), 0);
});

test("the server's cart replaces a saved copy; unsaved changes are put together with it", () => {
  const server = { registrations: ["a"], items: [{ ...jersey, quantity: 3 }], version: "v2" };
  const mine = { registrations: ["b"], items: [{ ...jersey, quantity: 1 }, { ...jersey, size: "AL", quantity: 1 }], paying: "p", version: "v1", unsaved: false };
  const taken = takeServerCart(mine, server);
  assert.deepEqual([taken.registrations, cartCount(taken), taken.version, taken.unsaved, taken.paying], [["a"], 4, "v2", false, "p"]);
  const both = takeServerCart({ ...mine, unsaved: true }, server);
  assert.deepEqual([both.registrations, both.items.map((i) => i.quantity), both.version, both.unsaved], [["b", "a"], [3, 1], "v2", true]);
  // Same version: only this copy has news. One from before the server kept carts is sent.
  assert.equal(takeServerCart({ ...mine, unsaved: true, version: "v2" }, server).registrations[0], "b");
  assert.equal(takeServerCart({ ...mine, version: "" }, { registrations: [], items: [], version: "" }).unsaved, true);
});

test("only a real change needs saving", () => {
  changeCart("t", (c) => ({ ...c, paying: "x" }));
  assert.equal(readCart("t").unsaved, false);
  changeCart("t", (c) => addRegistration(c, "a"));
  assert.equal(readCart("t").unsaved, true);
});
