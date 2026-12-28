import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TEXT } from "../src/constants.js";
import { choiceChange, choices, remindWays, shortText, wayOut } from "../src/announce.js";

// node --test scripts/announce.test.js

test("a long message goes as its start; a short one whole", () => {
  assert.equal(shortText(" Fields\n closed "), "Fields closed");
  const cut = shortText("word ".repeat(300));
  assert.ok(cut.length <= MAX_TEXT && cut.endsWith("word... More in Messages."), cut);
  assert.ok(shortText("x".repeat(900)).length <= MAX_TEXT);
});

test("only a backend without personal choices is told how to send", () => {
  assert.deepEqual(wayOut(true, "Hi", ""), { text: "" });
  assert.deepEqual(wayOut(false, "Hi", ""), { text: "", channels: ["email", "sms"] });
  assert.ok(wayOut(false, "word ".repeat(300), "").text.length <= MAX_TEXT);
  assert.deepEqual(wayOut(false, "Hi", "", null, true).channels, ["email"]);
  assert.equal("channels" in wayOut(false, "Hi", "", { outbox_id: "1" }), false);
});

test("starting settings, and choices made before there were two kinds", () => {
  assert.deepEqual(choices({}), { email_updates: true, email_chat: false, sms_updates: false, sms_chat: false });
  assert.equal(choices({ sms_opt_in: true }).sms_updates, true);
  assert.equal(choices({ sms_opt_in: true, sms_stopped: true, sms_updates: true }).sms_updates, false);
});

test("texts ask for agreement first, and turning the last one off takes it back", () => {
  assert.equal(choiceChange({}, "sms_chat", true), null);
  const both = { sms_opt_in: true, sms_updates: true, sms_chat: true };
  assert.deepEqual(choiceChange(both, "sms_chat", false), { sms_chat: false });
  assert.deepEqual(choiceChange({ ...both, sms_chat: false }, "sms_updates", false), { sms_opt_in: false });
  assert.deepEqual(choiceChange({ ...both, sms_chat: false, remind_by: "both" }, "sms_updates", false), { sms_updates: false });
  assert.deepEqual(choiceChange({}, "email_updates", false), { email_opt_out: true });
});

test("reminders offer only the ways a person can get them", () => {
  const ways = (p) => remindWays(p).map(([key]) => key);
  assert.deepEqual(ways({ email: "a@b.c" }), ["email"]);
  assert.deepEqual(ways({ email: "a@b.c", phone: "+1", may_agree: true }), ["email", "sms", "both"]);
  assert.deepEqual(ways({ email: "a@b.c", phone: "+1", sms_opt_in: true, sms_stopped: true }), ["email"]);
  assert.deepEqual(ways({ phone: "+1" }), []);
});
