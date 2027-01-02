// COPY of frontend/src/components/MyClubs.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (club-manager/architecture.md).
import { useCallback, useEffect, useState } from "react";
import { CLUB_STATUS, CUSTOM_PLAN, ENTITY_KINDS, MY_CLUBS, addonBought, addsText, api, byUrgency, clubsRange, customPlan, customPrice, dollars, formatDate, offerText, perClub, planTotal, priceLabel, renewalAddons, soldOut, startCustom } from "../../frontend/src/common.js";
import { BandTabs, DateCell, IconButton, Modal, RecordSection, ScreenBar, rememberClub, some, usePages } from "../../frontend/src/components/ui.js";
import { ReceiptModal, TestCardForm } from "../../team-manager/club-operations/frontend/Billing.jsx";
import { BundleCards, CheckoutCode, OptionPicker, WayTabs } from "./BuyParts.jsx";
import ManagedClub, { BuyAddon, DomainItem } from "./ManagedClub.jsx";
import { ClubForm } from "../../frontend/src/components/Dashboard.jsx";
import { EntityManagers, EntityPicker } from "../../common/frontend/EntityManagers.jsx";
import { entityBody, entityReady, firstEntity } from "../../common/frontend/entities.js";
import { PlanTags } from "../../common/frontend/plans.jsx";

const HTTPS_PREFIX_RE = /^https:\/\//;
const TRAILING_SLASH_RE = /\/$/;
const localDay = (ms) => new Date(Number(ms)).toLocaleDateString("en-CA");
const KIND_TEXT = { club: "New club, first year", year: "Another year" };
function kindText(p) {
  if (p.kind === "more") return `${p.add_clubs} more clubs, rest of the year`;
  if (p.kind === "change") return `Plan change${p.from_plan?.name ? ` from ${p.from_plan.name}` : ""}, rest of the year`;
  if (p.kind === "addon") return `${addonBought(p)}, rest of the year`;
  return KIND_TEXT[p.kind] || "Another year";
}
const boughtText = (p) => `${kindText(p)}${
  p.clubs > 1 ? ` · ${p.clubs} clubs` : ""}${p.plan?.name ? ` (${p.plan.name})` : ""}`;
const go = (hash) => { window.location.hash = hash; };

// 100% off: nothing to pay, so no card.
// Stripe Checkout: the card is typed on Stripe's page. Paying here opens
// it (the same one again until it's paid or expires); Stripe sends the buyer
// back to this checkout, which shows the purchase paid once Stripe says so.
function HostedCheckout({ amount, onStart }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    setBusy(true);
    setError("");
    try {
      const started = await onStart();
      if (started.checkout_url) window.location.assign(started.checkout_url);
      else setBusy(false);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <>
      <p>Pay {dollars(amount)} by credit or debit card on Stripe's secure page.</p>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <div className="billing-checkout-actions">
        <a className="btn" href={MY_CLUBS}>Cancel</a>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={start}>{busy ? "Opening…" : "Continue to payment"}</button>
      </div>
    </>
  );
}

