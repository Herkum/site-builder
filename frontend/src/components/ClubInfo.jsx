import { useId, useRef, useState } from "react";
import { CLUB_TIME_ZONES, clubTimeZone } from "../clubTimeZones.js";
import { CLUB_SPORTS } from "../clubSports.js";
import { api } from "../api.js";
import { CLUB_INFO_KEYS } from "../render/render.js";
import { toCents, toDollars } from "../registration.js";
import { FieldList } from "./Fields.jsx";
import { ConfirmModal } from "./Modal.jsx";
import { IconButton } from "./Icons.jsx";

// Club Info: identity (name, description, icon) and contacts, used on the
// site via {{club.*}} tags (listed in Web Builder's Help, Help.jsx). Live data: saving refreshes the site. The sites
// Lambda checks social links.

const CONTACT_FIELDS = [
  { name: "email", label: "Contact email", type: "text", placeholder: "e.g. info@yourclub.org", half: true },
  { name: "phone", label: "Contact phone", type: "text", half: true },
  {
    name: "street_address",
    label: "Street address",
    type: "textarea",
    rows: 5,
    hint: "Where the club is: its gym, field, or office. On the website it links to Google Maps.",
    half: true,
  },
  {
    name: "mailing_address",
    label: "Mailing address",
    type: "textarea",
    rows: 5,
    hint: "Where post goes, if it's different (a PO box, say). Shown as plain text.",
    half: true,
  },
];
const WEBSITE_FIELDS = [
  { name: "website", label: "Main website", type: "url", placeholder: "https://… (if the club has its own)" },
];
const SOCIAL_FIELDS = [
  { name: "instagram", label: "Instagram", domain: "instagram.com" },
  { name: "x", label: "X (Twitter)", domain: "x.com", alias: "twitter.com" },
  { name: "facebook", label: "Facebook", domain: "facebook.com", alias: "fb.com" },
  { name: "tiktok", label: "TikTok", domain: "tiktok.com", handle: true },
  { name: "youtube", label: "YouTube", domain: "youtube.com", alias: "youtu.be", handle: true },
  { name: "threads", label: "Threads", domain: "threads.net", alias: "threads.com", handle: true },
];
export const INFO_FIELDS = [...CONTACT_FIELDS, ...WEBSITE_FIELDS, ...SOCIAL_FIELDS];

// Keep full URLs in the draft for tags and publishing. Older links may
// use a different supported domain or a channel path instead of a handle.
function socialParts(field, value) {
  const match = value.match(/^(https?:\/\/([^/]+)\/)(.*)$/i);
  if (!match) return null;
  const host = match[2].toLowerCase();
  if (![field.domain, field.alias].some((domain) => domain && (host === domain || host.endsWith("." + domain)))) return null;
  const path = match[3];
  const fixed = path.match(/^(@|channel\/|user\/|c\/|groups\/|profile\.php\?id=)/i)?.[0] || "";
  return { prefix: match[1] + fixed, account: path.slice(fixed.length) };
}

function SocialAccount({ field, value, onChange }) {
  const [error, setError] = useState("");
  const { prefix, account } = socialParts(field, value) || {
    prefix: "https://" + field.domain + (field.handle ? "/@" : "/"),
    account: "",
  };

  function change(text) {
    setError("");
    const input = text.trim();
    if (/^https?:\/\//i.test(input) || /^(?:www\.)?[a-z0-9.-]+\.[a-z]+\//i.test(input)) {
      const url = /^https?:\/\//i.test(input) ? input : "https://" + input;
      const parts = socialParts(field, url);
      if (!parts?.account) {
        setError(`Enter a ${field.label} account or paste its profile link.`);
        return;
      }
      onChange(url);
      return;
    }
    const name = input.replace(/^@+/, "");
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
      {error && <small role="alert" className="error-text">{error}</small>}
    </label>
  );
}

// The club's own terms, published as a page of the website (legal/terms/)
// linked from every page's footer. The privacy and cookie policies are Site
// Builder's, the same on every site (the renderers' PRIVACY_POLICY,
// COOKIE_POLICY).
const LEGAL_HINT =
  "Published as its own page, linked from the footer of every page. Leave empty for none. Markdown: # headings, **bold**, - lists, [link](https://…).";
export const LEGAL_FIELDS = [{ name: "terms", label: "Terms", type: "textarea", rows: 15, hint: LEGAL_HINT }];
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

