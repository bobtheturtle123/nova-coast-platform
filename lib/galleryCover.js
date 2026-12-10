// Single source of truth for a listing/gallery's cover photo.
//
// The cover is the FIRST image the owner arranged inside Upload Media: the
// gallery editor persists `media` in display order (drag-reorder → "Save
// Order"), so we honor that order and take the first entry that is an actual
// photo — skipping videos and any hidden items. This keeps the listings grid,
// the listing detail header, and anywhere else that shows a cover perfectly in
// sync with what the owner sees as the first image in Upload Media.
export function galleryCoverUrl(gallery) {
  const media = Array.isArray(gallery?.media) ? gallery.media : [];
  const first = media.find(
    (m) => m && m.url && !m.hidden && !String(m.fileType || "").startsWith("video/"),
  );
  // Fall back to the first non-hidden item of any kind (e.g. a video-only
  // gallery) so a cover still renders, then to null when there's no media.
  if (first) return first.url;
  const anyVisible = media.find((m) => m && m.url && !m.hidden);
  return anyVisible?.url || null;
}
