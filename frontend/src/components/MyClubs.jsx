import { useCallback, useEffect, useState } from "react";
import { CLUB_STATUS, MY_CLUBS, api, byUrgency, dollars, formatDate, priceLabel } from "../common.js";
import { BandTabs, DateCell, IconButton, RecordSection, ScreenBar, rememberClub, some, usePages } from "./ui.js";
import { ReceiptModal, TestCardForm } from "./Billing.jsx";
import { ClubForm } from "./Dashboard.jsx";

const localDay = (ms) => new Date(Number(ms)).toLocaleDateString("en-CA");
const boughtText = (p) => (p.kind === "club" ? "New club, first year" : "Another year");
const go = (hash) => { window.location.hash = hash; };

// The checkout for a club: the practice one until Stripe (payments.py).
function Checkout({ purchaseId }) {
  const [purchase, setPurchase] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api.getPurchase(purchaseId).then(setPurchase, (e) => setError(e.message === "not found" ? "This checkout isn't yours, or doesn't exist." : e.message));
  }, [purchaseId]);
  const paid = purchase?.status === "paid";
  useEffect(() => {
    if (paid) window.location.replace(`${MY_CLUBS}/paid/${purchaseId}`);
  }, [paid, purchaseId]);
  if (error) return <div className="empty-state"><p>{error}</p><a className="btn" href={MY_CLUBS}>My Clubs</a></div>;
  if (!purchase || paid) return <p className="muted">Loading…</p>;
  return (
    <div className="record-section billing-checkout">
      {purchase.online?.test_mode ? <p className="billing-test-banner"><strong>Test mode.</strong> This is a practice checkout: no money moves. Never enter a real card number.</p> : null}
      <h1>Pay Site Builder</h1>
      <p className="muted">{purchase.club} (/{purchase.slug}/) · {boughtText(purchase)}</p>
      <p className="billing-checkout-amount">{dollars(purchase.amount_cents)}</p>
      {purchase.status === "open" ? (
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

function PaidBanner({ purchase, onOpen }) {
  return (
    <div className="billing-paid-banner" role="status">
      Payment received{purchase.online?.test_mode ? " (test mode: no money moved)" : ""}. {purchase.club} is yours
      {purchase.through ? ` through ${formatDate(purchase.through)}` : ""}.{" "}
      <button type="button" className="link-button" onClick={onOpen}>Open the club</button> <a href={MY_CLUBS}>Dismiss</a>
    </div>
  );
}

function clubsNote(clubs, selling, toPay) {
  if (!clubs.length) return "No clubs yet.";
  if (!selling) return `${some(clubs.length, "club")}.`;
  return toPay ? `${some(toPay, "club")} to pay for.` : "Everything is paid.";
}

function ClubsTable({ shared, rows, pager, selling, price, busy, renew, open }) {
  return (
    <RecordSection
      {...shared}
      listTitle="Clubs"
      items={rows}
      rowKey={(c) => c.site_id}
      onOpen={(c) => open(c.site_id)}
      emptyText={selling ? `Buy your first club: ${price} for a year.` : "You aren't any club's Club Manager."}
      footer={pager}
      columns={[
        { label: "Club", lead: true, render: (c) => <span className="game-name"><strong>{c.name}</strong></span> },
        { label: "Address", render: (c) => <span className="clip">/{c.slug}/</span> },
        { label: "Paid through", render: (c) => <span className="one-line">{c.paid_through ? formatDate(c.paid_through) : "—"}</span> },
        { label: "Status", render: (c) => <span className={`one-line ${CLUB_STATUS[c.status][1]}`}>{CLUB_STATUS[c.status][0]}</span> },
      ]}
      rowActions={(c) => (
        <>
          {selling && c.payable ? <button type="button" className="btn btn-sm btn-primary" aria-label={`Pay for ${c.name}`} disabled={!!busy} onClick={() => renew(c)}>Pay {price}</button> : null}
          <IconButton icon="open" label="Open the club" onClick={() => open(c.site_id)} />
        </>
      )}
    />
  );
}

function PaymentsTable({ shared, rows, pager, setReceipt }) {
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
        { label: "Card", render: (p) => <span className="one-line">···· {p.last4}</span> },
        { label: "Amount", num: true, render: (p) => <strong>{dollars(p.amount_cents)}</strong> },
      ]}
      rowActions={(p) => <IconButton icon="file" label="Receipt" onClick={() => setReceipt(p)} />}
    />
  );
}

