// COPY of frontend/src/components/platform/Log.jsx: the app uses this copy (since 2027-01-01); change both until step 6 removes the original (platform-admin/architecture.md).
import { useCallback, useEffect, useState } from "react";
import { api, dollars, formatDate } from "../../frontend/src/common.js";
import { Modal, RecordSection, usePages } from "../../frontend/src/components/ui.js";
import { LOG_ACTIONS, LOG_JOBS, OLD_BACKEND, moment } from "./platform.js";

// Platform › Log (GET /platform/log, common.log_platform_wide): what Platform
// Admins did, with reasons, and every email the platform (the sites Lambda)
// sent, whoever or whatever sent it. Newest first, 100 a page; kept when a
// club is deleted. Read only.

const SHOW = {
  "": ["Everything", () => true],
  decisions: ["Approvals and declines", (r) => ["approve", "purchase_approve", "purchase_decline", "purchase_paid", "purchase_refund"].includes(r.action)],
  actions: ["Admin actions", (r) => r.action !== "email"],
  emails: ["Emails sent", (r) => r.action === "email"],
};
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const dated = (text) => (ISO_RE.test(String(text)) ? formatDate(text) : text);

// Who did it: a person, or the daily job that sent an email.
const by = (r) => r.actor || (r.job ? LOG_JOBS[r.job] || r.job : "Team Manager (automatic)");

// The line's own detail: the reason, what changed, or who an email went to.
function detail(r) {
  if (r.action === "email") return `To ${r.count > (r.to || []).length ? `${r.count} people` : (r.to || []).join(", ")}`;
  const bits = [
    r.buyer ? `Buyer ${r.buyer}` : "",
    r.amount_cents ? dollars(r.amount_cents) : "",
    r.person || "",
    r.code || "",
    r.reason || "",
    ...(r.changes || []).map((c) => `${c.what}: ${dated(c.before)} → ${dated(c.after)}`),
  ];
  return bits.filter(Boolean).join(" · ") || "—";
}

const about = (r) => r.club || r.entity || r.plan || (r.action === "prices" ? "Default prices" : "") || "—";

function LogLine({ row: r, onClose }) {
  return (
    <Modal title={r.action === "email" ? r.subject || "Email" : LOG_ACTIONS[r.action] || r.action} onClose={onClose} wide
      footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <dl className="detail-list">
        <dt>When</dt><dd>{moment(r.at)}</dd>
        <dt>{r.action === "email" ? "Sent by" : "By"}</dt><dd>{by(r)}</dd>
        {r.club ? <><dt>Club</dt><dd>{r.club}</dd></> : null}
        {r.entity ? <><dt>Organization</dt><dd>{r.entity}</dd></> : null}
        {r.plan ? <><dt>Bundle</dt><dd>{r.plan}</dd></> : null}
        {r.buyer ? <><dt>Buyer</dt><dd>{r.buyer}</dd></> : null}
        {r.amount_cents ? <><dt>Amount</dt><dd>{dollars(r.amount_cents)}</dd></> : null}
        {r.person ? <><dt>Person</dt><dd>{r.person}</dd></> : null}
        {r.code ? <><dt>Code</dt><dd>{r.code}</dd></> : null}
        {r.reason ? <><dt>{r.action === "purchase_paid" ? "Paid by" : "Reason"}</dt><dd>{r.reason}</dd></> : null}
        {r.changes?.length ? <><dt>Changes</dt><dd>{r.changes.map((c) => <div key={c.what}>{c.what}: {dated(c.before)} → {dated(c.after)}</div>)}</dd></> : null}
        {r.fields?.length ? <><dt>Fields</dt><dd>{r.fields.join(", ")}</dd></> : null}
        {r.action === "email" ? (
          <>
            <dt>Subject</dt><dd>{r.subject}</dd>
            <dt>To</dt><dd>{(r.to || []).join(", ")}{r.count > (r.to || []).length ? ` and ${r.count - r.to.length} more` : ""}</dd>
            <dt>Kind</dt><dd>{r.optional ? "Optional (opted-out addresses skipped)" : "Account email (always sent)"}</dd>
          </>
        ) : null}
      </dl>
    </Modal>
  );
}

export default function Log({ shared, search, band, words }) {
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [show, setShow] = useState("");
  const [open, setOpen] = useState(null);
  const load = useCallback((before) => {
    setLoading(true);
    api.getPlatformLog(before).then((d) => {
      setRows((old) => (before ? [...old, ...(d.log || [])] : d.log || []));
      setNext(d.next || "");
      setLoading(false);
    }, (e) => {
      setError(e.message === "unsupported request" || e.message === "Not Found" ? OLD_BACKEND : e.message);
      setLoading(false);
    });
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const shown = rows.filter((r) => SHOW[show][1](r)
    && (!words || [LOG_ACTIONS[r.action], by(r), about(r), detail(r), r.subject, r.buyer, ...(r.to || [])].join(" ").toLowerCase().includes(words)));
  const [pageRows, pager] = usePages(shown, `${words}/${show}`, 25);
  const view = band(loading && !rows.length ? "Loading…" : "What Platform Admins did, and every email the platform sent.");
  return (
    <>
      <RecordSection
        {...shared}
        toolbar={
          <div className="list-filters">
            <select value={show} aria-label="Show" onChange={(e) => setShow(e.target.value)}>
              {Object.entries(SHOW).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {search}
          </div>
        }
        title="Log"
        intro="Every approval, decline, refund and other Platform Admin action, with its reason, and every email the platform sent (to buyers, Club Managers, club Admins and Platform Admins), with who it went to and when. Recorded from Dec 31, 2026; kept when a club is deleted."
        band={{ ...view, notice: error ? <p className="error-text" role="alert">{error}</p> : view.notice }}
        listTitle="Log"
        items={pageRows}
        onOpen={setOpen}
        rowKey={(r) => r.log_id}
        emptyText={loading ? "Loading…" : words || show ? "Nothing matches." : "Nothing logged yet."}
        footer={
          <>
            {pager}
            {next ? <button type="button" className="btn" disabled={loading} onClick={() => load(next)}>{loading ? "Loading…" : "Load older"}</button> : null}
          </>
        }
        columns={[
          { label: "When", render: (r) => <span className="one-line">{moment(r.at)}</span> },
          { label: "What", lead: true, render: (r) => (
            <span className="game-name">
              <span className={r.action === "email" ? "pill" : r.action === "purchase_decline" || r.action === "takedown" || r.action === "purchase_refund" ? "pill pill-danger" : "pill pill-live"}>
                {LOG_ACTIONS[r.action] || r.action}
              </span>
              {r.action === "email" ? <span className="clip">{r.subject}</span> : null}
            </span>
          ) },
          { label: "About", named: true, render: (r) => <span className="clip">{about(r)}</span> },
          { label: "By", named: true, render: (r) => <span className="clip">{by(r)}</span> },
          { label: "Details", named: true, render: (r) => <span className="clip">{detail(r)}</span> },
        ]}
      />
      {open ? <LogLine row={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
