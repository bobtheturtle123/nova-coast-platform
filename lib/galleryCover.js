// Single source of truth for a listing/gallery's cover photo.
//
// Resolution order:
//   1. The owner's EXPLICIT choice — `gallery.coverKey`, set via the "Set as
//      cover" control in Upload Media. Resolved live from the current `media`
//      array (by key) so it can never go stale, and only used when that photo
//      still exists (and, with `excludeHidden`, is still visible).
//   2. Otherwise the FIRST photo in saved order (videos skipped) — the editor's
//      on-screen default, "first = cover". The gallery editor persists `media`
//      in display order (drag-reorder / "Save Order" / "Move to front").
//   3. Last resort: the first media item of any kind (e.g. a video-only
//      gallery), then null.
//
// Every surface that shows a cover (listings grid, listing detail, delivered
// gallery, public property site, agent portal) resolves through this same rule,
// so an explicit cover — or the first photo — is honored everywhere at once.

// Robust video check: MIME type OR file extension, so an upload with a missing
// or generic fileType isn't mistaken for the cover photo.
function isVideoMedia(m) {
  return (
    String(m?.fileType || "").startsWith("video/") ||
    /\.(mp4|mov|webm|m4v|avi|mkv|mpg|mpeg)$/i.test(m?.fileName || m?.key || "")
  );
}

// Resolve the cover media ITEM (not just the url) for a gallery. `excludeHidden`
// drops photos hidden from the client gallery — used by client/public surfaces
// so a hidden photo is never shown as the public cover.
export function galleryCoverMedia(gallery, { excludeHidden = false } = {}) {
  const all = Array.isArray(gallery?.media) ? gallery.media : [];
  const media = excludeHidden ? all.filter((m) => m && !m.hidden) : all;

  const key = gallery?.coverKey;
  if (key) {
    const chosen = media.find((m) => m && m.url && m.key === key);
    if (chosen) return chosen;
  }
  const img = media.find((m) => m && m.url && !isVideoMedia(m));
  if (img) return img;
  return media.find((m) => m && m.url) || null;
}

export function galleryCoverUrl(gallery, opts) {
  return galleryCoverMedia(gallery, opts)?.url || null;
}
