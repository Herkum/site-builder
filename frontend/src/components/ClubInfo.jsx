import { useState } from "react";
import { CLUB_TIME_ZONES, clubTimeZone } from "../clubTimeZones.js";
import { api } from "../api.js";
import { CLUB_INFO_KEYS, clubTags } from "../render/render.js";
import { FieldList } from "./Fields.jsx";

// Club Info: identity (name, description, icon) and contacts, used on the
// site via {{club.*}} tags. Live data: saving refreshes the site. The sites
// Lambda checks social links.

export const INFO_FIELDS = [
  { name: "email", label: "Contact email", type: "text", placeholder: "e.g. info@yourclub.org", half: true },
  { name: "phone", label: "Contact phone", type: "text", half: true },
  {
    name: "street_address",
    label: "Street address",
    type: "textarea",
    rows: 2,
    hint: "Where the club is: its gym, field, or office. On the website it links to Google Maps.",
    half: true,
  },
  {
    name: "mailing_address",
    label: "Mailing address",
    type: "textarea",
    rows: 2,
    hint: "Where post goes, if it's different (a PO box, say). Shown as plain text.",
    half: true,
  },
  { name: "website", label: "Main website", type: "url", placeholder: "https://… (if the club has its own)" },
  { name: "instagram", label: "Instagram", type: "url", placeholder: "https://instagram.com/yourclub", half: true },
  { name: "x", label: "X (Twitter)", type: "url", placeholder: "https://x.com/yourclub", half: true },
  { name: "facebook", label: "Facebook", type: "url", placeholder: "https://facebook.com/yourclub", half: true },
  { name: "tiktok", label: "TikTok", type: "url", placeholder: "https://tiktok.com/@yourclub", half: true },
  { name: "youtube", label: "YouTube", type: "url", placeholder: "https://youtube.com/@yourclub", half: true },
  { name: "threads", label: "Threads", type: "url", placeholder: "https://threads.net/@yourclub", half: true },
];
// The club's own policy texts. Each is published as a page of the website
// (legal/privacy/, legal/terms/) linked from every page's footer.
const LEGAL_HINT =
  "Published as its own page, linked from the footer of every page. Leave empty for none. Markdown: # headings, **bold**, - lists, [link](https://…).";
export const LEGAL_FIELDS = [
  { name: "privacy", label: "Privacy policy", type: "textarea", rows: 10, hint: LEGAL_HINT },
  { name: "terms", label: "Terms", type: "textarea", rows: 10, hint: LEGAL_HINT },
];
// Ways to pay the club. No money goes through us. Venmo, Cash App, PayPal
// store only the name; a check shows the mailing address. The sites Lambda
// checks each.
const ACCOUNT_LABELS = {
  venmo: "Venmo username",
  cashapp: "$Cashtag",
  paypal: "PayPal.Me name",
  zelle: "Email or phone registered with Zelle",
  check: "Make checks payable to",
};
const ACCOUNT_PLACEHOLDERS = {
  venmo: "@RowdyBulldogs",
  cashapp: "$RowdyBulldogs",
  paypal: "RowdyBulldogs (from paypal.me/RowdyBulldogs)",
  zelle: "treasurer@yourclub.org",
  check: "Rowdy Bulldogs Basketball Inc.",
};
const ACCOUNT_HINTS = {
  venmo: "Just the username: the website links to Venmo's payment page for it.",
  cashapp: "Just the $Cashtag: the website links to Cash App's payment page for it.",
  paypal: "Just the name: the website links to paypal.me/<name>.",
  zelle: "Zelle has no payment link (payments start in each bank's app), so the website shows this to send to.",
};

// Where each app keeps the club's QR code; the website shows the uploaded
// image on the method's card, for visitors to scan with their phone.
const QR_HINTS = {
  venmo: "Venmo's QR code: in the Venmo app, open your profile and tap the QR code icon, then save or screenshot it.",
  zelle: "Zelle's QR code: in your bank's app (Zelle section), find your QR code and save or screenshot it.",
  cashapp: "Cash App's QR code: in Cash App, tap your profile picture, then the QR code, and save it.",
  paypal: "PayPal's QR code: in the PayPal app, find \"Get paid\" / your QR code, and save it.",
};

