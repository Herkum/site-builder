// COPY of frontend/src/components/builder/PublishMenu.jsx (team-manager/architecture.md): the app builds
// from this copy; change both until step 6 deletes the original (tests/drift.test.js).
import { useEffect, useRef, useState } from "react";
import { publishedUrl } from "../../../../frontend/src/common.js";
import { IconButton } from "../../../../frontend/src/components/ui.js";

// The top bar's ⋯: the site's address, Help, and (canPublish) Unpublish.
export default function PublishMenu({ site, canPublish, onHelp, onUnpublish }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const onEscape = (e) => e.key === "Escape" && setOpen(false);
    if (open) {
      document.addEventListener("mousedown", close);
      document.addEventListener("keydown", onEscape);
    }
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);
  const url = publishedUrl(site);
  return (
    <div className="publish-menu" ref={box}>
      <IconButton icon="more" label="Address, help and more" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open ? <div className="publish-menu-list" role="menu">
          <p className="muted small">
            {site.published_at ? "Live at" : "Will be live at"} <code>{url}</code>
          </p>
          <button type="button"
            role="menuitem"
            onClick={() => {
              navigator.clipboard?.writeText(url).then(() => setCopied(true), () => {});
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied" : "Copy the address"}
          </button>
          <p className="muted small">
            Schedule, news, staff, and Club Info changes update the live site by themselves. Pages and style go live when you
            Publish.
          </p>
          <button type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onHelp();
            }}
          >
            Help
          </button>
          {canPublish && site.published_at ? <button type="button"
              role="menuitem"
              className="danger"
              onClick={() => {
                setOpen(false);
                onUnpublish();
              }}
            >
              Unpublish website…
            </button> : null}
        </div> : null}
    </div>
  );
}
