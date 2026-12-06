export const VERSION = "v0.02";

// Newest first. Bump VERSION and prepend an entry on EVERY publish, so the live
// app always shows exactly what shipped. Dates are YYYY-MM-DD.
// Three more places must move with VERSION: the ?v= stamps in index.html, the ?v=
// stamps on the imports in app.js, and V at the top of sw.js.
export const CHANGELOG = [
  { version: "v0.02", date: "2026-12-06", notes: [
    "Keeps its offline copy when you open other apps on the same site.",
  ] },
  { version: "v0.01", date: "2026-11-02", notes: [
    "First release: 14 plays, 68 animated steps.",
    "Animated SVG pitch with follow camera, scrub bar and step controls.",
    "Tap a player for their job; phase filter on the play list.",
    "Edit mode: drag players, change the ball, add or delete steps, rewrite text.",
    "Installable and works offline.",
  ] },
];
