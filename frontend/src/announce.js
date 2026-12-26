// Announcements (messages Lambda, outbox.py): the sender picks who and when,
// each person picks how. Tests: scripts/announce.test.js.

export const MAX_TEXT = 480;
export const TEAM_GROUPS = ["parents", "coaches", "players"]; // everyone on a team

export const EMAIL_ONLY_NOTE = "Until the latest backend is deployed, scheduled ones go by email only.";

const flat = (text) => String(text || "").split(/\s+/).join(" ").trim();

// A message as a text: whole if it fits, else its start (outbox.short_text).
export function shortText(body, max = MAX_TEXT) {
  const text = flat(body);
  if (text.length <= max) return text;
  const more = "... More in Messages.";
  const cut = text.slice(0, max - more.length);
  return (cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut) + more;
}

// How a send names its ways out. A backend that knows each person's choices
// (`by_preference`) needs none. An older one has the sender pick: both, which
// comes to the same, since it skips opted-out emails and phones that didn't
// agree to texts; long messages need a short version there. `row`: one being
// edited keeps the ways it was scheduled with. `later`: that older backend
// can't list a scheduled text, so scheduled ones go by email only there.
export function wayOut(byPreference, body, text, row = null, later = false) {
  if (byPreference) return { text };
  const short = text || (flat(body).length > MAX_TEXT ? shortText(body) : "");
  return row ? { text: short } : { text: short, channels: later ? ["email"] : ["email", "sms"] };
}

// The boxes that aren't the consent itself, and what a change saves.
// Texts need the consent wording agreed to first: null = ask. Turning the
// last kind of text off takes the agreement back.
export function choices(person) {
  const texts = person.sms_opt_in === true && !person.sms_stopped;
  return {
    email_updates: !person.email_opt_out,
    email_chat: person.email_chat === true,
    sms_updates: texts && person.sms_updates !== false,
    sms_chat: texts && person.sms_chat === true,
  };
}

export function choiceChange(person, key, on) {
  if (key === "email_updates") return { email_opt_out: !on };
  if (key === "email_chat") return { email_chat: on };
  if (!person.sms_opt_in) return on ? null : {};
  const next = { ...choices(person), [key]: on };
  return next.sms_updates || next.sms_chat || ["sms", "both"].includes(person.remind_by) ? { [key]: on } : { sms_opt_in: false };
}

// Reminders: when, for each kind, and how. The ways someone can get them:
// a text needs their phone, and that they agreed to texts or can now.
export const REMIND_KINDS = [["remind_game", "Games"], ["remind_practice", "Practices"], ["remind_event", "Events"]];
export const REMIND_WHEN = [["", "Off"], ["day", "Day before"], ["hours", "2 hours before"], ["both", "Both times"]];

export function remindWays(person) {
  const text = ["sms", "both"].includes(person.remind_by) // theirs already, even if the phone replied STOP since
    || (!!person.phone && !person.sms_stopped && (person.sms_opt_in || person.may_agree));
  return [
    ...(person.email ? [["email", "Email"]] : []),
    ...(text ? [["sms", "Text"]] : []),
    ...(person.email && text ? [["both", "Email and text"]] : []),
  ];
}
