import { useEffect, useState } from "react";
import { CUSTOM_PLAN, api, dateRange, toCents, toDollars } from "../../common.js";
import { NoteIcon, RecordSection, some, usePages } from "../ui.js";
import { SaleSwitch } from "./Shared.jsx";
import { codeOff } from "./platform.js";

// Platform › Discount codes (sites/codes.py): typed at checkout, for one
// customer or anyone, between two dates and for so many uses, on bundles,
// add-ons or both.
const APPLIES = [["all", "Bundles and extra items"], ["both", "Bundles: new clubs and renewals"], ["club", "Bundles: new clubs only"], ["year", "Bundles: renewals only"], ["addon", "Extra items only"]];
const forBundles = (v) => v.applies !== "addon";
const forAddons = (v) => v.applies === "addon" || v.applies === "all";

function codeFields(record, plans, addons) {
  return [
    ...(record ? [] : [{ name: "code", label: "Code", type: "text", half: true, placeholder: "e.g. SPRING20", hint: "3-30 letters, numbers and dashes. Can't be changed later." }]),
    { name: "who", label: "Who can use it", type: "select", half: true, options: [["one", "One customer"], ["any", "Anyone with the code"]] },
    { name: "email", label: "Their email", type: "text", half: true, hint: "They have to be signed in with it.", showIf: (v) => v.who === "one" },
    { name: "kind", label: "Discount", type: "select", half: true, options: [["percent", "Percent off"], ["amount", "Amount off"]] },
    { name: "percent", label: "Percent off", type: "number", half: true, min: 1, max: 100, showIf: (v) => v.kind === "percent",
      hint: "100: nothing to pay, and no card is asked for. The club still gets its bundle's limits and a year that ends." },
    { name: "amount", label: "Amount off ($)", type: "text", half: true, placeholder: "100", showIf: (v) => v.kind === "amount" },
    { name: "starts", label: "First day", type: "date", half: true },
    { name: "ends", label: "Last day", type: "date", half: true, hint: "Both days included (Pacific time)." },
    { name: "max_uses", label: "Times it can be used", type: "number", half: true, min: 0, max: 1000,
      hint: "In total, counted when a purchase is paid. A code for anyone needs a number; for one customer, 0 is no limit." },
    { name: "active", label: "Status", type: "select", half: true, options: [["on", "Enabled"], ["", "Disabled"]] },
    { name: "applies", label: "Works on", type: "select", options: APPLIES },
    { name: "plan_ids", label: "Which bundles", type: "checklist", options: [...plans.map((p) => [p.plan_id, p.name]), [CUSTOM_PLAN, "Pick and choose"]],
      hint: "None ticked: any bundle.", showIf: forBundles },
    { name: "addon_ids", label: "Which extra items", type: "checklist", options: addons.map((a) => [a.addon_id, a.name]), emptyText: "None priced in Default prices.",
      hint: "None ticked: any add-on.", showIf: forAddons },
    { name: "note", label: "Note (only you see it)", type: "text" },
  ];
}
const codeToForm = (c) => ({ ...c, who: c.email ? "one" : "any", percent: c.percent ? String(c.percent) : "", amount: toDollars(c.amount_cents), active: c.active ? "on" : "",
  max_uses: String(c.max_uses ?? 1), plan_ids: c.plan_ids || [], addon_ids: c.addon_ids || [] });
function codeBody(v) {
  if (v.who === "one" && !v.email?.trim()) throw new Error("Enter their email, or choose Anyone with the code.");
  if (v.kind === "percent" && !(Number(v.percent) >= 1 && Number(v.percent) <= 100)) throw new Error("Percent off: 1 to 100.");
  return {
    code: v.code, email: v.who === "one" ? v.email : "", kind: v.kind, starts: v.starts, ends: v.ends, applies: v.applies,
    plan_ids: forBundles(v) ? v.plan_ids || [] : [], addon_ids: forAddons(v) ? v.addon_ids || [] : [],
    max_uses: Number(v.max_uses || 0), active: v.active === "on", note: v.note,
    ...(v.kind === "percent" ? { percent: Number(v.percent) } : { amount_cents: toCents(v.amount, "Amount off") }),
  };
}

