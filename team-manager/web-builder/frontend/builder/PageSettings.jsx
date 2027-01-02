// COPY of frontend/src/components/builder/PageSettings.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useId, useState } from "react";
import { InfoTip } from "../../../../frontend/src/components/ui.js";
import { PATH_RE, linksTo } from "./pageLinks.js";

const HTTPS_LINK_RE = /^https:\/\/[^ \t\n\r\f"'<>]+$/;

// A page's address: changed with a button, not per key. Refused while blocks
// link to it (as the pages Lambda refuses).
function AddressField({ page, pages, slug, onChange }) {
  const id = useId();
  const [draft, setDraft] = useState(page.path);
  const [problem, setProblem] = useState(null); // { message, links }
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets the draft when another page opens
  useEffect(() => {
    setDraft(page.path);
    setProblem(null);
  }, [page.page_id, page.path]);

  if (page.path === "") {
    return (
      <label className="field">
        <span>Address</span>
        <input value="/ (home page)" disabled />
      </label>
    );
  }

  // What's wrong with a new address, or null.
  function addressProblem(next) {
    if (next === page.path) return null;
    if (!PATH_RE.test(next)) return { message: "Addresses use lowercase letters, numbers, and dashes." };
    if (pages.some((p) => p.page_id !== page.page_id && p.path === next)) {
      return { message: `Another page already uses /${next}/.` };
    }
    const links = linksTo(slug, page.path, pages);
    if (links.length) {
      return {
        message: `These blocks link to /${slug}/${page.path}/, and the links would break. Change or remove them first, then change the address.`,
        links,
      };
    }
    return null;
  }

  function apply(e) {
    e?.preventDefault();
    const next = draft.trim().toLowerCase();
    const found = addressProblem(next);
    setProblem(found);
    if (!found && next !== page.path) onChange(next);
  }

  const changed = draft.trim().toLowerCase() !== page.path;
  return (
    <div className="field">
      <label htmlFor={`${id}-address`}>Address</label>
      <div className="address-row">
        <div className="input-prefix">
          <span>/</span>
          <input
            id={`${id}-address`}
            value={draft}
            maxLength={60}
            onChange={(e) => {
              setDraft(e.target.value.toLowerCase());
              setProblem(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && apply(e)}
            aria-describedby={problem ? `${id}-problem` : undefined}
          />
        </div>
        {changed && (
          <button type="button" className="btn btn-sm btn-primary" onClick={apply}>
            Change
          </button>
        )}
      </div>
      {problem ? <div className="address-problem" id={`${id}-problem`} role="alert">
          <p>{problem.message}</p>
          {problem.links ? <ul>
              {problem.links.map((link) => (
                <li key={link}>{link}</li>
              ))}
            </ul> : null}
        </div> : null}
    </div>
  );
}

// The page's meta description (the search-result summary); empty, the club
// description stands in.
function SearchSummary({ page, site, onChange }) {
  const id = useId();
  return (
    <div className="field">
      <span className="label-with-tip">
        <label htmlFor={id}>Search result summary</label>
        <InfoTip>
          What Google and other search engines show under this page's title when it comes up in their results. A sentence or
          two about what's on the page works best (about 150 characters). Visitors don't see it on the page itself.
        </InfoTip>
      </span>
      <textarea
        id={id}
        rows={3}
        maxLength={300}
        value={page.description || ""}
        placeholder={site.description ? "Empty: uses the club description" : "A sentence or two about this page"}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

// Makes the page a link to another website: the menu item and the page's
// address go there. It can't have blocks (the Lambda refuses both), so the
// field is locked until they're removed.
function ExternalLinkField({ page, onChange }) {
  const id = useId();
  const link = page.link || "";
  const bad = link && !HTTPS_LINK_RE.test(link.trim());
  const blockCount = (page.blocks || []).length;
  return (
    <div className="field">
      <span className="label-with-tip">
        <label htmlFor={id}>Link to another website</label>
        <InfoTip>
          For something that lives on another site, like a store on Shopify: the menu item opens that website in a new tab,
          and this page's own address forwards there. Leave empty for a normal page.
        </InfoTip>
      </span>
      <input
        id={id}
        type="url"
        value={link}
        maxLength={500}
        placeholder="https://yourclub.myshopify.com"
        disabled={!link && blockCount > 0}
        onChange={(e) => onChange(e.target.value)}
      />
      {!link && blockCount > 0 && (
        <p className="muted small">
          A page that links to another website has no blocks. Remove this page's {blockCount} block{blockCount === 1 ? "" : "s"} first.
        </p>
      )}
      {bad ? <p className="error-text small">Use a full web address starting with https://.</p> : null}
    </div>
  );
}

// The selected page's settings, opened from the panel's page menu.
export default function PageSettings({ page, pages, site, updatePage }) {
  return (
    <div className="stack">
      <label className="field">
        <span>Title</span>
        <input value={page.title || ""} maxLength={100} onChange={(e) => updatePage(page.page_id, { title: e.target.value })} />
      </label>
      {/* A link to another website is only a menu item: no address of its own, no search summary. */}
      {!page.link && (
        <AddressField page={page} pages={pages} slug={site.slug} onChange={(path) => updatePage(page.page_id, { path }, null)} />
      )}
      <label className="switch-row">
        <span>Show in the menu</span>
        <span className="checkbox switch">
          <input type="checkbox" checked={page.showInNav !== false} onChange={(e) => updatePage(page.page_id, { showInNav: e.target.checked })} />
        </span>
      </label>
      {!page.link && <SearchSummary page={page} site={site} onChange={(description) => updatePage(page.page_id, { description })} />}
      {page.path !== "" && <ExternalLinkField page={page} onChange={(link) => updatePage(page.page_id, { link })} />}
    </div>
  );
}
