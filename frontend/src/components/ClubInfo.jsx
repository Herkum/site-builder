import { useEffect, useRef, useState } from "react";
import {
  CLUB_SPORTS, CLUB_TIME_ZONES, STATES, api, planAllows, clubTimeZone, forSale, formatDate, joinAddress, splitAddress,
  spaceText, toCents, toDollars, todayIso,
} from "../common.js";
import { BandTabs, ConfirmModal, FieldList, IconLabel, InfoTip, Modal, NoteIcon, RecordSection, SectionBand, TipLabel, some } from "./ui.js";
import { CLUB_INFO_KEYS } from "../render/render.js";
import { CONTACT_FIELDS, LEGAL_FIELDS, SOCIAL_FIELDS, WEBSITE_FIELDS } from "./clubInfoFields.js";
import { AlbumSpace, WebsiteVisits } from "./UsagePanels.jsx";

const URL_PARTS_RE = /^(https?:\/\/([^/]+)\/)(.*)$/i;
const SOCIAL_PREFIX_RE = /^(@|channel\/|user\/|c\/|groups\/|profile\.php\?id=)/i;
const HTTP_PREFIX_RE = /^https?:\/\//i;
const BARE_DOMAIN_RE = /^(?:www\.)?[a-z0-9.-]+\.[a-z]+\//i;
const AT_SIGNS_RE = /^@+/;
const LIST_SEPARATOR_RE = /[,\n]/;

const [MAILING, STREET] = ["mailing_address", "street_address"].map((name) => CONTACT_FIELDS.find((f) => f.name === name));
// Keep full URLs in the draft for tags and publishing. Older links may
// use a different supported domain or a channel path instead of a handle.
function socialParts(field, value) {
  const match = value.match(URL_PARTS_RE);
  if (!match) return null;
  const host = match[2].toLowerCase();
  if (![field.domain, field.alias].some((domain) => domain && (host === domain || host.endsWith(`.${domain}`)))) return null;
  const path = match[3];
  const fixed = path.match(SOCIAL_PREFIX_RE)?.[0] || "";
  return { prefix: match[1] + fixed, account: path.slice(fixed.length) };
}

function SocialAccount({ field, value, onChange }) {
  const [error, setError] = useState("");
  const { prefix, account } = socialParts(field, value) || {
    prefix: `https://${field.domain}${field.handle ? "/@" : "/"}`,
    account: "",
  };

  function change(text) {
    setError("");
    const input = text.trim();
    if (HTTP_PREFIX_RE.test(input) || BARE_DOMAIN_RE.test(input)) {
      const url = HTTP_PREFIX_RE.test(input) ? input : `https://${input}`;
      const parts = socialParts(field, url);
      if (!parts?.account) {
        setError(`Enter a ${field.label} account or paste its profile link.`);
        return;
      }
      onChange(url);
      return;
    }
    const name = input.replace(AT_SIGNS_RE, "");
    onChange(name ? prefix + name : "");
  }

  return (
    <label className="field half">
      <span>{field.label}</span>
      <div className="input-prefix social-account">
        <span title={prefix}>{prefix}</span>
        <input
          aria-label={field.label}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="yourclub"
          value={account}
          onChange={(event) => change(event.target.value)}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text").trim();
            if (text.includes("/")) {
              event.preventDefault();
              change(text);
            }
          }}
        />
      </div>
      {error ? <small role="alert" className="error-text">{error}</small> : null}
    </label>
  );
}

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

const PAYMENT_TYPES = {
  venmo: "Venmo",
  paypal: "PayPal",
  zelle: "Zelle",
  cashapp: "Cash App",
  check: "Check by mail",
  link: "Payment link",
};
const MAX_PAYMENTS = 10;

// One method's form: how to pay it, then what it's for.
function paymentFields(kind, mailingAddress) {
  const details = kind === "link"
    ? [
        { name: "label", label: "Name", type: "text", placeholder: "Donate by card" },
        { name: "url", label: "Payment link", type: "url", placeholder: "https://…", hint: "The payment page your provider gives you (Stripe, Square, PayPal…). It takes the cards." },
      ]
    : [{
        name: "account", label: ACCOUNT_LABELS[kind], type: "text",
        placeholder: ACCOUNT_PLACEHOLDERS[kind], hint: ACCOUNT_HINTS[kind],
      }];
  if (kind === "zelle") {
    details.push({
      name: "url", label: "Zelle link (optional)", type: "url", placeholder: "https://enroll.zellepay.com/qr-codes?data=…",
      hint: "Scan the club's Zelle QR code and copy the link it opens.",
    });
  }
  details.push({ name: "note", label: "Note (optional)", type: "text", placeholder: "e.g. Include the player's name" });

  const options = [{
    name: "purposes", label: "Use for", type: "checklist", chips: true,
    options: [["support", "Support payments"], ["donation", "Donations"]],
  }];
  if (QR_HINTS[kind]) {
    options.push({ name: "qr", label: "QR code (optional)", type: "image", hint: QR_HINTS[kind] });
  } else if (kind === "check") {
    options.push({
      name: "mailed_to", label: "Mail checks to", readOnly: true,
      display: () => mailingAddress || "Add a mailing address on Overview.",
      hint: "Update this address on Overview.",
    });
  }
  return [...details, ...options];
}