function PurchaseReceipt({ receipt, email, onClose }) {
  const entry = {
    entry_id: receipt.purchase_id, kind: "payment", date: localDay(receipt.paid_at),
    description: `${receipt.club}: ${boughtText(receipt).toLowerCase()}${receipt.through ? `, through ${formatDate(receipt.through)}` : ""}`,
    method: "card", reference: `ends ${receipt.last4}`, amount_cents: receipt.amount_cents,
  };
  return <ReceiptModal club="Site Builder" who={email} onClose={onClose} entry={entry} />;
}

// Club Managers (sites/purchases.py): buy a club, pay for another year of the
// ones they manage, and what they've paid. Anyone signed in can buy one.
export default function MyClubs({ step, purchaseId, email }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState("clubs");
  const [receipt, setReceipt] = useState(null);
  const load = useCallback(() => api.getPurchases().then(setData, (e) => setError(e.message)), []);
  useEffect(() => {
    if (step !== "pay") load();
  }, [load, step]);

  const clubs = byUrgency(data?.clubs || []);
  const [clubRows, clubPager] = usePages(clubs, "");
  const [paidRows, paidPager] = usePages(data?.purchases || [], "");
  const selling = data?.price_cents > 0;
  const price = selling ? priceLabel(data.price_cents) : "";
  const toPay = clubs.filter((c) => c.status !== "paid").length;
  const justPaid = step === "paid" && data?.purchases.find((p) => p.purchase_id === purchaseId);

  async function start(body) {
    const { url } = await api.startPurchase(body);
    go(url);
  }
  async function renew(club) {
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
    intro: `The clubs you're Club Manager of, and what you've paid Site Builder for them.${selling ? ` A club is ${price} a year; you can pay for the next one up to 60 days early.` : ""}`,
    band: {
      site: {},
      note: clubsNote(clubs, selling, toPay),
      actions: selling && <a className="home-band-button solid" href={`${MY_CLUBS}/buy`}>+ Buy a club</a>,
      below: (
        <BandTabs label="My Clubs" value={tab} onChange={setTab}
          tabs={[["clubs", "Clubs", "home", clubs.length], ["payments", "Payments", "card", data?.purchases.length || 0]]} />
      ),
      notice: (
        <>
          {justPaid ? <PaidBanner purchase={justPaid} onOpen={() => open(justPaid.site_id)} /> : null}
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
        {step !== "pay" && !data ? (error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>) : null}
        {step !== "pay" && data && tab === "clubs" ? (
          <ClubsTable shared={shared} rows={clubRows} pager={clubPager} selling={selling} price={price} busy={busy} renew={renew} open={open} />
        ) : null}
        {step !== "pay" && data && tab !== "clubs" ? <PaymentsTable shared={shared} rows={paidRows} pager={paidPager} setReceipt={setReceipt} /> : null}
      </main>
      {step === "buy" && selling ? (
        <ClubForm title="Buy a club" submitLabel={`Continue to pay ${price}`} busyLabel="Opening checkout…"
          note={`${price} for a year. You'll be its Club Manager and Admin.`}
          onSubmit={start} onClose={() => go(MY_CLUBS)} />
      ) : null}
      {receipt ? <PurchaseReceipt receipt={receipt} email={email} onClose={() => setReceipt(null)} /> : null}
    </div>
  );
}
