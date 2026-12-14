import { useEffect, useState } from "react";
import { InfoTip } from "../InfoTip.jsx";
import { Section } from "./BlockSettings.jsx";
import { PATH_RE, linksTo } from "./pageLinks.js";

// A page's address: typed, then changed with a button (not on every key,
// since links elsewhere name it). Refused while blocks still link to the
// current address, as the server refuses it (pages Lambda).
function AddressField({ page, pages, slug, onChange }) {
  const [draft, setDraft] = useState(page.path);
  const [problem, setProblem] = useState(null); // { message, links }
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

  function apply(e) {
    e?.preventDefault();
    const next = draft.trim().toLowerCase();
    if (next === page.path) return setProblem(null);
    if (!PATH_RE.test(next)) return setProblem({ message: "Addresses use lowercase letters, numbers, and dashes." });
    if (pages.some((p) => p.page_id !== page.page_id && p.path === next)) {
      return setProblem({ message: `Another page already uses /${next}/.` });
    }
    const links = linksTo(slug, page.path, pages);
    if (links.length) {
      return setProblem({
        message: `These blocks link to /${slug}/${page.path}/, and the links would break. Change or remove them first, then change the address.`,
        links,
      });
    }
    setProblem(null);
    onChange(next);
  }

  const changed = draft.trim().toLowerCase() !== page.path;
  return (
    <div className="field">
      <label htmlFor="page-address">Address</label>
      <div className="address-row">
        <div className="input-prefix">
          <span>/</span>
          <input
            id="page-address"
            value={draft}
            maxLength={60}
            onChange={(e) => {
              setDraft(e.target.value.toLowerCase());
              setProblem(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && apply(e)}
            aria-describedby={problem ? "page-address-problem" : undefined}
          />
        </div>
        {changed && (
          <button type="button" className="btn btn-sm btn-primary" onClick={apply}>
            Change
          </button>
        )}
      </div>
      {problem && (
        <div className="address-problem" id="page-address-problem" role="alert">
          <p>{problem.message}</p>
          {problem.links && (
            <ul>
              {problem.links.map((link) => (
                <li key={link}>{link}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// The page's <meta name="description">: the summary Google and other search
// engines show under the page's title in their results. Empty, the club
// description stands in (as the renderers do).
function SearchSummary({ page, site, onChange }) {
  return (
    <div className="field">
      <span className="label-with-tip">
        <label htmlFor="page-description">Search result summary</label>
        <InfoTip>
          What Google and other search engines show under this page's title when it comes up in their results. A sentence or
          two about what's on the page works best (about 150 characters). Visitors don't see it on the page itself.
        </InfoTip>
      </span>
      <textarea
        id="page-description"
        rows={3}
        maxLength={300}
        value={page.description || ""}
        placeholder={site.description ? `Empty: uses the club description` : "A sentence or two about this page"}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

// Makes the page a link to another website (an outside store, say): the
// menu item goes straight there, and the page's own address forwards
// there. Such a page has no blocks (the pages Lambda refuses both), so
// the field is locked until its blocks are removed.
function ExternalLinkField({ page, onChange }) {
  const link = page.link || "";
  const bad = link && !/^https:\/\/[^ \t\n\r\f"'<>]+$/.test(link.trim());
  const blockCount = (page.blocks || []).length;
  return (
    <div className="field">
      <span className="label-with-tip">
        <label htmlFor="page-link">Link to another website</label>
        <InfoTip>
          For something that lives on another site, like a store on Shopify: the menu item opens that website in a new tab,
          and this page's own address forwards there. Leave empty for a normal page.
        </InfoTip>
      </span>
      <input
        id="page-link"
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
      {bad && <p className="error-text small">Use a full web address starting with https://.</p>}
    </div>
  );
}

// An ⓘ that shows a note on hover or keyboard focus (read out with the
// field it describes).
// The selected page's own settings, in sections like a block's: Content
// (title, address, menu) and Search result, one open at a time.
export default function PageSettings({ page, pages, site, updatePage }) {
  const slug = site.slug;
  const [openSection, setOpenSection] = useState("content");
  useEffect(() => setOpenSection("content"), [page.page_id]);
  const toggle = (id) => () => setOpenSection(openSection === id ? null : id);
  return (
    <div className="stack">
      <div className="settings-sections">
        <Section id="page-content" title="Content" open={openSection === "content"} onToggle={toggle("content")}>
          <div className="stack">
            <label className="field">
              <span>Title</span>
              <input value={page.title || ""} maxLength={100} onChange={(e) => updatePage(page.page_id, { title: e.target.value })} />
            </label>
            {/* A link to another website is only a menu item: no address of its own, no search summary. */}
            {!page.link && (
              <AddressField page={page} pages={pages} slug={slug} onChange={(path) => updatePage(page.page_id, { path }, null)} />
            )}
            <label className="checkbox switch">
              <input type="checkbox" checked={page.showInNav !== false} onChange={(e) => updatePage(page.page_id, { showInNav: e.target.checked })} />
              Show in navigation
            </label>
            {page.path !== "" && <ExternalLinkField page={page} onChange={(link) => updatePage(page.page_id, { link })} />}
          </div>
        </Section>
        {!page.link && (
          <Section
            id="page-search"
            title="Search result"
            note={page.description ? "Set" : "Uses club description"}
            open={openSection === "search"}
            onToggle={toggle("search")}
          >
            <SearchSummary page={page} site={site} onChange={(description) => updatePage(page.page_id, { description })} />
          </Section>
        )}
      </div>
    </div>
  );
}
