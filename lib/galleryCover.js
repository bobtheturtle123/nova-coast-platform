// Single source of truth for a listing/gallery's cover photo.
//
// The cover is the FIRST image the owner arranged inside Upload Media. The
// gallery editor persists `media` in display order (drag-reorder → "Save
// Order") and states the rule outright next to the grid: "first = cover". Its
// own hero uses `images[0]` — the first non-video item in saved order — and
// does NOT skip hidden items (hidden photos still render, dimmed, and keep
// their position). We mirror that here exactly so the listings grid, the
// listing detail header, and anywhere else that shows a cover always match the
// first image the owner sees in Upload Media.
export function galleryCoverUrl(gallery) {
  const media = Array.isArray(gallery?.media) ? gallery.media : [];
  // First actual photo (videos skipped), hidden included — identical to the
  // editor's `coverImg = images[0]`.
  const images = media.filter(
    (m) => m && m.url && !String(m.fileType || "").startsWith("video/"),
  );
  if (images[0]) return images[0].url;
  // No photos at all (e.g. a video-only gallery): fall back to the first media
  // item of any kind so a cover still renders, then to null when empty.
  const any = media.find((m) => m && m.url);
  return any?.url || null;
}