function FreeCheckout({ onFinish }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function finish() {
    setBusy(true);
    setError("");
    try {
      await onFinish();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <>
      <p>Your code covers all of it, so there's nothing to pay.</p>
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      <div className="billing-checkout-actions">
        <a className="btn" href={MY_CLUBS}>Cancel</a>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={finish}>{busy ? "Finishing…" : "Finish"}</button>
      </div>
    </>
  );
}

// The checkout for a club: the practice one until Stripe (payments.py).
function Checkout({ purchaseId }) {
  const [purchase, setPurchase] = useState(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const check = useCallback(async () => {
    setChecking(true);
    setError("");
    try {
      setPurchase(await api.getPurchase(purchaseId));
    } catch (e) {
      setError(e.message === "not found" ? "This checkout isn't yours, or doesn't exist." : e.message);
    } finally {
      setChecking(false);
    }
  }, [purchaseId]);
  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    if (purchase?.status !== "pending" || checking) return;
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check, checking, purchase?.status]);
  const paid = purchase?.status === "paid";
  useEffect(() => {
    if (paid) window.location.replace(`${MY_CLUBS}/paid/${purchaseId}`);
  }, [paid, purchaseId]);
  if (error) return <div className="empty-state"><p>{error}</p><a className="btn" href={MY_CLUBS}>My Clubs</a></div>;
  if (!purchase || paid) return <p className="muted">Loading…</p>;
  if (purchase.status === "declined") {
    return (
      <div className="empty-state">
        <p>Team Manager didn't approve {purchase.club}. {purchase.decline?.reason}</p>
        <a className="btn" href={MY_CLUBS}>Back to My Clubs</a>
      </div>
    );
  }
  const pending = purchase.status === "pending";
  const free = !Number(purchase.amount_cents);
  return (
    <div className="record-section billing-checkout">
      {purchase.online?.test_mode && !free ? (
        <p className="billing-test-banner"><strong>Test mode.</strong> {purchase.online.hosted
          ? "Stripe test mode: no money moves. Use Stripe's test card 4242 4242 4242 4242."
          : "This is a practice checkout: no money moves. Never enter a real card number."}</p>
      ) : null}
      <h1>{pending ? "Awaiting approval" : "Pay Team Manager"}</h1>
      <p className="muted">{purchase.club} (/{purchase.slug}/) · {boughtText(purchase)}</p>
      {purchase.kind !== "addon" && purchase.plan?.limits ? <PlanTags limits={purchase.plan.limits} /> : null}
      <p className="billing-checkout-amount">{pending ? "Requested total " : ""}{dollars(purchase.amount_cents)}</p>
      {purchase.status === "open" && purchase.code_on ? <CheckoutCode purchase={purchase} onApplied={setPurchase} />
        : purchase.discount ? <p className="muted small">{dollars(purchase.discount.list_cents)} less {dollars(purchase.discount.cents)} (code {purchase.discount.code})</p> : null}
      {pending ? (
        <>
          <p>Your request is with a Platform Admin. Nothing has been charged.</p>
          <p>After approval, select <strong>Check status</strong> here to continue or <strong>Pay now</strong> in My Clubs.</p>
          <div className="billing-checkout-actions">
            <a className="btn" href={MY_CLUBS}>My Clubs</a>
            <button type="button" className="btn btn-primary" disabled={checking} onClick={check}>{checking ? "Checking…" : "Check status"}</button>
          </div>
        </>
      ) : purchase.status === "open" && free ? <FreeCheckout onFinish={async () => setPurchase(await api.payPurchase(purchaseId, ""))} />
        : purchase.status === "open" && purchase.online?.hosted ? (
          <HostedCheckout amount={purchase.amount_cents} onStart={async () => {
            const started = await api.payPurchase(purchaseId, "");
            if (!started.checkout_url) setPurchase(started);
            return started;
          }} />
        ) : purchase.status === "open" ? (
        <TestCardForm amount={purchase.amount_cents} online={purchase.online} backHash={MY_CLUBS}
          onPay={async (card) => setPurchase(await api.payPurchase(purchaseId, card))} />
      ) : (
        <>
          <p className="error-text">This checkout expired. Start again.</p>
          <a className="btn" href={MY_CLUBS}>Back to My Clubs</a>
        </>
      )}
    </div>
  );
}

// How many clubs, for a plan priced per club: its range (and never fewer
// than `atLeast`, the clubs already set up). Nothing for other plans.
function ClubCount({ plan, value, onChange, atLeast = 0 }) {
  if (!perClub(plan)) return null;
  const [fewest, most] = clubsRange(plan);
  const low = Math.max(fewest, atLeast);
  return (
    <label className="field">
      <span>How many clubs ({low}–{most})</span>
      <input type="number" min={low} max={most} value={value} onChange={(e) => onChange(e.target.value)} />
      <small>{priceLabel(Number(plan.price_cents))} per club a year{Number(value) ? `: ${priceLabel(planTotal(plan, value))} for ${value}` : ""}.
        {atLeast > fewest ? ` ${atLeast} are set up, so at least ${atLeast}.` : ""}</small>
    </label>
  );
}
// The count to start with: as many as last time (or set up), within the range.
const startCount = (plan, club) => {
  const [fewest, most] = clubsRange(plan);
  return String(Math.min(most, Math.max(fewest, Number(club?.bundle_clubs) || 0, Number(club?.set_up) || 0)));
};
const countOk = (plan, clubs, atLeast = 0) => {
  const [fewest, most] = clubsRange(plan);
  const n = Number(clubs);
  return !perClub(plan) || (Number.isInteger(n) && n >= Math.max(fewest, atLeast) && n <= most);
};

