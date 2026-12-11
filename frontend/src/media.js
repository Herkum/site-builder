// Scaled-down previews made in the browser before upload: a JPEG thumbnail
// of an image, or a still frame of a video. Pages show the preview in grids
// and open the original, so an album of phone photos doesn't load hundreds
// of megabytes. Every helper resolves to null rather than failing: an
// upload without a preview still works (pages fall back to the original,
// or a plain tile for a video).

export const PREVIEW_SIZE = 800; // longest side, px: sharp on 2x screens at grid size
const QUALITY = 0.8;
const VIDEO_TIMEOUT_MS = 15000;

function scaledCanvas(source, width, height) {
  const scale = Math.min(1, PREVIEW_SIZE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toJpeg(canvas) {
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", QUALITY));
}

// A thumbnail of an image file, or null when the image is already small
// enough to use as is (or can't be decoded).
export async function imagePreview(file) {
  try {
    // from-image applies the photo's EXIF rotation, as phones expect.
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const small = Math.max(bitmap.width, bitmap.height) <= PREVIEW_SIZE && file.size <= 300 * 1024;
    const blob = small ? null : await toJpeg(scaledCanvas(bitmap, bitmap.width, bitmap.height));
    bitmap.close();
    return blob;
  } catch {
    return null;
  }
}

// A still frame from a video file (about a second in, so it isn't the black
// first frame), or null if the browser can't decode the video (e.g. HEVC
// .mov files outside Safari).
export function videoStill(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    let settled = false;
    const finish = (blob) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(blob);
    };
    const timer = setTimeout(() => finish(null), VIDEO_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.addEventListener("error", () => finish(null));
    video.addEventListener("loadedmetadata", () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      video.currentTime = Math.min(1, duration / 2);
    });
    video.addEventListener("seeked", async () => {
      if (!video.videoWidth) return finish(null);
      finish(await toJpeg(scaledCanvas(video, video.videoWidth, video.videoHeight)));
    });
    video.src = url;
  });
}
