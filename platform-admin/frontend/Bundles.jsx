// COPY of frontend/src/components/platform/Bundles.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useEffect, useState } from "react";
import { againstBaseline, api, baseline, formatDate, perClub, priceLabel, toCents, toDollars, todayIso } from "../../frontend/src/common.js";
import { NoteIcon, RecordSection, some } from "../../frontend/src/components/ui.js";
import { PlanTags, SaleSwitch } from "./Shared.jsx";

// Platform › Bundles (the sites Lambda's /platform/plans; sites/plans.py):
// the preset bundles clubs buy, each beside what it would cost at default
// prices. A purchase keeps the bundle as it was; a change reaches a club when
// it renews, at the new price. One that was bought is disabled, never deleted.
const FORM_TABS = [["offer", "Price and sale"], ["includes", "What's included"]];
function bundleFields(meta) {
  return [
    { name: "name", label: "Name", type: "text", half: true, placeholder: "e.g. Club Pro" },
    { name: "price", label: "Price a year ($)", type: "text", half: true, placeholder: "500",
      hint: "For a range of clubs (Fewest clubs set): per club. Otherwise: for the whole bundle." },
    { name: "description", label: "Description (buyers see it)", type: "textarea", rows: 2 },
    { name: "active", label: "Status", type: "select", half: true, options: [["on", "Enabled"], ["", "Disabled"]],
      hint: "Disabled: not offered to buyers. Clubs on it keep it until they renew, on another bundle." },
    { name: "max_sold", label: "How many to sell", type: "number", half: true, min: 0, placeholder: "No limit",
      hint: "Once this many are bought it shows as sold out. Renewing doesn't use one up, and clubs already on it can still renew on it. A refund gives one back. Empty: no limit." },
    { name: "starts", label: "On sale from", type: "date", half: true, hint: "Empty: from now. Pacific time." },
    { name: "ends", label: "On sale until", type: "date", half: true, hint: "Empty: no end. The last day is included. Clubs on it renew on another bundle after it." },
    { name: "approval", label: "Needs approval", type: "select", half: true, options: [["", "No: buyers pay by card"], ["on", "Yes: you approve first"]],
      hint: "Yes: a purchase waits in Purchases before anything is charged. Approve it and they pay by card, or mark it paid by check or cash." },
    { name: "clubs", label: "Clubs it covers (most)", type: "number", half: true, min: 1, max: 50, placeholder: "1",
      hint: "How many clubs one purchase covers. More than 1: the buyer sets up the rest in My Clubs, and they renew together." },
    { name: "clubs_min", label: "Fewest clubs", type: "number", half: true, min: 1, max: 49, placeholder: "Empty: exactly that many",
      hint: "Set it, and the buyer picks how many clubs (fewest to most) at checkout and at each renewal. The price is per club.",
      showIf: (v) => Number(v.clubs) > 1 },
    { tab: "includes", name: "site_builder", label: "Website", type: "checkbox", half: true, text: "Web Builder (a public website)" },
    { tab: "includes", name: "store", label: "Store", type: "checkbox", half: true, text: "Sell items on the website" },
    { tab: "includes", name: "albums", label: "Photo albums", type: "checkbox", half: true, text: "Website and team albums" },
    { tab: "includes", name: "storage_gb", label: "Album space (GB)", type: "number", half: true, min: 0, placeholder: "No limit",
      hint: "Website and team albums together. Empty: no limit.", showIf: (v) => v.albums },
    { tab: "includes", name: "families", label: "Families", type: "number", half: true, min: 0, placeholder: "No limit", hint: "Only approved families with sign-in access and at least one child count. Leave blank for no limit." },
    { tab: "includes", name: "own_domain", label: "Own domain", type: "select", half: true, options: Object.entries(meta?.own_domain_choices || { "": "No" }),
      hint: "The website on the club's own domain instead of <address>.team-manager.us: one it owns, one we register (the yearly fee is in the price), or the buyer picks." },
    ...(Object.keys(meta?.integrations || {}).length ? [{ tab: "includes", name: "integrations", label: "Integrations (coming soon)", type: "checklist",
      options: Object.entries(meta.integrations), hint: "Recorded on the bundle now; each works once it's built." }] : []),
  ];
}
const countText = (n) => (Number(n) ? String(n) : "");
const bundleToForm = (p) => ({ ...p, ...p.limits, price: toDollars(p.price_cents), active: p.active ? "on" : "", approval: p.approval ? "on" : "", max_sold: countText(p.max_sold),
  families: countText(p.limits?.families), storage_gb: countText(p.limits?.storage_gb), clubs: String(p.limits?.clubs || 1), clubs_min: countText(p.limits?.clubs_min),
  own_domain: typeof p.limits?.own_domain === "string" ? p.limits.own_domain : "" });
