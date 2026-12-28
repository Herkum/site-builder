import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal.jsx";

const EXTENSION_RE = /\.[^.]+$/;

// Crop a picked image before upload (after basketball-website's): a window of
// the site's shape (`aspect`) over the image; drag, scroll or slide to zoom,
// arrows and +/- too. The window is always filled. "Use this crop" draws
// exactly the window. `shapes` ([label, aspect or null]) lets the person pick
// the shape.
const FRAME = 440; // the square the image is shown in, in px
const WINDOW = 0.82; // the crop window's longer side, as a share of FRAME
const OUT = 1200; // the cropped image's longer side, in px
const MAX_ZOOM = 6;

// The picked file as an <img>, once loaded. A load this effect already
// cleaned up (React runs effects twice in dev) is ignored, so revoking its
// URL isn't reported as unreadable.
function useImage(file) {
  const [src, setSrc] = useState("");
  const [image, setImage] = useState(null); // the loaded <img>
  const [error, setError] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    let live = true;
    setSrc(url);
    setError("");
    const img = new Image();
    img.onload = () => live && setImage(img);
    img.onerror = () => live && setError("That file couldn't be read as an image.");
    img.src = url;
    return () => {
      live = false;
      URL.revokeObjectURL(url);
    };
  }, [file]);
  return { src, image, error, setError };
}

// Dragging the photo moves it under the window, until the pointer is let go.
function dragPhoto(frame, e, start, setView, clamp) {
  frame.setPointerCapture(e.pointerId);
  frame.focus();
  const move = (ev) => setView((v) => clamp({ ...v, ox: start.ox + ev.clientX - start.x, oy: start.oy + ev.clientY - start.y }));
  const up = () => {
    frame.removeEventListener("pointermove", move);
    frame.removeEventListener("pointerup", up);
    frame.removeEventListener("pointercancel", up);
  };
  frame.addEventListener("pointermove", move);
  frame.addEventListener("pointerup", up);
  frame.addEventListener("pointercancel", up);
}

// Draws exactly the window (`crop`, in the image's pixels) as a JPEG of
// OUT px on its longer side, on white.
function drawCrop(image, { sx, sy, sw, sh }, aspect, done) {
  const outW = aspect >= 1 ? OUT : Math.round(OUT * aspect);
  const outH = aspect >= 1 ? Math.round(OUT / aspect) : OUT;
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, outW, outH);
  canvas.toBlob(done, "image/jpeg", 0.9);
}

// Arrows move the photo (Shift: further); + and - zoom.
function cropKey(e, setView, clamp) {
  const step = e.shiftKey ? 40 : 10;
  const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
  if (Object.hasOwn(moves, e.key)) {
    e.preventDefault();
    const [dx, dy] = moves[e.key];
    setView((v) => clamp({ ...v, ox: v.ox + dx, oy: v.oy + dy }));
  } else if (e.key === "+" || e.key === "=" || e.key === "-") {
    e.preventDefault();
    setView((v) => clamp({ ...v, zoom: v.zoom * (e.key === "-" ? 0.94 : 1.06) }));
  }
}