const PURPOSES = { support: "Support", donation: "Donations" };
const omit = (row, ...keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
const methodName = (m) => (m.kind === "link" && m.label?.trim()) || PAYMENT_TYPES[m.kind];

// The methods as a table in website order (drag to change it). Each save
// goes live by itself, like any table's.
function PaymentMethods({ methods, mailingAddress, onSave, ...shared }) {
  const items = methods.map((m, i) => ({ ...m, at: i }));
  return (
    <RecordSection
      {...shared}
      listTitle="Payment methods"
      addLabel="Payment method"
      rowOpens
      canAdd={methods.length < MAX_PAYMENTS}
      items={items}
      rowKey={(m) => m.at}
      emptyText="No payment methods yet. The website and Billing show the ones you add."
      onMove={(dragged, target) => {
        const next = methods.filter((_, i) => i !== dragged.at);
        next.splice(target.at, 0, methods[dragged.at]);
        return onSave(next);
      }}
      columns={[
        {
          label: "Method", lead: true,
          render: (m) => (
            <span className="game-name">
              <strong>{methodName(m)}</strong>
              {m.qr ? <IconLabel className="grid-icon" icon="image" label="Shows a QR code" /> : null}
              {m.note ? <NoteIcon text={m.note} /> : null}
            </span>
          ),
        },
        { label: "Pays to", render: (m) => <span className="clip">{(m.kind === "link" ? m.url : m.account) || "—"}</span> },
        { label: "Use for", render: (m) => <span className="one-line">{(m.purposes || []).map((p) => PURPOSES[p]).join(", ") || "—"}</span> },
      ]}
      fields={(method, values) => [
        method
          ? { name: "kind", label: "Method", readOnly: true, display: (v) => PAYMENT_TYPES[v] }
          : { name: "kind", label: "Method", type: "select", options: Object.entries({ ...PAYMENT_TYPES, link: "Credit card or other (payment link)" }) },
        ...paymentFields(values?.kind || method?.kind || "venmo", mailingAddress),
      ]}
      newRecord={{ kind: "venmo", account: "", purposes: ["support", "donation"], note: "" }}
      deleteMessage={(m) => `${methodName(m)} will be removed from the website and Billing.`}
      onSave={(values, method) => onSave(method ? methods.map((m, i) => (i === method.at ? omit(values, "at") : m)) : [...methods, values])}
      onDelete={(method) => onSave(methods.filter((_, i) => i !== method.at))}
    />
  );
}

// Store items (the Store block; buyers sign in and pay online). Prices are
// whole cents; the form edits dollars.
const MAX_STORE_ITEMS = 30;
// Youth, then adult; anything else goes in "Other sizes".
const SIZES = ["YXS", "YS", "YM", "YL", "YXL", "XS", "S", "M", "L", "XL", "2XL", "3XL"];
const typedList = (text) => String(text || "").split(LIST_SEPARATOR_RE).map((x) => x.trim()).filter(Boolean);
const choices = (item) => [item.sizes, item.colors, item.start_date, item.end_date].filter((v) => v?.length);
const STORE_FIELDS = [
  { name: "name", label: "Item", type: "text", half: true, placeholder: "e.g. Team T-shirt" },
  { name: "price", label: "Price ($)", type: "text", half: true, placeholder: "25" },
  { name: "start_date", label: "Starts (optional)", type: "date", half: true, hint: "The first day it's for sale. Empty: right away." },
  { name: "end_date", label: "Ends (optional)", type: "date", half: true, hint: "The last day it's for sale. Empty: no end." },
  { name: "on", label: "For sale", type: "select", options: [["on", "Yes"], ["", "No, hidden"]], hint: "Hidden: not for sale, whatever its dates." },
  { name: "sizes", label: "Sizes", type: "checklist", chips: true, options: SIZES.map((s) => [s, s]), hint: "Buyers pick one. Y is youth (YS, YM…). None picked: no size to choose." },
  { name: "more_sizes", label: "Other sizes", type: "text", half: true, placeholder: "e.g. 28, 30, 32" },
  { name: "color_text", label: "Colors", type: "text", half: true, placeholder: "e.g. Navy, White", hint: "Separate with commas. Buyers pick one." },
  { name: "image", label: "Picture (optional)", type: "image" },
  { name: "description", label: "Description (optional)", type: "textarea", rows: 2 },
];

const STATUS_PILLS = { "For sale": "pill pill-live", Upcoming: "pill pill-warn" };
function status(item) {
  const today = todayIso();
  if (!item.on) return "Hidden";
  if (forSale(item, today)) return "For sale";
  return item.start_date > today ? "Upcoming" : "Ended";
}

function StoreItems({ items: stored, onSave, ...shared }) {
  const items = stored.map((item, i) => ({ ...item, price: toDollars(item.price_cents), at: i,
    sizes: (item.sizes || []).filter((s) => SIZES.includes(s)),
    more_sizes: (item.sizes || []).filter((s) => !SIZES.includes(s)).join(", "),
    color_text: (item.colors || []).join(", ") }));
  const row = (values) => ({ ...omit(values, "price", "at", "more_sizes", "color_text"),
    sizes: [...SIZES.filter((s) => (values.sizes || []).includes(s)), ...typedList(values.more_sizes)], colors: typedList(values.color_text),
    price_cents: toCents(values.price, "Price") });
  function save(values, item) {
    if (values.start_date && values.end_date && values.end_date < values.start_date) throw new Error("The end date can't be before the start date.");
    return onSave(item ? stored.map((x, i) => (i === item.at ? row(values) : x)) : [...stored, row(values)]);
  }
  return (
    <RecordSection
      {...shared}
      listTitle="Store items"
      addLabel="Item"
      rowOpens
      canAdd={stored.length < MAX_STORE_ITEMS}
      items={items}
      rowKey={(item) => item.item_id || item.at}
      rowClass={(item) => (["Hidden", "Ended"].includes(status(item)) ? "past" : "")}
      emptyText="Nothing in the store yet."
      columns={[
        {
          label: "Item", lead: true,
          render: (item) => (
            <span className="game-name">
              <strong>{item.name}</strong>
              {item.image ? <IconLabel className="grid-icon" icon="image" label="Has a picture" /> : null}
              {item.description ? <NoteIcon text={item.description} /> : null}
            </span>
          ),
        },
        { label: "Price", num: true, render: (item) => `$${toDollars(item.price_cents) || "0"}` },
        { label: "Sizes", render: (item) => <span className="clip">{(stored[item.at].sizes || []).join(", ") || "—"}</span> },
        { label: "Colors", render: (item) => <span className="clip">{(item.colors || []).join(", ") || "—"}</span> },
        { label: "Starts", render: (item) => <span className="one-line">{formatDate(item.start_date) || "—"}</span> },
        { label: "Ends", render: (item) => <span className="one-line">{formatDate(item.end_date) || "—"}</span> },
        { label: "Status", render: (item) => <span className={STATUS_PILLS[status(item)] || "pill"}>{status(item)}</span> },
      ]}
      fields={() => STORE_FIELDS}
      newRecord={{ name: "", price: "", start_date: "", end_date: "", on: "on", image: "", description: "", sizes: [], more_sizes: "", color_text: "" }}
      deleteMessage={(item) => `${item.name} will be taken out of the store. Its past orders stay in Billing.`}
      onSave={save}
      onDelete={(item) => onSave(stored.filter((_, i) => i !== item.at))}
    />
  );
}

const PROFILE_FIELDS = [
  {
    name: "logo",
    half: true,
    label: "Club icon",
    type: "image",
    hint: "Shown beside the club name and as the browser-tab icon. A square image works best.",
  },
  { name: "name", label: "Club name", type: "text", half: true },
  { name: "description", label: "Club description", type: "textarea", rows: 2, hint: "Used by search engines and link previews." },
  { name: "timezone", label: "Club time zone", type: "select", options: CLUB_TIME_ZONES, half: true },
];
// The club's sport; non-profit status (Registration can then ask families
// for a donation); how long deleted files are kept.
const ORGANIZATION_FIELDS = [
  { name: "sport", label: "Sport", type: "select", half: true, options: CLUB_SPORTS, hint: "What the club plays. Multi-sport for clubs with several." },
  {
    name: "nonprofit",
    label: "Non-profit",
    type: "select",
    half: true,
    options: [["", "No"], ["on", "Yes, registered"]],
    hint: "Registered non-profits, e.g. 501(c)(3). Lets programs ask families for an optional donation when they pay at registration.",
  },
  { name: "ein", label: "EIN (tax ID)", type: "text", half: true, placeholder: "12-3456789", showIf: (v) => v.nonprofit === "on", hint: "Optional. For donation receipts." },
];
// Visitor analytics on the published site only (never the preview). The
// cookie policy lists whichever are on.
const ANALYTICS_FIELDS = [
  { name: "analytics_ga", label: "Google Analytics measurement ID", type: "text", half: true, placeholder: "G-XXXXXXXXXX",
    hint: "From Google Analytics: Admin › Data streams. Blank = off." },
  { name: "analytics_pixel", label: "Meta Pixel ID", type: "text", half: true, placeholder: "123456789012345",
    hint: "From Meta Events Manager. Blank = off." },
];
const BLANK_INFO = Object.fromEntries([...CLUB_INFO_KEYS, "sport", "nonprofit", "ein", "analytics_ga", "analytics_pixel"].map((k) => [k, ""]));
const IDENTITY_KEYS = ["name", "description", "logo"];

function clubIdentity(site) {
  return Object.fromEntries(IDENTITY_KEYS.map((k) => [k, site[k] || ""]));
}

// Overview, admins only: deletes the whole club, then goes Home.
function DeleteClub({ site }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function confirmDelete() {
    setBusy(true);
    setError("");
    try {
      await api.deleteSite(site.site_id);
      window.location.replace("#/");
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <section className="home-needs">
      <header>
        <h2>Delete this club <InfoTip>Removes its website, teams, families and records for everyone. It can&apos;t be undone.</InfoTip></h2>
        <button type="button" className="btn btn-danger-outline" onClick={() => setAsking(true)}>Delete club</button>
      </header>
      {asking ? <ConfirmModal
          title={`Delete “${site.name}”?`}
          message="This removes the club for everyone on its staff: its pages, teams, seasons, and published website. It can't be undone."
          confirmLabel="Delete club"
          busy={busy}
          error={error}
          onConfirm={confirmDelete}
          onClose={() => {
            setAsking(false);
            setError("");
          }}
        /> : null}
    </section>
  );
}

// Club Info keeps an address as text, on two lines; the form edits its parts.
const addressText = ({ street, city, state, zip }) =>
  [street.trim(), joinAddress({ street: "", city, state, zip })].filter(Boolean).join("\n");
const addressParts = (text) => splitAddress(String(text || "").trim().replace(/,?\s*\n\s*/g, ", "));

function AddressInputs({ field, value, disabled, onChange, children }) {
  // What's typed, while it's still what the saved text says.
  const [typed, setTyped] = useState(null);
  const parts = typed && addressText(typed) === value ? typed : addressParts(value);
  const set = (patch) => {
    const next = { ...parts, ...patch };
    setTyped(next);
    onChange(addressText(next));
  };
  const input = (name, label, maxLength) => (
    <label className={`field address-${name}`}>
      <span>{label}</span>
      <input type="text" maxLength={maxLength} disabled={disabled} value={parts[name]} onChange={(e) => set({ [name]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="address" aria-label={field.label}>
      <div className="address-head">
        <TipLabel hint={field.hint}>{field.label}</TipLabel>
        {children}
      </div>
      {!disabled && (
        <div className="address-parts">
          {input("street", "Street", 160)}
          {input("city", "City", 60)}
          <label className="field address-state">
            <span>State</span>
            <select value={parts.state} onChange={(e) => set({ state: e.target.value })}>
              <option value="">—</option>
              {STATES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </label>
          {input("zip", "Zip code", 12)}
        </div>
      )}
    </fieldset>
  );
}

// The mailing address, then the street address, which can be the same one
// (both are saved, so everything that shows either has it).
function Addresses({ values, onChange }) {
  const { mailing_address: mailing, street_address: street } = values;
  const [same, setSame] = useState(!!mailing && mailing === street);
  const isSame = same && mailing === street;
  function toggle(on) {
    setSame(on);
    // Only a street address so far: it's the mailing address too.
    if (on) onChange({ ...values, mailing_address: mailing || street, street_address: mailing || street });
  }
  return (
    <>
      <AddressInputs field={MAILING} value={mailing}
        onChange={(text) => onChange({ ...values, mailing_address: text, ...(isSame ? { street_address: text } : {}) })} />
      <AddressInputs field={STREET} value={street} disabled={isSame} onChange={(text) => onChange({ ...values, street_address: text })}>
        <label className="checkbox">
          <input type="checkbox" checked={isSame} onChange={(e) => toggle(e.target.checked)} />
          <span>Same as mailing address</span>
        </label>
      </AddressInputs>
    </>
  );
}

// A white box of settings; `tip` explains it.
// Club Info › Web address (admins): where the website is, and connecting a
// domain the club owns (sites/domains.py). Saved at once, not in the draft.
const DOMAIN_STATE = {
  pending: ["Waiting for DNS", "Add the record below at your domain's registrar. It can take up to a day after that; check back, or we'll check daily."],
  live: ["Live", "The website is at this domain. Its usual address still works."],
  failed: ["Couldn't connect", ""],
  registering: ["Registering", "This takes from a few minutes to a few hours. The owner's email gets a message from the registrar: confirm it within 15 days, or the domain is suspended."],
};
// Runs one domain action: `busy` names it, the answer's domain goes on the site.
function useDomainAction(site, onSaved) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  async function run(what, call) {
    setBusy(what);
    setError("");
    try {
      const answer = await call();
      onSaved({ ...site, domain: answer?.domain ?? null });
      return true;
    } catch (e) {
      setError(e.message);
      return false;
    } finally {
      setBusy("");
    }
  }
  return { busy, error, setError, run };
}

function usualAddress(site) {
  const sub = window.APP_CONFIG.sitesDomain;
  return sub ? `https://${site.slug}.${sub}/` : `${window.APP_CONFIG.sitesOrigin}/${site.slug}/`;
}

function WebAddress({ site, onSaved }) {
  const action = useDomainAction(site, onSaved);
  const domain = site.domain;
  const usual = usualAddress(site);
  return (
    <>
      <Box title="Website address" tip="Where the published website is. Every club has its own address on Team Manager.">
        <dl className="detail-list">
          <dt>Usual address</dt><dd><a href={usual} target="_blank" rel="noreferrer">{usual}</a></dd>
          {domain ? <><dt>Own domain</dt><dd><strong>{domain.name}</strong> · <DomainPill domain={domain} /></dd></> : null}
        </dl>
      </Box>
      {domain ? <OwnDomain site={site} action={action} /> : null}
      {!domain && site.domain_options?.register ? <RegisterDomain site={site} action={action} /> : null}
      {!domain && site.domain_options?.connect ? <ConnectDomain site={site} action={action} /> : null}
    </>
  );
}

function DomainPill({ domain }) {
  const [label] = DOMAIN_STATE[domain.status] || [domain.status];
  return <span className={domain.status === "live" ? "pill pill-live" : "pill"}>{label}</span>;
}

function FooterError({ error }) {
  return error ? <span className="modal-footer-error" role="alert">{error}</span> : null;
}

// A connected domain: the DNS record until it's live, Check now, Remove.
function OwnDomain({ site, action }) {
  const { busy, error, setError, run } = action;
  const [removing, setRemoving] = useState(false);
  const domain = site.domain;
  const help = domain.error || DOMAIN_STATE[domain.status]?.[1];
  const remove = async () => {
    if (await run("remove", () => api.removeDomain(site.site_id))) setRemoving(false);
  };
  return (
    <Box title="Your own domain">
      {help ? <p className="muted">{help}</p> : null}
      {domain.status === "live" || domain.registered ? null : (
        <table className="home-table home-table-compact">
          <thead><tr><th>Type</th><th>Name (host)</th><th>Value (points to)</th></tr></thead>
          <tbody><tr><td>CNAME</td><td><code>{domain.name}</code></td><td><code>{domain.target}</code></td></tr></tbody>
        </table>
      )}
      <div className="modal-footer flush">
        <FooterError error={removing ? "" : error} />
        <button type="button" className="btn btn-danger-outline" disabled={!!busy} onClick={() => { setError(""); setRemoving(true); }}>Remove</button>
        {domain.status === "pending" || domain.status === "registering" ? (
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => run("check", () => api.checkDomain(site.site_id))}>
            {busy === "check" ? "Checking…" : "Check now"}
          </button>
        ) : null}
      </div>
      {removing ? <ConfirmModal
          title={`Stop using ${domain.name}?`}
          message="The website stops answering at this domain (its usual address keeps working). You can then remove the DNS record."
          confirmLabel="Remove"
          busy={busy === "remove"}
          error={error}
          onConfirm={remove}
          onClose={() => { setRemoving(false); setError(""); }} /> : null}
    </Box>
  );
}

// A new domain we register for the club (sites/domain_buy.py): search a
// name, pick a free ending, then the owner (the club) and its agreement.
function RegisterDomain({ site, action }) {
  const [name, setName] = useState("");
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [picked, setPicked] = useState("");
  async function search(e) {
    e.preventDefault();
    setSearching(true);
    setSearchError("");
    try {
      setResults((await api.searchDomain(site.site_id, name)).results);
    } catch (err) {
      setSearchError(err.message);
    } finally {
      setSearching(false);
    }
  }
  return (
    <Box title="Get a new domain" tip="We register it for the club, included in your plan, and set it up: the website answers at the domain and at www. The club is its owner, so it can take the domain with it.">
      <form className="stack" onSubmit={search}>
        <label className="field">
          <span>Name</span>
          <input value={name} placeholder="lincolnhoops" maxLength={63} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="modal-footer flush">
          <FooterError error={searchError} />
          <button type="submit" className="btn" disabled={searching || !name.trim()}>{searching ? "Searching…" : "Search"}</button>
        </div>
      </form>
      {results ? (
        <table className="home-table home-table-compact">
          <tbody>
            {results.map((r) => (
              <tr key={r.name}>
                <td><strong>{r.name}</strong></td>
                <td>{r.available ? "Available · included in your plan" : "Taken"}</td>
                <td className="row-actions">{r.available ? <button type="button" className="btn btn-primary" onClick={() => setPicked(r.name)}>Register</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {picked ? <RegisterOwner site={site} name={picked} action={action} onClose={() => setPicked("")} /> : null}
    </Box>
  );
}

const OWNER_TYPES = [["association", "Association (a club or non-profit)"], ["company", "Company"], ["person", "Person"]];
const OWNER_FIELDS = [
  { name: "type", label: "Owner", type: "select", half: true, options: OWNER_TYPES },
  { name: "organization", label: "Organization", type: "text", half: true, showIf: (v) => v.type !== "person" },
  { name: "first_name", label: "First name", type: "text", half: true },
  { name: "last_name", label: "Last name", type: "text", half: true },
  { name: "email", label: "Email (must be confirmed)", type: "email", half: true },
  { name: "phone", label: "Phone", type: "tel", half: true },
  { name: "address", label: "Street address", type: "text" },
  { name: "city", label: "City", type: "text", half: true },
  { name: "state", label: "State", type: "select", half: true, options: [["", "Choose"], ...STATES] },
  { name: "zip", label: "ZIP code", type: "text", half: true },
];

// Who owns the domain: the club, prefilled from Club Info.
function RegisterOwner({ site, name, action, onClose }) {
  const { busy, error, run } = action;
  const info = site.info || {};
  const where = splitAddress(info.mailing_address || info.street_address);
  const [values, setValues] = useState({ type: "association", organization: site.name || "", first_name: "", last_name: "",
    email: info.email || "", phone: info.phone || "", address: where.street, city: where.city, state: where.state, zip: where.zip });
  const [agree, setAgree] = useState(false);
  const submit = async () => {
    if (await run("register", () => api.registerDomain(site.site_id, { domain: name, contact: values, agree }))) onClose();
  };
  return (
    <Modal title={`Register ${name}`} onClose={onClose} busy={busy === "register"}
      footer={
        <>
          <FooterError error={error} />
          <button type="button" className="btn" onClick={onClose} disabled={busy === "register"}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!!busy || !agree} onClick={submit}>{busy === "register" ? "Registering…" : "Register"}</button>
        </>
      }>
      <p className="muted">The owner is listed on the registration (kept private where the ending allows). Use the club&apos;s details: it owns the domain.</p>
      <FieldList fields={OWNER_FIELDS} values={values} onChange={setValues} />
      <label className="check-row">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>The club agrees to the domain registration terms, and its owner email will confirm the registrar&apos;s message within 15 days.</span>
      </label>
    </Modal>
  );
}

function ConnectDomain({ site, action }) {
  const { busy, error, run } = action;
  const [name, setName] = useState("");
  const connect = async (e) => {
    e.preventDefault();
    if (await run("connect", () => api.connectDomain(site.site_id, name))) setName("");
  };
  return (
    <Box title="Use your own domain" tip="Use a domain the club owns, like www.yourclub.org. Use a www. (or other) subdomain: most registrars can't point the bare domain here, but can forward it to www.">
      <form className="stack" onSubmit={connect}>
        <label className="field">
          <span>Domain</span>
          <input value={name} placeholder="www.yourclub.org" maxLength={253} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="muted small">Next you add one DNS record (a CNAME) where the domain is registered. Your email isn&apos;t affected.</p>
        <div className="modal-footer flush">
          <FooterError error={error} />
          <button type="submit" className="btn btn-primary" disabled={!!busy || !name.trim()}>{busy === "connect" ? "Connecting…" : "Connect"}</button>
        </div>
      </form>
    </Box>
  );
}

function Box({ title, tip, className = "", children }) {
  return (
    <section className={`home-needs info-box ${className}`}>
      <header>
        <h2>{title} {tip ? <InfoTip>{tip}</InfoTip> : null}</h2>
      </header>
      <div>{children}</div>
    </section>
  );
}

// Payments or the store, on their own: the rest is sent as last saved, so
// a draft in the other tabs isn't.
async function saveClubList(site, key, list, onSaved) {
  let saved;
  try {
    saved = await api.updateSite(site.site_id, { ...clubIdentity(site), info: { ...site.info, [key]: list }, base_info_updated_at: site.info_updated_at ?? null });
  } catch (e) {
    if (e.status === 409 && e.data?.conflict) {
      throw new Error(`Club Info was changed ${e.data.updated_by ? `by ${e.data.updated_by}` : "in another window"} since you opened it. Reload the page, then try again.`, { cause: e });
    }
    throw e;
  }
  if (list.length && !Array.isArray(saved.info?.[key])) throw new Error("The server didn't keep this: it needs the latest deploy.");
  onSaved(saved);
  if (key === "store" && list.some((item, i) => choices(item).length !== choices(saved.info.store[i] || {}).length)) {
    throw new Error("Saved, but without its sizes, colors or dates: they need the latest backend deploy. You can close this window.");
  }
}

const LOCKED = {
  payments: "Only Admins change payment methods, since this is where families send money.",
  store: "Only Admins change the store, since it sets prices.",
};

// Web & social: the website, social accounts and analytics.
function LinksPanel({ values, editInfo }) {
  return (
    <>
      <Box title="Website">
        <FieldList fields={WEBSITE_FIELDS} values={values} onChange={editInfo} />
      </Box>
      <Box title="Social accounts" className="info-thirds" tip="Enter an account name or paste a profile link. Leave unused accounts blank.">
        <div className="field-grid">
          {SOCIAL_FIELDS.map((field) => (
            <SocialAccount
              key={field.name}
              field={field}
              value={values[field.name] || ""}
              onChange={(url) => editInfo({ [field.name]: url })}
            />
          ))}
        </div>
      </Box>
      <Box title="Visitor analytics"
        tip="Optional. Added to the published site only; the site's Cookie policy then says which are on. Some places require a cookie-consent banner for these: check with the club's advisor before turning them on.">
        <FieldList fields={ANALYTICS_FIELDS} values={values} onChange={editInfo} />
      </Box>
    </>
  );
}

// The bar at the bottom while the draft has changes: Save, an error, a
// conflict, or "Saved".
function SaveBar({ changed, error, message, conflictBy, busy, save }) {
  let body;
  if (message && !changed && !error) {
    body = <span role="status">{message}</span>;
  } else if (conflictBy !== null) {
    body = (
      <>
        <span role="alert">
          Club Info was changed {conflictBy ? `by ${conflictBy}` : "in another window"} since you opened it, so your changes aren&apos;t saved.
        </span>
        <button type="button" className="btn" disabled={busy} onClick={() => save(true)}>Save mine anyway</button>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Reload to see theirs</button>
      </>
    );
  } else {
    body = (
      <>
        {error ? <span className="error-text" role="alert">{error}</span> : <span>Unsaved changes</span>}
        <button type="button" className="btn btn-primary" disabled={busy || !changed} onClick={() => save()}>{busy ? "Saving…" : "Save changes"}</button>
      </>
    );
  }
  return <section className="settings-save" aria-label="Unsaved changes">{body}</section>;
}

// In Home's look. Payments and Store save each change as it's made; the
// rest is one draft, saved from the bar that shows while it has changes.
// Usage (Admins): the website's visits over 30 days and the album space,
// totals and album by album (GET .../usage). Read when the tab opens.
function ClubUsage({ site }) {
  const [usage, setUsage] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void api.getUsage(site.site_id).then(setUsage, (e) => setError(e.message));
  }, [site.site_id]);
  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!usage) return <p className="muted">Loading…</p>;
  const { space } = usage;
  return (
    <div className="info-columns">
      <Box title="Website visits" tip="Pages people opened on the club's website, from the hosting service's records (kept 30 days, then deleted). Crawlers and search engines aren't counted.">
        <WebsiteVisits visits={usage.visits} />
      </Box>
      <Box title="Photo album space" tip="Website albums and team albums share the plan's album space. Each album's size is also in Content › Photos.">
        <p className="visits-summary">
          <strong>{spaceText(space.used_bytes)}</strong> used{space.limit_bytes ? ` of ${spaceText(space.limit_bytes)}` : " (no limit on this plan)"}
        </p>
        <AlbumSpace catalog={space} limitBytes={space.limit_bytes} />
      </Box>
    </div>
  );
}

// canEditPayments: admins only (where families send money).
export function ClubInfoSection({ site, onSaved, canEditPayments, canDelete = true }) {
  const top = useRef(null);
  const [tab, setTab] = useState("overview");

  function selectTab(key) {
    setTab(key);
    setMessage("");
    const scroller = top.current?.closest(".club-section");
    if (scroller) scroller.scrollTop = 0;
  }

  const [identity, setIdentity] = useState(() => clubIdentity(site));
  const timezone = clubTimeZone(site.info?.timezone);
  const [values, setValues] = useState({ ...BLANK_INFO, ...site.info, timezone });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // Someone else saved Club Info since this screen loaded: who, until the
  // user reloads or saves theirs anyway.
  const [conflictBy, setConflictBy] = useState(null);
  const dirty = (fields) => fields.some(({ name }) => (values[name] || "") !== (site.info?.[name] || ""));
  const changes = {
    overview:
      values.timezone !== timezone || dirty(CONTACT_FIELDS) || dirty(ORGANIZATION_FIELDS) || IDENTITY_KEYS.some((k) => identity[k] !== (site[k] || "")),
    links: dirty(WEBSITE_FIELDS) || dirty(SOCIAL_FIELDS),
    policies: dirty(LEGAL_FIELDS),
  };
  const changed = Object.values(changes).some(Boolean);

  // Merge only the changed field. An upload can finish after the user
  // has already edited another field or switched tabs.
  function edit(previous, next, update) {
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => previous[key] !== value));
    update((current) => ({ ...current, ...patch }));
    setMessage("");
  }

  // The Club box: the club's own fields (identity) and Club Info's, together.
  const clubValues = { ...values, ...identity };
  function editClub(next) {
    const own = (row) => Object.fromEntries(IDENTITY_KEYS.map((k) => [k, row[k]]));
    edit(identity, own(next), setIdentity);
    edit(values, omit(next, ...IDENTITY_KEYS), setValues);
  }
  const editInfo = (next) => edit(values, next, setValues);

  // Saves on the loaded version (info_updated_at); if someone saved since,
  // the server refuses. `anyway` overwrites.
  async function save(anyway = false) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (!identity.name.trim()) {
        selectTab("overview");
        throw new Error("Give your club a name.");
      }
      const base = anyway ? {} : { base_info_updated_at: site.info_updated_at ?? null };
      // Payments and the store as saved: they aren't part of this draft.
      const { payments, store } = site.info || {};
      const saved = await api.updateSite(site.site_id, { ...identity, info: { ...values, payments: payments || [], store: store || [] }, ...base });
      onSaved(saved);
      setConflictBy(null);
      if (values.timezone !== saved.info?.timezone) {
        throw new Error("The server did not save the club time zone. Update the backend and try again.");
      }
      // Use the server's trimmed values without losing edits made during the request.
      setIdentity((current) => current === identity ? clubIdentity(saved) : current);
      setValues((current) => current === values ? { ...BLANK_INFO, ...saved.info } : current);
      setMessage("Saved. The website updates with it.");
    } catch (e) {
      if (e.status === 409 && e.data?.conflict) setConflictBy(e.data.updated_by || "");
      else setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const saveList = (key, list) => saveClubList(site, key, list, onSaved);

  const { payments = [], store = [] } = site.info || {};
  const mark = (key, count) => (changes[key] ? "Unsaved" : count);
  const band = {
    site,
    bare: true,
    below: (
      <BandTabs label="Club information" value={tab} onChange={selectTab} tabs={[
        ["overview", "Overview", "home", mark("overview", null)],
        ["links", "Web & social", "layout", mark("links", null)],
        ...(canEditPayments ? [["address", "Web address", "external", site.domain ? site.domain.name : null]] : []),
        ["payments", "Payments", "card", some(payments.length, "method")],
        ...(planAllows(site, "store") || store.length ? [["store", "Store", "shirt", some(store.length, "item")]] : []),
        ["policies", "Policies", "clipboard", mark("policies", null)], ...(canEditPayments ? [["usage", "Usage", "chart", null]] : []),
      ]} />
    ),
  };
  const table = { title: "Club Info", band, compact: true };
  const inTable = canEditPayments && (tab === "payments" || tab === "store");
  const panel = (key) => ({ role: "tabpanel", "aria-label": key, hidden: tab !== key });

  return (
    <div className="club-info" ref={top}>
      {tab === "payments" && canEditPayments && (
        <PaymentMethods {...table} methods={payments} mailingAddress={site.info?.mailing_address} onSave={(list) => saveList("payments", list)}
          intro="Ways families and supporters pay the club directly, on the website and in Billing. No money goes through Team Manager. Cards here use a payment link from the club's own provider; paying a bill by card inside Billing comes with Stripe. Drag to set the website's order." />
      )}
      {tab === "store" && canEditPayments && (
        <StoreItems {...table} items={store} onSave={(list) => saveList("store", list)}
          intro="Parents buy these on their Store screen; add a Store block to a page to sell them on the website too. Buyers sign in, pay online and get a receipt; orders show in Billing as store sales. Online payments are in test mode until Stripe is connected." />
      )}
      <div className="home-look" hidden={inTable}>
        <SectionBand site={site}>{band.below}</SectionBand>
        <div {...panel("overview")}>
          <div className="info-columns">
            <div className="info-stack">
              <Box title="Club" className="info-club" tip="The club's details, for the website, emails and receipts. Saving updates the live website.">
                <FieldList fields={[...PROFILE_FIELDS, ...ORGANIZATION_FIELDS]} values={clubValues} onChange={editClub} />
              </Box>
              {canDelete ? <DeleteClub site={site} /> : null}
            </div>
            <Box title="Contact">
              <FieldList fields={CONTACT_FIELDS.slice(0, 2)} values={values} onChange={editInfo} />
              <Addresses values={values} onChange={editInfo} />
            </Box>
          </div>
        </div>
        <div {...panel("links")}>
          <LinksPanel values={values} editInfo={editInfo} />
        </div>
        {canEditPayments ? <div {...panel("address")}><WebAddress site={site} onSaved={onSaved} /></div> : null}
        {canEditPayments && tab === "usage" ? <div {...panel("usage")}><ClubUsage site={site} /></div> : null}
        {!canEditPayments && LOCKED[tab] ? (
          <section className="home-needs info-locked">
            <p>{LOCKED[tab]}</p>
          </section>
        ) : null}
        <div {...panel("policies")}>
          <Box title="Club terms"
            tip="Every page's footer also links to Team Manager's privacy and cookie policies, which Team Manager writes and keeps up to date (the privacy policy lists the club's contact email and mailing address from Overview). Add your club's own terms here if you have any.">
            <FieldList fields={LEGAL_FIELDS} values={values} onChange={editInfo} />
          </Box>
        </div>
      </div>
      {changed || error || message ? <SaveBar changed={changed} error={error} message={message} conflictBy={conflictBy} busy={busy} save={save} /> : null}
    </div>
  );
}
