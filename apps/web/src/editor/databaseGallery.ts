export interface GalleryWindow {
  firstIndex: number;
  endIndex: number;
  contentHeight: number;
  maxScroll: number;
  scrollY: number;
}

/** Visible card range with one row of overscan on both sides. */
export function galleryWindow(
  rowCount: number,
  columns: number,
  scrollY: number,
  viewportHeight: number,
  cardHeight: number,
  gap: number,
): GalleryWindow {
  const galleryRows = Math.ceil(rowCount / columns);
  const stride = cardHeight + gap;
  const contentHeight = Math.max(0, galleryRows * stride - gap);
  const maxScroll = Math.max(0, contentHeight - viewportHeight);
  const clampedScroll = Math.max(0, Math.min(maxScroll, scrollY));
  const firstRow = Math.floor(clampedScroll / stride);
  const lastRow = Math.ceil((clampedScroll + viewportHeight) / stride);
  return {
    firstIndex: Math.max(0, firstRow - 1) * columns,
    endIndex: Math.min(rowCount, (lastRow + 2) * columns),
    contentHeight,
    maxScroll,
    scrollY: clampedScroll,
  };
}
