import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal.jsx";

// Crop a picked image before it uploads (after basketball-website's crop
// dialog): the whole image shows behind a bright window of the shape the
// site uses (`aspect`, width / height); drag to move it, scroll or slide
// to zoom, and "Use this crop" draws exactly the window onto a new image.
// The window is always filled: the image can't zoom out or move past it.
// Keyboard: arrow keys move, + and - zoom. With `shapes` ([label, width /
// height], null for the photo's own shape) the person picks the shape too.
const FRAME = 440; // the square the image is shown in, in px
const WINDOW = 0.82; // the crop window's longer side, as a share of FRAME
const OUT = 1200; // the cropped image's longer side, in px
const MAX_ZOOM = 6;

export function CropDialog({ file, aspect: fixedAspect = 1, shapes = null, title = "Crop photo", onUse, onClose }) {
  const [src, setSrc] = useState("");
  const [image, setImage] = useState(null); // the loaded <img>
  const [error, setError] = useState("");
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

  // Load the file. A load this effect has cleaned up (React runs effects
  // twice in development) is ignored, so revoking its URL can't report the
  // file as unreadable.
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

  // Zoom 1 fits the whole image in the frame; the least zoom covers the window.
  const fit = Math.min(FRAME / nw, FRAME / nh);
  const minZoom = Math.max(FW / nw, FH / nh) / fit;

  // Keep the zoom in range and the window inside the image.
  function clamp({ zoom, ox, oy }) {
    const z = Math.min(Math.max(zoom, minZoom), Math.max(MAX_ZOOM, minZoom));
    const dw = nw * fit * z;
    const dh = nh * fit * z;
    const mx = Math.max(0, (dw - FW) / 2);
    const my = Math.max(0, (dh - FH) / 2);
    return { zoom: z, ox: Math.min(mx, Math.max(-mx, ox)), oy: Math.min(my, Math.max(-my, oy)) };
  }
  const reset = () => setView(clamp({ zoom: minZoom, ox: 0, oy: 0 }));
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
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const onWheel = (e) => {
      e.preventDefault();
      const { view: v, clamp: c } = latest.current;
      setView(c({ ...v, zoom: v.zoom * (e.deltaY > 0 ? 0.94 : 1.06) }));
    };
    frame.addEventListener("wheel", onWheel, { passive: false });
    return () => frame.removeEventListener("wheel", onWheel);
  }, [image]);

  function startDrag(e) {
    const frame = frameRef.current;
    frame.setPointerCapture(e.pointerId);
    frame.focus();
    const start = { x: e.clientX, y: e.clientY, ox, oy };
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

  function onKeyDown(e) {
    const step = e.shiftKey ? 40 : 10;
    const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      setView((v) => clamp({ ...v, ox: v.ox + moves[e.key][0], oy: v.oy + moves[e.key][1] }));
    } else if (e.key === "+" || e.key === "=" || e.key === "-") {
      e.preventDefault();
      setView((v) => clamp({ ...v, zoom: v.zoom * (e.key === "-" ? 0.94 : 1.06) }));
    }
  }

  function use() {
    const outW = aspect >= 1 ? OUT : Math.round(OUT * aspect);
    const outH = aspect >= 1 ? Math.round(OUT / aspect) : OUT;
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(image, (fx - left) / scale, (fy - top) / scale, FW / scale, FH / scale, 0, 0, outW, outH);
    canvas.toBlob(
      (blob) => {
        if (!blob) return setError("The cropped image couldn't be made. Try another file.");
        const name = (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
        onUse(new File([blob], name, { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.9
    );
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
      {shapes && (
        <div className="segmented crop-shapes" role="radiogroup" aria-label="Shape">
          {shapes.map(([label], i) => (
            <button key={label} type="button" role="radio" aria-checked={shape === i} className={shape === i ? "active" : ""} onClick={() => setShape(i)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {error ? (
        <p className="error-text">{error}</p>
      ) : (
        <>
          <div
            ref={frameRef}
            className="crop-frame"
            style={{ width: FRAME, height: FRAME }}
            tabIndex={0}
            role="application"
            aria-label="Photo crop. Arrow keys move the photo; plus and minus zoom."
            onPointerDown={image ? startDrag : undefined}
            onKeyDown={image ? onKeyDown : undefined}
          >
            {image && <img src={src} alt="" draggable="false" style={{ width: dw, height: dh, left, top }} />}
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
