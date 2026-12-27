import { useEffect, useRef, useState } from "react";
import { publishedUrl } from "../../api.js";
import { IconButton } from "../Icons.jsx";

// The top bar's ⋯: the site's address, Help, and (canPublish) Unpublish.
export default function PublishMenu({ site, canPublish, onHelp, onUnpublish }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => box.current && !box.current.contains(e.target) && setOpen(false);
    const escape = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const url = publishedUrl(site);
  return (
    <div className="publish-menu" ref={box}>
      <IconButton icon="more" label="Address, help and more" aria-expanded={open} onClick={() => setOpen(!open)} />
      {open && (
        <div className="publish-menu-list" role="menu">
          <p className="muted small">
            {site.published_at ? "Live at" : "Will be live at"} <code>{url}</code>
          </p>
          <button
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
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onHelp();
            }}
          >
            Help
          </button>
          {canPublish && site.published_at && (
            <button
              role="menuitem"
              className="danger"
              onClick={() => {
                setOpen(false);
                onUnpublish();
              }}
            >
              Unpublish website…
            </button>
          )}
        </div>
      )}
    </div>
  );
}