function paymentFields(kind, mailingAddress) {
  const details = kind === "link"
    ? [
        { name: "label", label: "Name", type: "text", placeholder: "Donate by card" },
        { name: "url", label: "Payment link", type: "url", placeholder: "https://…", hint: "Use the https link from your payment provider." },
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
    name: "purposes", label: "Use for", type: "checklist",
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
  return [details, options];
}

function PaymentMethods({ methods, mailingAddress, onChange }) {
  const id = useId();
  const [selected, setSelected] = useState(0);
  // Stable keys keep an in-progress QR upload with its payment method.
  const keys = useRef(methods.map((_, i) => i));
  const nextKey = useRef(methods.length);
  const latest = useRef(methods);
  latest.current = methods;

  function add(kind) {
    if (!kind || methods.length >= MAX_PAYMENTS) return;
    keys.current.push(nextKey.current++);
    setSelected(methods.length);
    onChange([...methods, { kind, account: "", purposes: ["support", "donation"], note: "" }]);
  }

  function move(delta) {
    const to = selected + delta;
    const next = [...methods];
    const ids = keys.current;
    [next[selected], next[to]] = [next[to], next[selected]];
    [ids[selected], ids[to]] = [ids[to], ids[selected]];
    setSelected(to);
    onChange(next);
  }

  function remove() {
    keys.current.splice(selected, 1);
    setSelected(Math.max(0, Math.min(selected, methods.length - 2)));
    onChange(methods.filter((_, i) => i !== selected));
  }

  function update(key, before, after) {
    const index = keys.current.indexOf(key);
    if (index < 0) return;
    const patch = Object.fromEntries(Object.entries(after).filter(([k, v]) => before[k] !== v));
    onChange(latest.current.map((item, i) => i === index ? { ...item, ...patch } : item));
  }

  const names = methods.map((item) => (item.kind === "link" && item.label?.trim()) || PAYMENT_TYPES[item.kind]);
  const labels = names.map((name, i) => names.indexOf(name) === names.lastIndexOf(name)
    ? name : name + " " + names.slice(0, i + 1).filter((n) => n === name).length);

  return (
    <div className="payment-methods">
      <div className="payment-heading">
        {methods.length ? (
          <div className="segmented" role="tablist" aria-label="Payment methods">
            {labels.map((label, i) => (
              <button
                key={keys.current[i]}
                id={id + i}
                role="tab"
                aria-selected={selected === i}
                aria-controls={id + i + "-panel"}
                tabIndex={selected === i ? 0 : -1}
                className={selected === i ? "active" : ""}
                onClick={() => setSelected(i)}
                onKeyDown={(event) => {
                  const next = nextTabIndex(event, i, methods.length);
                  if (next === undefined) return;
                  setSelected(next);
                  document.getElementById(id + next).focus();
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : <span className="muted">Add a payment method to show it on the website.</span>}
        <select aria-label="Add payment method" value="" disabled={methods.length >= MAX_PAYMENTS} onChange={(e) => add(e.target.value)}>
          <option disabled value="">{methods.length >= MAX_PAYMENTS ? "10 methods added" : "+ Add method"}</option>
          {Object.entries(PAYMENT_TYPES).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
        </select>
      </div>
      {methods.map((item, i) => {
        const key = keys.current[i];
        return (
          <div key={key} role="tabpanel" id={id + i + "-panel"} aria-labelledby={id + i} hidden={selected !== i}>
            <div className="payment-fields">
              {paymentFields(item.kind, mailingAddress).map((fields) => (
                <FieldList key={fields[0].name} fields={fields} values={item} onChange={(next) => update(key, item, next)} />
              ))}
            </div>
          </div>
        );
      })}
      {methods.length > 0 && (
        <div className="payment-order">
          <span>Website order {selected + 1} of {methods.length}</span>
          <button className="icon-btn" aria-label="Move earlier" title="Move earlier" disabled={!selected} onClick={() => move(-1)}>←</button>
          <button className="icon-btn" aria-label="Move later" title="Move later" disabled={selected === methods.length - 1} onClick={() => move(1)}>→</button>
          <IconButton icon="trash" label="Remove method" className="danger outline" onClick={remove} />
        </div>
      )}
    </div>
  );
}

// Store items (the Store block; buyers sign in and pay online). Prices are
// whole cents; `price_text` keeps what's typed until it's a valid amount.
const MAX_STORE_ITEMS = 30;
const STORE_FIELDS = [
  { name: "name", label: "Item", type: "text", half: true, placeholder: "e.g. Team T-shirt" },
  { name: "price_text", label: "Price", type: "text", half: true, placeholder: "25" },
  { name: "on", label: "For sale", type: "select", half: true, options: [["on", "Yes: on the website"], ["", "No: hidden"]] },
  { name: "image", label: "Picture (optional)", type: "image", half: true },
  { name: "description", label: "Description (optional)", type: "textarea", rows: 2 },
];

function StoreItems({ items, onChange }) {
  const keys = useRef(items.map((_, i) => i));
  const nextKey = useRef(items.length);
  const latest = useRef(items);
  latest.current = items;
  function update(key, before, after) {
    const index = keys.current.indexOf(key);
    if (index < 0) return;
    const patch = Object.fromEntries(Object.entries(after).filter(([k, v]) => before[k] !== v));
    if ("price_text" in patch) {
      try {
        patch.price_cents = toCents(patch.price_text, "Price");
      } catch {
        patch.price_cents = 0;
      }
    }
    onChange(latest.current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }
  function add() {
    keys.current.push(nextKey.current++);
    onChange([...items, { name: "", price_cents: 0, price_text: "", description: "", image: "", on: "on" }]);
  }
  function remove(index) {
    keys.current.splice(index, 1);
    onChange(items.filter((_, i) => i !== index));
  }
  return (
    <div className="store-items">
      <p className="muted">
        Add a Store block to a page to sell these. Buyers sign in (any email), pay online and get a receipt; orders show in Billing as store sales.
        Online payments are in test mode until Stripe is connected.
      </p>
      {items.map((item, i) => {
        const key = keys.current[i];
        const values = { ...item, price_text: item.price_text ?? toDollars(item.price_cents) };
        return (
          <div key={key} className="store-item-edit">
            <FieldList fields={STORE_FIELDS} values={values} onChange={(next) => update(key, values, next)} />
            <IconButton icon="trash" label="Remove item" className="danger outline" onClick={() => remove(i)} />
          </div>
        );
      })}
      <button className="btn" disabled={items.length >= MAX_STORE_ITEMS} onClick={add}>
        {items.length >= MAX_STORE_ITEMS ? `${MAX_STORE_ITEMS} items added` : "+ Add item"}
      </button>
    </div>
  );
}

function nextTabIndex(event, index, count) {
  const next = {
    ArrowLeft: (index + count - 1) % count,
    ArrowRight: (index + 1) % count,
    Home: 0,
    End: count - 1,
  }[event.key];
  if (next !== undefined) event.preventDefault();
  return next;
}

// Each Club Info setting's label, by key (also Help's Website tags).
export const CLUB_INFO_LABELS = Object.fromEntries([["name", "Club name"], ...[...INFO_FIELDS, ...LEGAL_FIELDS].map((f) => [f.name, f.label])]);

const TABS = {
  overview: "Overview",
  links: "Website & social",
  payments: "Payments",
  store: "Store",
  policies: "Policies",
};
const TAB_KEYS = Object.keys(TABS);
const PROFILE_FIELDS = [
  { name: "name", label: "Club name", type: "text", half: true },
  { name: "timezone", label: "Club time zone", type: "select", options: CLUB_TIME_ZONES, half: true },
  { name: "description", half: true, label: "Club description", type: "textarea", rows: 4, hint: "Used by search engines and link previews." },
  {
    name: "logo",
    half: true,
    label: "Club icon",
    type: "image",
    hint: "Shown beside the club name and as the browser-tab icon. A square image works best.",
  },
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
    options: [["", "No"], ["on", "Yes: a registered non-profit, e.g. 501(c)(3)"]],
    hint: "Lets programs ask families for an optional donation when they pay at registration.",
  },
  { name: "ein", label: "EIN (tax ID)", type: "text", half: true, placeholder: "12-3456789", showIf: (v) => v.nonprofit === "on", hint: "Optional. For donation receipts." },
  {
    name: "file_retention_days",
    label: "Keep deleted files",
    type: "select",
    half: true,
    options: [["", "Forever"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["1095", "3 years"], ["2555", "7 years"]],
    hint: "Player and family files you delete stay restorable this long, then are erased for good. The file log stays.",
  },
];
// Visitor analytics on the published site only (never the preview). The
// cookie policy lists whichever are on.
const ANALYTICS_FIELDS = [
  { name: "analytics_ga", label: "Google Analytics measurement ID", type: "text", half: true, placeholder: "G-XXXXXXXXXX",
    hint: "From Google Analytics: Admin › Data streams. Blank = off." },
  { name: "analytics_pixel", label: "Meta Pixel ID", type: "text", half: true, placeholder: "123456789012345",
    hint: "From Meta Events Manager. Blank = off." },
];
const BLANK_INFO = Object.fromEntries([...CLUB_INFO_KEYS, "sport", "nonprofit", "ein", "file_retention_days", "analytics_ga", "analytics_pixel"].map((k) => [k, ""]));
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
    <div className="delete-club">
      <h2>Delete this club</h2>
      <p className="muted">Removes its website, teams, families and records for everyone. It can't be undone.</p>
      <button type="button" className="btn btn-danger-outline" onClick={() => setAsking(true)}>Delete club</button>
      {asking && (
        <ConfirmModal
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
        />
      )}
    </div>
  );
}

// canEditPayments: admins only (where families send money).
export function ClubInfoSection({ site, onSaved, canEditPayments, canDelete = true }) {
  const id = useId();
  const header = useRef(null);
  const [tab, setTab] = useState("overview");

  function selectTab(key) {
    setTab(key);
    const scroller = header.current.closest(".club-section");
    if (scroller) scroller.scrollTop = 0;
  }

  function moveTab(event, key) {
    const next = TAB_KEYS[nextTabIndex(event, TAB_KEYS.indexOf(key), TAB_KEYS.length)];
    if (!next) return;
    selectTab(next);
    document.getElementById(id + next).focus();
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
    payments: JSON.stringify(values.payments || []) !== JSON.stringify(site.info?.payments || []),
    store: JSON.stringify(values.store || []) !== JSON.stringify(site.info?.store || []),
  };
  const changed = Object.values(changes).some(Boolean);

  // Merge only the changed field. An upload can finish after the user
  // has already edited another field or switched tabs.
  function edit(previous, next, update) {
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => previous[key] !== value));
    update((current) => ({ ...current, ...patch }));
    setMessage("");
  }

  const profile = { ...identity, timezone: values.timezone };
  function editProfile(next) {
    if (next.timezone !== profile.timezone) edit(values, { timezone: next.timezone }, setValues);
    else edit(profile, next, setIdentity);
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

  return (
    <div className="record-section club-info">
      <div className="club-info-header" ref={header}>
        <div className="dashboard-heading">
          <h1>Club Info</h1>
          <div className="club-info-actions">
            <span className="muted small" role="status">{changed ? "Unsaved changes" : message}</span>
            <button className="btn btn-primary" disabled={busy || !changed} onClick={() => save()}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
        </div>
        <div className="tabs" role="tablist" aria-label="Club information">
          {TAB_KEYS.map((key) => (
            <button
              key={key}
              id={id + key}
              role="tab"
              aria-selected={tab === key}
              aria-controls={id + key + "-panel"}
              tabIndex={tab === key ? 0 : -1}
              className={tab === key ? "active" : ""}
              onClick={() => selectTab(key)}
              onKeyDown={(event) => moveTab(event, key)}
            >
              {TABS[key]}
              {changes[key] && <span className="club-info-dot" aria-label="Unsaved changes" />}
            </button>
          ))}
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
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
      </div>
      {TAB_KEYS.map((key) => (
        <section key={key} role="tabpanel" id={id + key + "-panel"} aria-labelledby={id + key} hidden={tab !== key}>
          {key === "overview" && (
            <>
              <FieldList fields={PROFILE_FIELDS} values={profile} onChange={editProfile} />
              <h2>Contact details</h2>
              <div className="club-contact">
                <FieldList fields={CONTACT_FIELDS} values={values} onChange={editInfo} />
              </div>
              <h2>Organization</h2>
              <FieldList fields={ORGANIZATION_FIELDS} values={values} onChange={editInfo} />
              {canDelete && <DeleteClub site={site} />}
            </>
          )}
          {key === "links" && (
            <>
              <FieldList fields={WEBSITE_FIELDS} values={values} onChange={editInfo} />
              <h2>Visitor analytics</h2>
              <p className="muted small">
                Optional. Added to the published site only; the site's Cookie policy then says which are on. Some places require a cookie-consent banner for
                these: check with the club's advisor before turning them on.
              </p>
              <FieldList fields={ANALYTICS_FIELDS} values={values} onChange={editInfo} />
              <h2>Social accounts</h2>
              <p className="muted small">Enter an account name or paste a profile link. Leave unused accounts blank.</p>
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
            </>
          )}
          {key === "payments" && !canEditPayments && (
            <p className="muted">
              Only club admins change payment methods, since this is where families send money.{" "}
              {(values.payments || []).length
                ? `This club lists ${values.payments.length} payment method${values.payments.length === 1 ? "" : "s"}.`
                : "None are set up yet."}
            </p>
          )}
          {key === "payments" && canEditPayments && (
            <PaymentMethods
              methods={values.payments || []}
              mailingAddress={values.mailing_address}
              onChange={(payments) => editInfo({ payments })}
            />
          )}
          {key === "store" && !canEditPayments && (
            <p className="muted">Only club admins change the store, since it sets prices.</p>
          )}
          {key === "store" && canEditPayments && (
            <StoreItems items={values.store || []} onChange={(store) => editInfo({ store })} />
          )}
          {key === "policies" && (
            <>
              <p className="muted">
                Every page's footer links to Site Builder's privacy policy and cookie policy, which Site Builder writes and keeps up to date
                (the privacy policy lists the club's contact email and mailing address from Overview). Add your club's own terms here if you have
                any.
              </p>
              <FieldList fields={LEGAL_FIELDS} values={values} onChange={editInfo} />
            </>
          )}
        </section>
      ))}
      <p className="muted small">Saving updates the live website with changes from all tabs.</p>
    </div>
  );
}