const limitsOf = (v) => ({ site_builder: v.site_builder === true, families: v.families || "0", store: v.store === true,
  albums: v.albums === true, storage_gb: v.albums ? v.storage_gb || "0" : "0", integrations: v.integrations || [], clubs: v.clubs || "1",
  clubs_min: Number(v.clubs) > 1 ? v.clubs_min || "0" : "0", own_domain: v.own_domain || "" });
const bundleBody = (v) => ({ name: v.name, description: v.description, price_cents: toCents(v.price, "Price"), active: v.active === "on", approval: v.approval === "on",
  starts: v.starts || "", ends: v.ends || "", max_sold: v.max_sold || "0", limits: limitsOf(v) });

// [short state, its dates for the tooltip]: "On sale", "Sold out", "Upcoming", "Ended", "Disabled".
function saleState(p) {
  const until = p.ends ? `Until ${formatDate(p.ends)}` : "";
  if (!p.active) return ["Disabled", ""];
  if (p.sold_out) return ["Sold out", until];
  if (p.on_sale) return ["On sale", until];
  return p.starts && p.starts > todayIso() ? ["Upcoming", `Starts ${formatDate(p.starts)}`] : ["Ended", until];
}


// The form's price against default prices, as it's filled in.
function Comparison({ values, prices, integrations }) {
  const plan = { limits: limitsOf(values) };
  const base = baseline(plan, prices, integrations);
  let price = 0;
  try {
    price = toCents(values.price, "Price");
  } catch {
    price = 0; // half typed
  }
  return (
    <section className="price-compare" aria-label="Against default prices">
      <h3>At default prices{perClub(plan) ? ", per club" : ""}</h3>
      <dl>
        {base.lines.map((line) => <div key={line.key}><dt>{line.label}</dt><dd>{priceLabel(line.cents)}</dd></div>)}
        {base.clubs > 1 ? <div><dt>× {base.clubs} clubs</dt><dd>{priceLabel(base.cents)}</dd></div> : null}
        <div className="price-compare-total"><dt>Default price a year</dt><dd>{priceLabel(base.cents)}</dd></div>
        <div className="price-compare-total"><dt>This bundle</dt><dd>{price ? priceLabel(price) : "—"}</dd></div>
      </dl>
      {price && base.cents ? <p className="small">{againstBaseline(price, base.cents)}</p> : null}
      {base.missing.length ? <p className="muted small">No default price, so not counted: {base.missing.map((m) => m.label.toLowerCase()).join(", ")}.</p> : null}
    </section>
  );
}