function ShapePicker({ shapes, shape, setShape }) {
  return (
    <div className="segmented crop-shapes" role="radiogroup" aria-label="Shape">
      {shapes.map(([label], i) => (
        // biome-ignore lint/a11y/useSemanticElements: an ARIA group/radio widget on purpose: a <fieldset> or native radios would change its layout
        <button key={label} type="button" role="radio" aria-checked={shape === i} className={shape === i ? "active" : ""} onClick={() => setShape(i)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function CropDialog({ file, aspect: fixedAspect = 1, shapes = null, title = "Crop photo", onUse, onClose }) {
  const { src, image, error, setError } = useImage(file);
  const [view, setView] = useState({ zoom: 1, ox: 0, oy: 0 });
  const [shape, setShape] = useState(0); // which of `shapes`
  const frameRef = useRef(null);
  const nw = image?.naturalWidth || 1;
  const nh = image?.naturalHeight || 1;
  const aspect = shapes ? shapes[shape][1] || nw / nh : fixedAspect;

  // The crop window, centered in the frame.
  const FW = aspect >= 1 ? FRAME * WINDOW : FRAME * WINDOW * aspect;
  const FH = aspect >= 1 ? (FRAME * WINDOW) / aspect : FRAME * WINDOW;
  const fx = (FRAME - FW) / 2;
  const fy = (FRAME - FH) / 2;

  // Zoom 1 fits the whole image in the frame; the least zoom covers the window.
  const fit = Math.min(FRAME / nw, FRAME / nh);
  const minZoom = Math.max(FW / nw, FH / nh) / fit;

  // Keep the zoom in range and the window inside the image.
  function clamp({ zoom: nextZoom, ox: x, oy: y }) {
    const z = Math.min(Math.max(nextZoom, minZoom), Math.max(MAX_ZOOM, minZoom));
    const dw = nw * fit * z;
    const dh = nh * fit * z;
    const mx = Math.max(0, (dw - FW) / 2);
    const my = Math.max(0, (dh - FH) / 2);
    return { zoom: z, ox: Math.min(mx, Math.max(-mx, x)), oy: Math.min(my, Math.max(-my, y)) };
  }
  const reset = () => setView(clamp({ zoom: minZoom, ox: 0, oy: 0 }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets only when a new image or shape is picked
  useEffect(() => {
    if (image) reset();
  }, [image, aspect]); // eslint-disable-line react-hooks/exhaustive-deps

  const { zoom, ox, oy } = view;
  const scale = fit * zoom;
  const dw = nw * scale;
  const dh = nh * scale;
  const left = FRAME / 2 + ox - dw / 2;
  const top = FRAME / 2 + oy - dh / 2;

  // Scrolling zooms (a listener React can't make non-passive).
  const latest = useRef(null);
  latest.current = { view, clamp };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the frame exists only once an image is loaded
  useEffect(() => {
    const frame = frameRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      const { view: v, clamp: c } = latest.current;
      setView(c({ ...v, zoom: v.zoom * (e.deltaY > 0 ? 0.94 : 1.06) }));
    };
    frame?.addEventListener("wheel", onWheel, { passive: false });
    return () => frame?.removeEventListener("wheel", onWheel);
  }, [image]);

  function startDrag(e) {
    dragPhoto(frameRef.current, e, { x: e.clientX, y: e.clientY, ox, oy }, setView, clamp);
  }

  const onKeyDown = (e) => cropKey(e, setView, clamp);

  function use() {
    const crop = { sx: (fx - left) / scale, sy: (fy - top) / scale, sw: FW / scale, sh: FH / scale };
    drawCrop(image, crop, aspect, (blob) => {
      if (!blob) {
        setError("The cropped image couldn't be made. Try another file.");
        return;
      }
      const name = `${(file.name || "photo").replace(EXTENSION_RE, "")}.jpg`;
      onUse(new File([blob], name, { type: "image/jpeg" }));
    });
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" onClick={reset} disabled={!image}>
            Reset
          </button>
          <button type="button" className="btn btn-primary" onClick={use} disabled={!image}>
            Use this crop
          </button>
        </>
      }
    >
      <p className="muted small">
        The bright window is what the website shows. Drag the photo to move it; scroll or use the slider to zoom.
      </p>
      {shapes ? <ShapePicker shapes={shapes} shape={shape} setShape={setShape} /> : null}
      {error ? (
        <p className="error-text">{error}</p>
      ) : (
        <>
          <div
            ref={frameRef}
            className="crop-frame"
            style={{ width: FRAME, height: FRAME }}
            // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable on purpose: keyboard users scroll it or read its tooltip
            tabIndex={0}
            role="application"
            aria-label="Photo crop. Arrow keys move the photo; plus and minus zoom."
            onPointerDown={image ? startDrag : undefined}
            onKeyDown={image ? onKeyDown : undefined}
          >
            {image ? <img src={src} alt="" draggable="false" style={{ width: dw, height: dh, left, top }} /> : null}
            <div className="crop-window" style={{ left: fx, top: fy, width: FW, height: FH }} />
          </div>
          <label className="crop-zoom">
            <span>Zoom</span>
            <input
              type="range"
              min={minZoom}
              max={Math.max(MAX_ZOOM, minZoom)}
              step="0.01"
              value={zoom}
              disabled={!image}
              onChange={(e) => setView(clamp({ ...view, zoom: Number(e.target.value) }))}
            />
            <span className="crop-zoom-value">{(zoom / minZoom).toFixed(1)}×</span>
          </label>
        </>
      )}
    </Modal>
  );
}