// The fields of one payment method. A check shows the mailing address
// it'll go to, from Club Info above.
export function paymentFields(mailingAddress) {
  return [
    {
      name: "payments",
      label: "Payment methods",
      type: "list",
      itemLabel: "Payment method",
      fields: [
        {
          name: "kind",
          label: "Type",
          type: "select",
          options: [
            ["venmo", "Venmo"],
            ["paypal", "PayPal"],
            ["zelle", "Zelle"],
            ["cashapp", "Cash App"],
            ["check", "Check by mail"],
            ["link", "Payment link (card payments, donation sites)"],
          ],
          half: true,
        },
        { name: "label", label: "Name", type: "text", placeholder: "e.g. Donate by card", half: true, showIf: (v) => v.kind === "link" },
        {
          name: "account",
          label: (v) => ACCOUNT_LABELS[v.kind] || "Registered to",
          type: "text",
          placeholder: (v) => ACCOUNT_PLACEHOLDERS[v.kind] || "",
          hint: (v) => ACCOUNT_HINTS[v.kind],
          half: true,
          showIf: (v) => v.kind !== "link",
        },
        {
          name: "url",
          label: "Payment link",
          type: "url",
          placeholder: "https://… (Stripe, Square, Zeffy, GoFundMe…)",
          hint: "A page the club already has for taking payments. It must start with https://.",
          showIf: (v) => v.kind === "link",
        },
        {
          name: "url",
          label: "Zelle link (optional)",
          type: "url",
          placeholder: "https://enroll.zellepay.com/qr-codes?data=…",
          hint: "Scan the club's Zelle QR code with a phone camera and copy the link it opens. The website adds an \"Open Zelle\" link.",
          showIf: (v) => v.kind === "zelle",
        },
        {
          name: "qr",
          label: "QR code (optional)",
          type: "image",
          hint: (v) => QR_HINTS[v.kind],
          showIf: (v) => Object.hasOwn(QR_HINTS, v.kind),
        },
        {
          name: "mailed_to",
          label: "Mailed to",
          readOnly: true,
          display: () => mailingAddress || "Add the club's mailing address above.",
          hint: "The club's mailing address (above): the website shows it with the check details.",
          showIf: (v) => v.kind === "check",
        },
        {
          name: "purposes",
          label: "Use for",
          type: "checklist",
          options: [
            ["support", "Support payments"],
            ["donation", "Donations"],
          ],
        },
        { name: "note", label: "Note (optional)", type: "text", placeholder: "e.g. Put your player's name in the memo." },
      ],
      newItem: { kind: "venmo", account: "", purposes: ["support", "donation"], note: "" },
    },
  ];
}

const LABELS = Object.fromEntries([["name", "Club name"], ...[...INFO_FIELDS, ...LEGAL_FIELDS].map((f) => [f.name, f.label])]);

const IDENTITY_FIELDS = [
  { name: "name", label: "Club name", type: "text" },
  { name: "description", label: "Club description", type: "textarea", rows: 3, hint: "Used by search engines and link previews." },
  {
    name: "logo",
    label: "Club icon",
    type: "image",
    hint: "Shown beside the club name and as the browser-tab icon. A square image works best.",
  },
];
const IDENTITY_KEYS = ["name", "description", "logo"];

