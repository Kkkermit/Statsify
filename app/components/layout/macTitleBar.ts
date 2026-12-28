/** The WebView zooms the page (`--ui-zoom`) but not macOS's traffic lights: a size that holds at any zoom. */
export const macPoints = (px: number) => `calc(${px}px / var(--ui-zoom, 1))`;

/** With the traffic lights centred in it; the full-screen player starts below it. */
export const MAC_TITLE_BAR_HEIGHT = macPoints(36);