export default function Bundles({ shared, band, words, setError, goPrices }) {
  const [data, setData] = useState(null);
  const load = () => api.getPlatformPlans().then(setData, (e) => setError(e.message));
  useEffect(() => {
    api.getPlatformPlans().then(setData, (e) => setError(e.message));
  }, [setError]);
  const all = data?.plans || [];
  const plans = all.filter((p) => !words || [p.name, p.description].join(" ").toLowerCase().includes(words));
  const onSale = all.filter((p) => p.on_sale).length;
  async function save(values, plan) {
    const saved = await api.savePlan(bundleBody(values), plan?.plan_id);
    setData((d) => ({ ...d, plans: plan ? d.plans.map((p) => (p.plan_id === saved.plan_id ? { ...p, ...saved } : p)) : [...d.plans, saved] }));
    void load(); // on sale, sold: the list works them out
  }
  async function set(plan, active) {
    await api.savePlan({ active }, plan.plan_id);
    await load();
  }
  // Dragging a row puts it where it was dropped: buyers see them in this order.
  async function move(dragged, target) {
    const list = all.filter((p) => p !== dragged);
    list.splice(list.indexOf(target) + (all.indexOf(dragged) < all.indexOf(target) ? 1 : 0), 0, dragged);
    setData((d) => ({ ...d, plans: list }));
    try {
      setData(await api.orderPlans(list.map((p) => p.plan_id)));
    } catch (e) {
      setError(e.message);
      void load();
    }
  }
  const defaults = data?.defaults || {};
  const note = !data ? "Loading…" : `${onSale ? `${some(onSale, "preset bundle")} on sale` : "No preset bundle on sale"}.${
    onSale || data.has_prices ? "" : " Nothing is sold, so anyone can set up a club free."}`;
  const lastOne = (p) => p.on_sale && onSale === 1 && !data.has_prices;
  return (
    <RecordSection
      {...shared}
      canAdd={!!data}
      canEdit={() => true}
      title="Bundles"
      intro="Preset bundles, in the order buyers see them (drag ☰ to reorder). A club gets its bundle's limits when it pays; changing one reaches its clubs when they renew, at the new price."
      band={band(note)}
      listTitle="Preset bundles"
      addLabel="Bundle"
      items={plans}
      rowKey={(p) => p.plan_id}
      // Not while a search hides some.
      onMove={words ? undefined : move}
      rowClass={(p) => (p.active ? "" : "past")}
      rowOpens
      emptyText={!data ? "Loading…" : words ? "No bundles match." : "No preset bundles yet. Add one to sell clubs on it."}
      fields={() => bundleFields(data).map((f) => ({ tab: "offer", ...f }))}
      formTabs={() => FORM_TABS}
      formNote={(values) => <Comparison values={values} prices={data.prices || {}} integrations={data.integrations} />}
      newRecord={{ name: "", price: "", active: "on", approval: "", starts: "", ends: "", max_sold: "", description: "", ...defaults, families: "", storage_gb: "",
        integrations: [], clubs: "1", clubs_min: "", own_domain: "" }}
      toForm={(p) => (p.plan_id ? bundleToForm(p) : p)}
      onSave={save}
      footer={data ? (
        <p className="muted small platform-foot">
          Pick and choose{data.custom_sold ? ` (sold ${data.custom_sold})` : ""} always requires approval before payment.{" "}
          <button type="button" className="link-button" onClick={goPrices}>Default prices</button>
        </p>
      ) : null}
      columns={[
        { label: "Bundle", lead: true, render: (p) => (
          <span className="plan-name">
            <span className="game-name"><strong>{p.name}</strong>{p.description ? <NoteIcon text={p.description} /> : null}</span>
            {p.approval ? <span className="pill pill-warn" title="Purchases wait for your approval">Approval</span> : null}
          </span>
        ) },
        { label: "Price", num: true, render: (p) => `${priceLabel(Number(p.price_cents))}${perClub(p) ? "/club" : ""}` },
        { label: "Discount", num: true, hint: "Against the sum of its options at default prices.", render: (p) => {
          const base = baseline(p, data.prices || {}, data.integrations);
          if (!base.cents) return <span className="muted">—</span>;
          const off = Math.round(((base.cents - Number(p.price_cents)) / base.cents) * 100);
          return <span className={off > 0 ? "price-less" : "muted"} title={`Default prices: ${priceLabel(base.cents)}. ${againstBaseline(Number(p.price_cents), base.cents)}${base.missing.length ? `. Not counted: ${base.missing.map((m) => m.label.toLowerCase()).join(", ")}` : ""}`}>
            {off > 0 ? `${off}%` : off < 0 ? `+${-off}%` : "0%"}</span>;
        } },
        { label: "Includes", render: (p) => <PlanTags limits={p.limits} integrations={data?.integrations} /> },
        { label: "Sold", num: true, named: true, render: (p) => (p.max_sold ? `${p.taken || 0} of ${p.max_sold}` : String(p.taken || 0)) },
        { label: "Status", render: (p) => {
          const [state, when] = saleState(p);
          return <span className={p.on_sale ? "pill pill-live" : p.active && p.sold_out ? "pill pill-warn" : "pill"} title={when || undefined}>{state}</span>;
        } },
      ]}
      rowActions={(p) => <SaleSwitch name={p.name} active={p.active} onSet={(active) => set(p, active)}
        disabling={`Buyers won't see it. Clubs already on it keep everything until they renew, and pick another bundle then.${
          lastOne(p) ? " It's the last one on sale: with nothing sold, anyone can set up a club free." : ""}`} />}
      // One never bought can go; one that was is disabled instead.
      canDelete={(p) => !p.sold}
      deleteMessage={(p) => `${p.name} was never bought. Deleting it can't be undone.`}
      onDelete={async (p) => {
        await api.deletePlan(p.plan_id);
        setData((d) => ({ ...d, plans: d.plans.filter((x) => x.plan_id !== p.plan_id) }));
      }}
    />
  );
}