export function ClubInfoSection({ site, onSaved }) {
  const blank = Object.fromEntries(CLUB_INFO_KEYS.map((k) => [k, ""]));
  const [identity, setIdentity] = useState(() => Object.fromEntries(IDENTITY_KEYS.map((k) => [k, site[k] || ""])));
  const timezone = clubTimeZone(site.info?.timezone);
  const [values, setValues] = useState({ ...blank, ...site.info, timezone });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // Someone else saved Club Info since this screen loaded: who, until the
  // user reloads or saves theirs anyway.
  const [conflictBy, setConflictBy] = useState(null);
  const changed =
    values.timezone !== timezone ||
    CLUB_INFO_KEYS.some((k) => (values[k] || "") !== (site.info?.[k] || "")) ||
    JSON.stringify(values.payments || []) !== JSON.stringify(site.info?.payments || []) ||
    IDENTITY_KEYS.some((k) => (identity[k] || "") !== (site[k] || ""));

  // Saves on the loaded version (info_updated_at); if someone saved since,
  // the server refuses. `anyway` overwrites.
  async function save(anyway = false) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!identity.name.trim()) throw new Error("Give your club a name.");
      const base = anyway ? {} : { base_info_updated_at: site.info_updated_at ?? null };
      const saved = await api.updateSite(site.site_id, { ...identity, info: values, ...base });
      onSaved(saved);
      setConflictBy(null);
      // A server from before payment methods keeps the rest of Club Info
      // but silently drops them; say so rather than "Saved".
      if ((values.payments || []).length && !Array.isArray(saved.info?.payments)) {
        throw new Error("The rest of Club Info saved, but the server didn't keep the payment methods: it needs the latest deploy.");
      }
      if (values.timezone !== saved.info?.timezone) {
        throw new Error("The server did not save the club time zone. Update the backend and try again.");
      }
      setMessage("Saved. The website updates with it.");
    } catch (e) {
      if (e.status === 409 && e.data?.conflict) setConflictBy(e.data.updated_by || "");
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="record-section club-info">
      <div className="dashboard-heading">
        <div>
          <h1>Club Info</h1>
          <p className="muted">
            The club's identity and how to reach it. Pages show the name and icon in their header, and can use the rest
            through tags like <code>{"{{club.email}}"}</code> in any block; integrations can read it too. Saving updates
            the live website right away.
          </p>
        </div>
      </div>
      <h2 className="modal-subheading">Club identity</h2>
      <FieldList fields={IDENTITY_FIELDS} values={identity} onChange={setIdentity} />
      <FieldList fields={[{
        name: "timezone", label: "Club time zone for the website and preview", type: "select",
        options: CLUB_TIME_ZONES,
      }]} values={values} onChange={setValues} />
      <h2 className="modal-subheading">Contact &amp; social</h2>
      <FieldList fields={INFO_FIELDS} values={values} onChange={setValues} />
      <h2 className="modal-subheading">Privacy policy &amp; terms</h2>
      <FieldList fields={LEGAL_FIELDS} values={values} onChange={setValues} />
      <p className="muted small">
        Every site also has a Cookie policy page, linked from the footer. Site Builder writes it and keeps it up to date, so there's
        nothing to fill in.
      </p>
      <h2 className="modal-subheading">Payment methods</h2>
      <p className="muted small">
        How people can pay the club, and what each is for. Payments blocks on the website show them (the Donate page has
        one). No money goes through Site Builder.
      </p>
      <FieldList fields={paymentFields(values.mailing_address)} values={values} onChange={setValues} />
      <div className="club-info-actions">
        <button className="btn btn-primary" disabled={busy || !changed} onClick={() => save()}>
          {busy ? "Saving…" : "Save"}
        </button>
        {message && <span className="muted small">{message}</span>}
      </div>
      {error && <p className="error-text">{error}</p>}
      {conflictBy !== null && (
        <div className="banner-conflict" role="alert">
          <span>
            Club Info was changed {conflictBy ? `by ${conflictBy}` : "in another window"} since you opened it, so your changes aren't
            saved.
          </span>
          <button className="btn btn-sm btn-primary" onClick={() => window.location.reload()}>
            Reload to see theirs
          </button>
          <button className="btn btn-sm" disabled={busy} onClick={() => save(true)}>
            Save mine anyway
          </button>
        </div>
      )}
      <h2 className="modal-subheading">Tags for the website</h2>
      <ClubTagList site={{ ...site, name: identity.name, info: values }} />
    </div>
  );
}

// The {{club.*}} tags and what each shows now; a click copies one.
export function ClubTagList({ site }) {
  const [copied, setCopied] = useState("");
  const tags = clubTags(site, site.info);
  return (
    <table className="record-table club-tags">
      <tbody>
        {Object.entries(tags).map(([key, value]) => (
          <tr key={key}>
            <td>
              <button
                type="button"
                className="btn btn-sm"
                title="Copy"
                onClick={() => {
                  navigator.clipboard?.writeText(`{{club.${key}}}`).then(
                    () => setCopied(key),
                    () => setCopied("")
                  );
                }}
              >
                <code>{`{{club.${key}}}`}</code>
              </button>
              {copied === key && <span className="muted small"> Copied</span>}
            </td>
            <td className="muted small">{LABELS[key]}</td>
            <td className="small">{value || <span className="muted">(empty)</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
