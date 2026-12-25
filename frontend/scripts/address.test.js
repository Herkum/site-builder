// Run: node --test scripts/address.test.js
import assert from "node:assert/strict";
import { test } from "node:test";
import { addressParts, joinAddress, splitAddress } from "../src/address.js";

const parts = (a) => Object.values(splitAddress(a)).join("|");

test("reads clear addresses", () => {
  assert.equal(parts("200 Arena Dr, Springfield, IL 62701"), "200 Arena Dr|Springfield|IL|62701");
  assert.equal(parts("200 Arena Dr, Springfield, Illinois 62701-1234, USA"), "200 Arena Dr|Springfield|IL|62701-1234");
  assert.equal(parts("5 Main St, Suite 4, Charleston, West Virginia, 25301"), "5 Main St, Suite 4|Charleston|WV|25301");
  assert.equal(parts("1 Civic Plaza, Thousand Oaks, ca"), "1 Civic Plaza|Thousand Oaks|CA|");
  assert.equal(parts("1 Civic Plaza, Springfield"), "1 Civic Plaza|Springfield||");
});

test("leaves the rest in the street", () => {
  assert.equal(parts("9 Oak Ct"), "9 Oak Ct|||");
  assert.equal(parts("9 Oak Ct, Suite 5"), "9 Oak Ct, Suite 5|||");
  assert.equal(parts("12 Elm St Springfield IL 62701"), "12 Elm St Springfield||IL|62701");
  assert.equal(parts("12345"), "12345|||");
  assert.equal(parts(""), "|||");
  assert.equal(parts(undefined), "|||");
});

test("puts it back together", () => {
  for (const a of ["200 Arena Dr, Springfield, IL 62701", "9 Oak Ct, Suite 5", "1 Civic Plaza, Springfield", "Austin, TX", ""]) {
    assert.equal(joinAddress(splitAddress(a)), a);
  }
  assert.equal(joinAddress({ street: " 1 A St ", city: "", state: "TX", zip: "" }), "1 A St, TX");
});

test("a location's own parts come first", () => {
  assert.equal(addressParts({ address: "x, Old, TX", street: "1 New St", city: "Waco" }).city, "Waco");
  assert.equal(addressParts({ address: "1 A St, Waco, TX 76701" }).zip, "76701");
});