export default function Codes({ shared, band, words, setError }) {
  const [codes, setCodes] = useState(null);
  const [plans, setPlans] = useState([]);
  const [addons, setAddons] = useState([]);
  useEffect(() => {
    api.getPlatformCodes().then((d) => setCodes(d.codes), (e) => setError(e.message));
    api.getPlatformPlans().then((d) => setPlans(d.plans), (e) => setError(e.message));
    api.getPlatformAddons().then((d) => setAddons(d.addons), (e) => setError(e.message));
  }, [setError]);
  const shown = (codes || []).filter((c) => !words || [c.code, c.email || "anyone", c.note].join(" ").toLowerCase().includes(words));
  const [rows, pager] = usePages(shown, words, 25);
  const names = Object.fromEntries([[CUSTOM_PLAN, "Pick and choose"], ...plans.map((p) => [p.plan_id, p.name]), ...addons.map((a) => [a.addon_id, a.name])]);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const usedUp = (c) => c.max_uses > 0 && c.uses >= c.max_uses;
  function state(c) {
    if (!c.active) return "Disabled";
    if (usedUp(c)) return "Used up";
    if (today < c.starts) return "Not started";
    return today > c.ends ? "Ended" : "Usable";
  }
  const live = (c) => state(c) === "Usable";
  const keep = (saved) => setCodes((all) => (all.some((c) => c.code === saved.code) ? all.map((c) => (c.code === saved.code ? saved : c)) : [saved, ...all]));
  const worksOn = (c) => [(APPLIES.find(([k]) => k === c.applies) || APPLIES[1])[1], [...(c.plan_ids || []), ...(c.addon_ids || [])].map((id) => names[id] || "one no longer listed").join(", ")].filter(Boolean).join(" · ");
  return (
    <RecordSection
      {...shared}
      canAdd={!!codes}
      canEdit={() => true}
      rowOpens
      title="Discount codes"
      intro="Money off a bundle or an add-on, typed at checkout. For one customer or anyone, always between two dates. Codes are disabled, never deleted: purchases name them."
      band={band(codes ? `${some(codes.filter(live).length, "code")} usable today.` : "Loading…")}
      listTitle="Discount codes"
      addLabel="Code"
      items={rows}
      footer={pager}
      rowKey={(c) => c.code}
      rowClass={(c) => (live(c) ? "" : "past")}
      emptyText={!codes ? "Loading…" : words ? "No codes match." : "No codes yet."}
      fields={(record) => codeFields(record, plans, addons)}
      newRecord={{ code: "", who: "one", email: "", kind: "percent", percent: "", amount: "", starts: today, ends: today, applies: "all", max_uses: "1",
        plan_ids: [], addon_ids: [], active: "on", note: "" }}
      toForm={(c) => (c.created_at ? codeToForm(c) : c)}
      onSave={async (values, code) => keep(await api.saveCode(codeBody(values), code?.code))}
      columns={[
        { label: "Code", lead: true, render: (c) => <span className="game-name"><strong>{c.code}</strong>{c.note ? <NoteIcon text={c.note} /> : null}</span> },
        { label: "For", render: (c) => (c.email ? <span className="clip">{c.email}</span> : "Anyone") },
        { label: "Discount", render: (c) => <span className="one-line">{codeOff(c)}</span> },
        { label: "Dates", render: (c) => <span className="one-line">{dateRange(c.starts, c.ends)}</span> },
        { label: "Works on", render: (c) => <span className="clip">{worksOn(c)}</span> },
        { label: "Used", num: true, named: true, render: (c) => (c.max_uses ? `${c.uses || 0} of ${c.max_uses}` : String(c.uses || 0)) },
        { label: "Status", render: (c) => <span className={live(c) ? "pill pill-live" : "pill"}>{state(c)}</span> },
      ]}
      rowActions={(c) => <SaleSwitch name={c.code} active={c.active} onSet={async (active) => keep(await api.saveCode({ active }, c.code))}
        disabling="Nobody can use it until you enable it again. Purchases already made keep their discount." />}
    />
  );
}