// Another year: the club's bundle (today's price), another one on sale, or
// one put together from options.
function RenewModal({ club, plans, custom, onPay, onClose }) {
  // The club's bundle when still sold; the only one when there's one.
  const own = club.plan?.plan_id === CUSTOM_PLAN;
  const sold = (own ? custom : plans.some((p) => p.plan_id === club.plan?.plan_id)) ? club.plan.plan_id : "";
  const canPick = custom && !(club.set_up > 1); // pick and choose covers one club
  const current = sold || (plans.length === 1 && !canPick && !soldOut(plans[0]) ? plans[0].plan_id : "");
  const [planId, setPlanId] = useState(current || (canPick && !plans.length ? CUSTOM_PLAN : ""));
  const [options, setOptions] = useState(() => (custom ? startCustom(custom.prices, own ? club.plan.limits : null) : null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picking = planId === CUSTOM_PLAN && canPick;
  const plan = picking ? customPlan(options, custom) : plans.find((p) => p.plan_id === planId);
  const [clubs, setClubs] = useState(() => startCount(plan, club));
  const pick = (id) => { setPlanId(id); setClubs(startCount(plans.find((p) => p.plan_id === id), club)); };
  const ready = plan && countOk(plan, clubs, Number(club.set_up) || 0) && !(picking && customPrice(options, custom.prices).problem);
  // Its add-ons renew with the year, but not those the bundle picked covers (addons.renewal_lines).
  const lines = club.addon_lines ? renewalAddons(club.addon_lines, plan?.limits) : [];
  const addons = club.addon_lines ? lines.reduce((sum, line) => sum + Number(line.cents), 0) : Number(club.addons_cents) || 0;
  const covered = (club.addon_lines || []).filter((line) => !lines.includes(line));
  async function pay() {
    setBusy(true);
    setError("");
    try {
      await onPay({ site_id: club.site_id, plan_id: planId, ...(perClub(plan) ? { clubs: Number(clubs) } : {}), ...(picking ? { custom: plan.limits } : {}) });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal wide title={{ unpaid: `A bundle for ${club.name}`, no_year: `A year of ${club.name}` }[club.status] || `Another year of ${club.name}`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={pay}>{buyLabel(plan, planTotal(plan, clubs) + addons)}</button>
        </>
      }>
      {club.plan?.name && !sold ? <p className="muted">{own ? "Pick-and-choose bundles aren't" : `${club.plan.name} isn't`} sold any more: pick another bundle.</p> : null}
      {canPick && plans.length ? <WayTabs value={picking ? "custom" : "preset"} onChange={(way) => pick(way === "custom" ? CUSTOM_PLAN : own ? "" : current)}
          ways={[["preset", "Preset bundle", "Everything already chosen"], ["custom", "Pick and choose", "Only what the club needs"]]} /> : null}
      {picking ? <OptionPicker prices={custom.prices} value={options} onChange={setOptions} /> : <BundleCards plans={plans} value={planId} onChange={pick} current={club.plan?.plan_id} />}
      {addons ? <p className="muted small">Plus {priceLabel(addons)} a year for the club's add-ons, renewed with it{lines.length ? `: ${lines.map((line) => line.name).join(", ")}` : ""}.</p> : null}
      {plan && covered.length ? <p className="muted small">This bundle already covers {covered.map((line) => line.name).join(", ")}, so {covered.length > 1 ? "they aren't" : "it isn't"} renewed.</p> : null}
      <ClubCount plan={plan} value={clubs} onChange={setClubs} atLeast={Number(club.set_up) || 0} />
    </Modal>
  );
}

// What's sold: preset bundles, and pick and choose (`custom`).
function sale(data) {
  const plans = data?.plans || [];
  const custom = data?.custom || null;
  return { selling: plans.length > 0 || custom !== null, plans, custom, price: offerText(plans, data?.from_cents, custom) };
}

// A plan that needs approval waits for a Platform Admin before anything is paid.
function buyLabel(plan, cents) {
  if (!plan) return "Pick a bundle";
  return plan.approval ? `Ask for approval (${priceLabel(cents)})` : `Continue to pay ${priceLabel(cents)}`;
}
function buyNote(plan, cents) {
  if (!plan) return "You'll be its Club Manager and Admin.";
  const wait = plan.approval ? " A Platform Admin reviews your request first. After approval, choose Pay now in My Clubs." : "";
  return `${priceLabel(cents)} for a year.${wait} You'll be its Club Manager and Admin.`;
}

// Buying (#/manager/buy, or /buy/<site_id> to add to that club): three ways,
// decided 2026-12-30. A preset bundle or one put together from options makes
// a new club, named next; or something is added to a club they have.
function BuyPage({ data, sold, start, addTo }) {
  const { plans, custom } = sold;
  const clubs = data?.clubs || [];
  const ways = [
    ...(plans.length ? [["preset", "Preset bundle", "Everything already chosen, for a new club"]] : []),
    ...(custom ? [["custom", "Pick and choose", "Only what a new club needs"]] : []),
    ...(clubs.length ? [["addon", "Add to a club", "More for a club you already have"]] : []),
  ];
  const [way, setWay] = useState(addTo ? "addon" : "");
  const shown = way || ways[0]?.[0];
  const [planId, setPlanId] = useState(() => (plans.length === 1 && !soldOut(plans[0]) ? plans[0].plan_id : ""));
  const [options, setOptions] = useState(() => (custom ? startCustom(custom.prices) : null));
  const [naming, setNaming] = useState(false);
  const plan = shown === "custom" ? customPlan(options, custom) : plans.find((p) => p.plan_id === planId);
  const problem = shown === "custom" ? customPrice(options, custom.prices).problem : plan ? "" : "Pick a bundle to continue.";
  return (
    <div className="buy-page">
      <p><a href={MY_CLUBS}>‹ My Clubs</a></p>
      <h1>What would you like to buy?</h1>
      {ways.length > 1 ? <WayTabs ways={ways} value={shown} onChange={setWay} /> : null}
      {shown === "addon" ? <AddToClub clubs={clubs} first={addTo} start={start} /> : (
        <>
          {shown === "custom" ? <OptionPicker prices={custom.prices} value={options} onChange={setOptions} /> : <BundleCards plans={plans} value={planId} onChange={setPlanId} />}
          <div className="step-actions">
            <span className="muted small">{problem || "Next, enter the club's name and address."}</span>
            <button type="button" className="btn btn-primary btn-lg" disabled={Boolean(problem)} onClick={() => setNaming(true)}>Continue</button>
          </div>
        </>
      )}
      {naming && plan ? <NewClub plan={plan} kinds={data?.entity_kinds || ENTITY_KINDS} mine={data?.entities} start={start} onClose={() => setNaming(false)} /> : null}
    </div>
  );
}

// The new club: its name and address, who it belongs to, how many (a bundle
// priced per club). A discount code goes on the checkout page.
function NewClub({ plan, kinds, mine, start, onClose }) {
  const [entity, setEntity] = useState(() => firstEntity(mine));
  const [clubs, setClubs] = useState(String(clubsRange(plan)[0]));
  const cents = planTotal(plan, clubs);
  return (
    <ClubForm title={`New club: ${plan.name}`} submitLabel={buyLabel(plan, cents)} busyLabel={plan.approval ? "Sending…" : "Opening checkout…"} note={buyNote(plan, cents)}
      onSubmit={(body) => start({ ...body, plan_id: plan.plan_id, entity: entityBody(entity), ...(plan.plan_id === CUSTOM_PLAN ? { custom: plan.limits } : {}), ...(perClub(plan) ? { clubs: Number(clubs) } : {}) })}
      onClose={onClose} ready={entityReady(entity) && countOk(plan, clubs)}>
      <EntityPicker mine={mine} value={entity} onChange={setEntity} kinds={kinds} />
      <ClubCount plan={plan} value={clubs} onChange={setClubs} />
    </ClubForm>
  );
}

// Add-ons for a club they have: what's sold that would add something to it.
function AddToClub({ clubs, first, start }) {
  const [siteId, setSiteId] = useState(() => (clubs.some((c) => c.site_id === first) ? first : clubs[0].site_id));
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [buying, setBuying] = useState(null);
  useEffect(() => {
    let current = true;
    api.getManagedClub(siteId).then((d) => { if (current) setDetail(d); }, (e) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [siteId]);
  const club = clubs.find((c) => c.site_id === siteId);
  const ready = detail?.club.site_id === siteId ? detail : null;
  const labels = ready?.addon_adds;
  return (
    <>
      {clubs.length > 1 ? (
        <label className="field buy-club">
          <span>Club</span>
          <select value={siteId} onChange={(e) => { setError(""); setSiteId(e.target.value); }}>
            {clubs.map((c) => <option key={c.site_id} value={c.site_id}>{c.name}{c.plan?.name ? ` · ${c.plan.name}` : ""}</option>)}
          </select>
        </label>
      ) : null}
      {error ? <p className="error-text" role="alert">{error}</p> : null}
      {!ready && !error ? <p className="muted">Loading…</p> : null}
      {ready && !ready.buy.addons.length ? (
        <p className="empty-state">{club.paid_through && club.status !== "grace" && club.status !== "stopped"
          ? `Nothing to add: ${club.name}'s bundle already covers what's sold.` : `Add-ons go on a paid year. Renew ${club.name} in My Clubs first.`}</p>
      ) : null}
      {ready?.buy.addons.length ? (
        <div className="addon-list">
          {ready.buy.addons.map((a) => (a.domain || a.adds?.register_domain ? <DomainItem key={a.addon_id} addon={a} siteId={siteId} onPick={(pick) => setBuying({ ...a, pick })} /> : (
            <div key={a.addon_id} className="addon-item">
              <div><strong>{a.name}</strong><div className="small">{addsText(a.adds, labels)}</div>{a.description ? <div className="muted small">{a.description}</div> : null}</div>
              <div className="addon-price"><strong>{priceLabel(a.each_cents)}</strong><div className="muted small">to {formatDate(ready.renewal.paid_through)}, then {priceLabel(Number(a.price_cents))} a year</div></div>
              <button type="button" className="btn btn-primary" onClick={() => setBuying(a)}>Add</button>
            </div>
          )))}
        </div>
      ) : null}
      {buying ? <BuyAddon addon={buying} club={{ ...ready.club, paid_through: ready.renewal.paid_through }} labels={labels} onPay={start} onClose={() => setBuying(null)} /> : null}
    </>
  );
}

// Purchases on a plan that needs approval: waiting, or approved and not paid.
// Only the person who started a checkout can pay it; other Club Managers
// see who it's waiting for.
function WaitingNotice({ waiting, me }) {
  if (!waiting?.length) return null;
  return (
    <div className="billing-paid-banner" role="status">
      {waiting.map((w) => (
        <p key={w.purchase_id}>
          <strong>{w.club}</strong> ({w.plan?.name}, {dollars(w.amount_cents)}):{" "}
          {w.status === "pending" ? (
            <>Awaiting Platform Admin approval. Nothing has been charged.{" "}
              {w.email && w.email !== me ? `${w.email} can pay after approval.` : <a href={`${MY_CLUBS}/pay/${w.purchase_id}`}>View request</a>}
            </>
          ) : (
            w.email && w.email !== me ? `approved, waiting for ${w.email} to pay.` : <>approved. <a href={`${MY_CLUBS}/pay/${w.purchase_id}`}>Pay now</a></>
          )}
        </p>
      ))}
    </div>
  );
}

// Bundles bought (a plan covering several clubs): set up the rest, each with
// its own address, the bundle's plan and paid year.
function BundleNotice({ bundles, onSetUp, onAdd }) {
  const open = (bundles || []).filter((b) => b.used.length < b.clubs || b.room);
  if (!open.length) return null;
  return (
    <div className="billing-paid-banner" role="status">
      {open.map((b) => (
        <p key={b.purchase_id}>
          <strong>{b.plan} bundle</strong>: {b.used.length} of {b.clubs} clubs set up ({b.used.map((c) => c.name).join(", ")}).{" "}
          {b.used.length < b.clubs ? <button type="button" className="btn" onClick={() => onSetUp(b)}>Set up a club</button> : null}{" "}
          {b.room ? <button type="button" className="btn" onClick={() => onAdd(b)}>Add clubs</button> : null}
        </p>
      ))}
    </div>
  );
}

// More clubs for a bundle on a plan priced per club, for the rest of its year.
function AddClubs({ bundle, onPay, onClose }) {
  const [count, setCount] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const n = Number(count);
  const ok = Number.isInteger(n) && n >= 1 && n <= bundle.room;
  async function pay() {
    setBusy(true);
    setError("");
    try {
      await onPay({ site_id: bundle.site_id, add_clubs: n });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal title={`Add clubs to the ${bundle.plan} bundle`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !ok} onClick={pay}>{ok ? `Continue to pay ${priceLabel(bundle.add_each_cents * n)}` : "Pick how many"}</button>
        </>
      }>
      <label className="field">
        <span>More clubs (1–{bundle.room})</span>
        <input type="number" min={1} max={bundle.room} value={count} onChange={(e) => setCount(e.target.value)} />
        <small>{priceLabel(bundle.add_each_cents)} each for the rest of the year, through {formatDate(bundle.paid_through)}. They renew with the bundle.</small>
      </label>
    </Modal>
  );
}

// Another plan for the rest of the paid year (a bundle: all its clubs): the
// difference in price for the days left (purchases.py _change_quote).
function ChangePlan({ club, plans, onPay, onClose }) {
  const options = (club.changes || []).map((c) => ({ ...c, plan: plans.find((p) => p.plan_id === c.plan_id) })).filter((c) => c.plan);
  const [planId, setPlanId] = useState(options[0]?.plan_id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picked = options.find((o) => o.plan_id === planId);
  async function pay() {
    setBusy(true);
    setError("");
    try {
      await onPay({ site_id: club.site_id, change_plan: planId });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Modal wide title={`Change ${club.name}'s bundle`} onClose={onClose} busy={busy}
      footer={
        <>
          {error ? <span className="modal-footer-error" role="alert">{error}</span> : null}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !picked} onClick={pay}>{buyLabel(picked?.plan, picked?.cents)}</button>
        </>
      }>
      <p className="muted">
        On {club.plan?.name}, paid through {formatDate(club.paid_through)}. Move up now and pay the difference for the rest of
        the year{club.set_up > 1 ? `; all ${club.set_up} clubs of the bundle move together` : ""}. The paid-through date stays; it renews on the new bundle.
        A bundle that costs the same or less: pick it when you renew.
      </p>
      <BundleCards plans={options.map((o) => o.plan)} value={planId} onChange={setPlanId} />
      {picked ? (
        <p className="muted small">
          {priceLabel(picked.cents)} now, through {formatDate(club.paid_through)}{perClub(picked.plan) ? `, for ${picked.clubs} clubs` : ""}.
        </p>
      ) : null}
    </Modal>
  );
}

function PaidBanner({ purchase, onOpen }) {
  return (
    <div className="billing-paid-banner" role="status">
      {Number(purchase.amount_cents) ? "Payment received" : "Done, with nothing to pay"}{purchase.online?.test_mode && Number(purchase.amount_cents) ? " (test mode: no money moved)" : ""}.{" "}
      {{ more: `${purchase.add_clubs} more clubs for ${purchase.club}'s bundle: set them up below`,
        change: `${purchase.club} is on ${purchase.plan?.name}`,
        addon: `${addonBought(purchase)} added to ${purchase.club}` }[purchase.kind] || `${purchase.club} is yours`}
      {purchase.through ? ` through ${formatDate(purchase.through)}` : ""}.{" "}
      <button type="button" className="link-button" onClick={onOpen}>Open the club</button> <a href={MY_CLUBS}>Dismiss</a>
    </div>
  );
}

function clubsNote(clubs, selling, toPay, noPlan, notPaid) {
  if (!clubs.length) return "No clubs yet.";
  if (!selling) return `${some(clubs.length, "club")}.`;
  if (toPay) return `${some(toPay, "renewal")} to pay for.`;
  if (notPaid) return `${some(notPaid, "club")} on a bundle not paid for yet.`;
  return noPlan ? `${some(noPlan, "club")} without a bundle yet.` : "Everything is paid.";
}

// A bundle's clubs renew together: each one's button says "Renew bundle",
// so it works whichever page of the table it's on.
// Clubs never paid for: the button's words.
const PAID_TRIES = 5;
const PAID_RETRY_MS = 1500;
const NOT_BOUGHT = { unpaid: "Choose a bundle", no_year: "Pay for a year" };

const planText = (c) => `${c.plan?.name || "—"}${c.bundle_id && c.bundle_clubs > 1 ? ` · covers ${c.bundle_clubs} clubs` : ""}`;

// The address visitors use: a link once published (a plan without a website
// has none), and whether it's sent elsewhere.
function AddressCell({ c }) {
  const text = (c.url || "").replace(HTTPS_PREFIX_RE, "").replace(TRAILING_SLASH_RE, "");
  if (!c.published_at) return <span className="clip muted" title={c.url}>{c.plan?.limits?.site_builder === false ? "No website in this bundle" : "Not published yet"}</span>;
  return (
    <span className="game-name">
      <a className="clip" href={c.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{text}</a>
      {c.offline ? <span className="pill pill-warn" title={c.offline === "redirect" ? "Visitors are sent to another website" : "Visitors see a maintenance page"}>{c.offline === "redirect" ? "Redirect" : "Maintenance"}</span> : null}
    </span>
  );
}

function ClubsTable({ shared, rows, pager, selling, price, payLabel, busy, renew, change, open, details, addOns }) {
  return (
    <RecordSection
      {...shared}
      listTitle="Clubs"
      items={rows}
      rowKey={(c) => c.site_id}
      onOpen={(c) => details(c.site_id)}
      emptyText={selling ? `Buy your first club: ${price}.` : "You aren't any club's Club Manager."}
      footer={pager}
      columns={[
        { label: "Club", lead: true, render: (c) => <span className="game-name"><strong>{c.name}</strong></span> },
        { label: "Address", render: (c) => <AddressCell c={c} /> },
        // With its add-ons (`limits`; an older backend: the plan's own).
        { label: "Includes", render: (c) => (c.plan?.limits ? <PlanTags limits={c.limits || c.plan.limits} /> : <span className="one-line muted">{planText(c)}</span>) },
        { label: "Paid through", render: (c) => <span className="one-line">{c.paid_through ? formatDate(c.paid_through) : "—"}</span> },
        { label: "Status", render: (c) => <span className={`one-line ${CLUB_STATUS[c.status][1]}`}>{CLUB_STATUS[c.status][0]}</span> },
      ]}
      rowActions={(c) => (
        <>
          {selling && c.payable ? (
            <button type="button" className="btn btn-sm btn-primary" aria-label={NOT_BOUGHT[c.status] ? `${NOT_BOUGHT[c.status]} for ${c.name}` : c.set_up > 1 ? `Renew ${c.name}'s bundle: all ${c.set_up} clubs` : `Renew ${c.name}`}
              title={c.set_up > 1 ? `Renews all ${c.set_up} clubs of the bundle together` : undefined}
              disabled={!!busy} onClick={() => renew(c)}>{NOT_BOUGHT[c.status] || `${payLabel}${c.set_up > 1 ? " bundle" : ""}`}</button>
          ) : null}
          {selling && c.changes?.length ? (
            <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => change(c)}
              title="Move to a bigger bundle now, paying the difference for the rest of the year">Change bundle</button>
          ) : null}
          {selling && c.paid_through && c.status !== "stopped" && c.status !== "grace" ? <button type="button" className="btn btn-sm" aria-label={`Add-ons for ${c.name}`} onClick={() => addOns(c.site_id)}>Add-Ons</button> : null}
          <IconButton icon="info" className="as-button" label={`${c.name}: bundle, purchases, renewal and website`} onClick={() => details(c.site_id)} />
          <IconButton icon="open" className="as-button" label="Open the club" onClick={() => open(c.site_id)} />
        </>
      )}
    />
  );
}

const PAID_WITH = { cash: "Cash", check: "Check" };
// "Card ···· 4242", "Check"; with who paid when it was another Club Manager.
const paidBy = (p, me) => `${p.last4 ? `Card ···· ${p.last4}` : Number(p.amount_cents) ? PAID_WITH[p.method] || "—" : "Nothing to pay"}${p.email && p.email !== me ? ` · ${p.email}` : ""}`;

function PaymentsTable({ shared, rows, pager, setReceipt, me }) {
  return (
    <RecordSection
      {...shared}
      listTitle="Payments"
      items={rows}
      rowKey={(p) => p.purchase_id}
      onOpen={setReceipt}
      emptyText="No payments yet."
      footer={pager}
      columns={[
        { label: "Paid", render: (p) => <DateCell date={localDay(p.paid_at)} /> },
        { label: "Club", lead: true, render: (p) => <span className="game-name"><strong>{p.club}</strong></span> },
        { label: "For", render: (p) => <span className="one-line">{boughtText(p)}</span> },
        { label: "Year", render: (p) => <span className="one-line">{p.starts ? `${formatDate(p.starts)} – ${formatDate(p.through)}` : "—"}</span> },
        { label: "Paid by", render: (p) => <span className="one-line">{paidBy(p, me)}</span> },
        { label: "Amount", num: true, render: (p) => <strong>{dollars(p.amount_cents)}</strong> },
      ]}
      rowActions={(p) => <IconButton icon="file" label="Receipt" onClick={() => setReceipt(p)} />}
    />
  );
}

// The organizations they're Club Manager of: a row opens its Club Managers.
function EntitiesTable({ shared, entities, kinds, clubs, open }) {
  const status = (siteId) => clubs.find((c) => c.site_id === siteId)?.status;
  return (
    <RecordSection
      {...shared}
      listTitle="Organizations"
      items={entities}
      rowKey={(e) => e.entity_id}
      onOpen={open}
      emptyText="You aren't any organization's Club Manager."
      columns={[
        { label: "Organization", lead: true, render: (e) => <span className="game-name"><strong>{e.name}</strong></span> },
        { label: "Type", render: (e) => <span className="one-line">{kinds[e.kind] || e.kind}</span> },
        { label: "Clubs", render: (e) => <span className="clip">{e.clubs.map((c) => `${c.name}${status(c.site_id) ? ` (${CLUB_STATUS[status(c.site_id)][0]})` : ""}`).join(", ") || "—"}</span> },
        { label: "Club Managers", render: (e) => <span className="clip">{(e.managers || []).map((m) => m.name || m.email).join("; ")}</span> },
      ]}
      rowActions={(e) => <IconButton icon="users" label={`${e.name}'s Club Managers`} onClick={() => open(e)} />}
    />
  );
}

// "New club, first year (E2E Test Plan)" -> "new club, …": plan names keep their case.
const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

function PurchaseReceipt({ receipt, email, onClose }) {
  const entry = {
    entry_id: receipt.purchase_id, kind: "payment", date: localDay(receipt.paid_at),
    description: `${receipt.club}: ${lowerFirst(boughtText(receipt))}${receipt.through ? `, through ${formatDate(receipt.through)}` : ""}`,
    method: receipt.last4 ? "card" : Number(receipt.amount_cents) ? receipt.method || "check" : "",
    // The mock provider: say so, as the payment email does.
    reference: receipt.last4 ? `ends ${receipt.last4}${receipt.provider === "mock" ? " · Test mode: no money moved" : ""}` : receipt.reference || "", amount_cents: receipt.amount_cents,
  };
  return <ReceiptModal club="Team Manager" who={receipt.email || email} onClose={onClose} entry={entry} />;
}

// The open tab: clubs, organizations or payments.
function MyClubsTab({ t }) {
  const { data, error, tab, shared, clubRows, clubPager, selling, price, busy, renew, change, open, paidRows, paidPager, setReceipt, setEntityOpen, email, addOns } = t;
  if (!data) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  if (tab === "entities") {
    return <EntitiesTable shared={shared} entities={data.entities || []} kinds={data.entity_kinds || ENTITY_KINDS} clubs={data.clubs || []} open={setEntityOpen} />;
  }
  if (tab === "payments") return <PaymentsTable shared={shared} rows={paidRows} pager={paidPager} setReceipt={setReceipt} me={email} />;
  return <ClubsTable shared={shared} rows={clubRows} pager={clubPager} selling={selling} price={price} payLabel="Renew" busy={busy} renew={renew} change={change} open={open}
    details={(id) => go(`${MY_CLUBS}/club/${id}`)} addOns={addOns} />;
}

// Club Managers (sites/purchases.py): buy a club, pay for another year of the
// ones they manage, and what they've paid. Anyone signed in can buy one.
export default function MyClubs({ step, purchaseId, email }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState("clubs");
  const [receipt, setReceipt] = useState(null);
  const [renewing, setRenewing] = useState(null);
  const [bundle, setBundle] = useState(null);
  const [entityOpen, setEntityOpen] = useState(null); // an organization's Club Managers
  const [adding, setAdding] = useState(null); // a bundle to add clubs to
  const [addOnsFor, setAddOnsFor] = useState(""); // a club's site_id: its Add-Ons window
  const [changing, setChanging] = useState(null); // a club moving to a bigger plan
  const load = useCallback(() => api.getPurchases().then(setData, (e) => setError(e.message)), []);
  useEffect(() => {
    if (step !== "pay") load();
  }, [load, step]);

  useEffect(() => {
    if (step === "pay" || !data?.waiting?.length) return;
    const refresh = () => { void load(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [data?.waiting?.length, load, step]);

  const clubs = byUrgency(data?.clubs || []);
  const [clubRows, clubPager] = usePages(clubs, "");
  const [paidRows, paidPager] = usePages(data?.purchases || [], "");
  const sold = sale(data);
  const { selling, plans, custom, price } = sold;
  // A bundle is one payment, however many clubs it has.
  const toPay = new Set(clubs.filter((c) => !["paid", "unpaid", "no_year"].includes(c.status)).map((c) => c.bundle_id || c.site_id)).size;
  const notPaid = clubs.filter((c) => c.status === "no_year").length;
  const noPlan = clubs.filter((c) => c.status === "unpaid").length;
  const justPaid = step === "paid" && data?.purchases.find((p) => p.purchase_id === purchaseId);
  // Paying finishes in the background, so the purchase can be a moment
  // behind the return here: look again a few times.
  const [tries, setTries] = useState(0);
  useEffect(() => {
    const waiting = step === "paid" && data && !justPaid && tries < PAID_TRIES;
    const timer = waiting ? setTimeout(() => { setTries((n) => n + 1); load(); }, PAID_RETRY_MS) : null;
    return () => clearTimeout(timer);
  }, [step, data, justPaid, tries, load]);

  // Starts a checkout and opens it. Every buying window closes first: they're
  // My Clubs' own state, so they'd stay over the checkout page (it looked
  // like "Continue to pay" hung, 2026-12-31).
  async function start(body) {
    const started = await api.startPurchase(body);
    setRenewing(null);
    setAdding(null);
    setChanging(null);
    setAddOnsFor("");
    go(started.pending ? `${MY_CLUBS}/pay/${started.purchase_id}` : started.url);
  }
  async function renew(club) {
    if (selling) {
      setRenewing(club);
      return;
    }
    setBusy(club.site_id);
    setError("");
    try {
      await start({ site_id: club.site_id });
    } catch (e) {
      setError(e.message);
    }
    setBusy("");
  }
  function open(siteId) {
    rememberClub(siteId);
    go("#/");
  }

  const shared = {
    compact: true,
    canAdd: false,
    canEdit: () => false,
    canDelete: () => false,
    title: "My Clubs",
    intro: `The clubs you're Club Manager of, and what's been paid to Team Manager for them.${selling ? ` Bundles: ${price}. You can pay for the next year up to 60 days early.` : ""}`,
    band: {
      site: {},
      note: clubsNote(clubs, selling, toPay, noPlan, notPaid),
      actions: selling && <a className="home-band-button solid" href={`${MY_CLUBS}/buy`}>+ Buy a club or add-on</a>,
      below: (
        <BandTabs label="My Clubs" value={tab} onChange={setTab}
          tabs={[["clubs", "Clubs", "home", clubs.length], ["entities", "Organizations", "shield", data?.entities?.length || 0],
            ["payments", "Payments", "card", data?.purchases.length || 0]]} />
      ),
      notice: (
        <>
          {justPaid ? <PaidBanner purchase={justPaid} onOpen={() => open(justPaid.site_id)} /> : null}
          <WaitingNotice waiting={data?.waiting} me={email} />
          <BundleNotice bundles={data?.bundles} onSetUp={setBundle} onAdd={setAdding} />
          {error ? <p className="error-text" role="alert">{error}</p> : null}
        </>
      ),
    },
  };

  return (
    <div className="dashboard">
      <ScreenBar name="My Clubs" role="Club Manager" />
      <main className="club-section">
        {step === "pay" ? <Checkout key={purchaseId} purchaseId={purchaseId} /> : null}
        {step === "club" ? (
          <ManagedClub key={purchaseId} siteId={purchaseId} club={clubs.find((c) => c.site_id === purchaseId)} selling={selling}
            bundle={(data?.bundles || []).find((b) => b.purchase_id === clubs.find((c) => c.site_id === purchaseId)?.bundle_id)}
            onRenew={renew} onChange={setChanging} onAdd={setAdding} onStart={start} onOpen={open} onReceipt={setReceipt} />
        ) : null}
        {step === "buy" && !data ? <p className={error ? "error-text" : "muted"}>{error || "Loading…"}</p> : null}
        {step === "buy" && data && selling ? <BuyPage key={purchaseId} data={data} sold={sold} start={start} addTo={purchaseId} /> : null}
        {step === "pay" || step === "club" || (step === "buy" && (!data || selling)) ? null : <MyClubsTab t={{ data, error, tab, shared, clubRows, clubPager, selling, price, busy, renew, change: setChanging, open, paidRows, paidPager, setReceipt, setEntityOpen, email, addOns: setAddOnsFor }} />}
      </main>
      {bundle ? (
        <ClubForm title={`Set up a club (${bundle.plan} bundle)`} submitLabel="Set up the club" busyLabel="Setting up…"
          note={`Club ${bundle.used.length + 1} of ${bundle.clubs}: already paid through ${bundle.paid_through}, renewed with the bundle. You'll be its Club Manager and Admin.`}
          onSubmit={async (body) => {
            const made = await api.addBundleClub(bundle.purchase_id, body);
            setBundle(null);
            await load();
            open(made.site.site_id);
          }}
          onClose={() => setBundle(null)} />
      ) : null}
      {entityOpen ? (
        <EntityManagers entity={entityOpen} clubs={entityOpen.clubs} me={email}
          onAdd={(body) => api.addEntityManager(entityOpen.entity_id, body)}
          onRemove={(who) => api.removeEntityManager(entityOpen.entity_id, who)}
          onClose={() => { setEntityOpen(null); void load(); }} />
      ) : null}
      {changing ? <ChangePlan club={changing} plans={plans} onPay={start} onClose={() => setChanging(null)} /> : null}
      {adding ? <AddClubs bundle={adding} onPay={start} onClose={() => setAdding(null)} /> : null}
      {addOnsFor ? (
        <Modal title={`Add-Ons for ${clubs.find((c) => c.site_id === addOnsFor)?.name || "the club"}`} wide onClose={() => setAddOnsFor("")}>
          <AddToClub clubs={clubs.filter((c) => c.site_id === addOnsFor)} first={addOnsFor} start={start} />
        </Modal>
      ) : null}
      {renewing ? <RenewModal club={renewing} plans={plans} custom={custom} onPay={start} onClose={() => setRenewing(null)} /> : null}
      {receipt ? <PurchaseReceipt receipt={receipt} email={email} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}
