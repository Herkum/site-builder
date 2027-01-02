import { useState } from "react";
import { createPortal } from "react-dom";

// Small stroke icons (Lucide-style, 24px). Decorative: the button carries the
// label.

const PATHS = {
  trophy: (
    <>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </>
  ),
  timer: (
    <>
      <line x1="10" x2="14" y1="2" y2="2" />
      <line x1="12" x2="15" y1="14" y2="11" />
      <circle cx="12" cy="14" r="8" />
    </>
  ),
  home: (
    <>
      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </>
  ),
  car: (
    <>
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <path d="M9 17h6" />
      <circle cx="17" cy="17" r="2" />
    </>
  ),
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  more: (
    <>
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </>
  ),
  check: <polyline points="20 6 9 17 4 12" />,
  eye: (
    <>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  "eye-off": (
    <>
      <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.2 3.1M6.6 6.6A16.6 16.6 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6" />
      <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
    </>
  ),
  undo: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />
    </>
  ),
  trash: (
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
      <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </>
  ),
  image: (
    <>
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </>
  ),
  x: (
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>
  ),
  file: (
    <>
      <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
      <path d="M14 2v4a2 2 0 0 0 2 2h4" />
      <path d="M10 9H8" />
      <path d="M16 13H8" />
      <path d="M16 17H8" />
    </>
  ),
  download: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" x2="12" y1="15" y2="3" />
    </>
  ),
  // Home's tools and menus.
  layout: <path d="M3 4h18v16H3zM3 9h18M9 9v11" />,
  calendar: <path d="M4 5h16v16H4zM4 10h16M8 3v4M16 3v4" />,
  star: <path d="m12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2-5.6-3.1L6.4 20l1.3-6.2L3 9.5l6.3-.7z" />,
  shirt: <path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3a4 4 0 0 1-8 0z" />,
  cart: <path d="M3 4h2l2.5 11h10L20 7H6M9 20h.01M17 20h.01" />,
  refresh: <path d="M20 11a8 8 0 1 0-2.3 6M20 5v6h-6" />,
  open: <path d="M5 12h14M13 6l6 6-6 6" />,
  external: <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />,
  users: <path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7M19 15a7 7 0 0 1 3 6" />,
  shield: <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />,
  clipboard: <path d="M6 4h12v17H6zM9 2h6v4H9zM9 14l2 2 4-4" />,
  card: <path d="M3 5h18v14H3zM3 10h18M7 15h4" />,
  message: <path d="M4 4h16v12H9l-5 4z" />,
  back: <path d="M19 12H5M12 19l-7-7 7-7" />,
  clip: <path d="m21 11-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8" />,
  tag: <path d="M3 12V4h8l9.5 9.5a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0zM7.5 8.5h.01" />,
  alert: <path d="M12 4 2.5 20h19zM12 10v4M12 17v.5" />,
  bell: <path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 21h4" />,
  send: <path d="M21 3 10 14M21 3l-7 18-4-7-7-4z" />,
  hand: <path d="M8 13V5a2 2 0 0 1 4 0v6M12 11V4a2 2 0 0 1 4 0v8M16 12V7a2 2 0 0 1 4 0v8a7 7 0 0 1-13 3l-3-5a2 2 0 0 1 4-1" />,
  info: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 11v5M12 8h.01" />,
  lock: <path d="M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4" />,
  clock: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 7v5l3 2" />,
  edit: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>
  ),
  note: (
    <>
      <path d="M15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9Z" />
      <path d="M15 3v6h6" />
      <path d="M8 13h8M8 17h5" />
    </>
  ),
  copy: <path d="M9 9h11v11H9zM5 15H4V4h11v1" />,
  chart: <path d="M4 4v16h16M8.5 16v-4M13 16V8M17.5 16v-6" />,
  shuffle: <path d="M3 7h4l10 10h4M18 14l3 3-3 3M3 17h4l2.5-2.5M14.5 9.5 17 7h4M18 4l3 3-3 3" />,
  plus: <path d="M12 5v14M5 12h14" />,
  sliders: <path d="M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4" />,
  chevron: <path d="m7 10 5 5 5-5" />,
};

export function Icon({ name, size = 16 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

// Instant hover/focus tooltip (title waits a second and ignores focus),
// rendered fixed in <body> so scrolling frames can't clip it.
function useTooltip() {
  const [tip, setTip] = useState(null);
  const show = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.top });
  };
  const hide = () => setTip(null);
  return { tip, handlers: { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide } };
}

function TooltipBubble({ tip, label }) {
  return tip
    ? createPortal(
        <span className="tooltip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
          {label}
        </span>,
        document.body
      )
    : null;
}

// A square button showing only an icon; `label` is its tooltip and its
// name for screen readers.
export function IconButton({ icon, label, className = "", onClick, ...props }) {
  const { tip, handlers } = useTooltip();
  return (
    <>
      <button
        type="button"
        className={`icon-button ${className}`}
        aria-label={label}
        {...handlers}
        onClick={(e) => {
          handlers.onMouseLeave();
          onClick?.(e);
        }}
        {...props}
      >
        <Icon name={icon} />
      </button>
      <TooltipBubble tip={tip} label={label} />
    </>
  );
}

// Anything else with the same tooltip (a date tile's full date).
export function WithTooltip({ label, className = "", children }) {
  const { tip, handlers } = useTooltip();
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable on purpose: keyboard users scroll it or read its tooltip */}
      <span className={className} aria-label={label} role="img" tabIndex={0} {...handlers}>
        {children}
      </span>
      <TooltipBubble tip={tip} label={label} />
    </>
  );
}

// A non-interactive icon with the same tooltip (e.g. a read-only row's type).
export function IconLabel({ icon, label, className = "" }) {
  const { tip, handlers } = useTooltip();
  return (
    <>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focusable on purpose: keyboard users scroll it or read its tooltip */}
      <span className={className} aria-label={label} role="img" tabIndex={0} {...handlers}>
        <Icon name={icon} />
      </span>
      <TooltipBubble tip={tip} label={label} />
    </>
  );
}

// An icon in a tile, where a row has no picture (Content, Sponsors).
export function IconTile({ icon }) {
  return (
    <span className="home-list-media home-list-icon" aria-hidden="true">
      <Icon name={icon} size={20} />
    </span>
  );
}
