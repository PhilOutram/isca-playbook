// SVG pitch: markings, zones, players, ball and movement trails.
// Pitch coordinates are metres. x runs 0..55 across (left touchline = 0) and y runs
// 0..91.4 along it with our back-line at 0, so screen y is flipped: svgY = L - y.

const NS = "http://www.w3.org/2000/svg";

const W                = 55;      // pitch width in metres
const L                = 91.4;    // pitch length in metres
const CAM_HEIGHT       = 66;      // metres visible in follow mode
const CAM_LEAD         = 6;       // look this far ahead of the ball holder
const CAM_OVERSCAN     = 2.5;     // how far past the back-line the camera may go
const BALL_DX          = 1.1;     // ball sits off the holder's shoulder
const BALL_DY          = 1.3;
const BALL_R           = 0.78;
const US_R             = 1.95;
const US_HIT_R         = 3.4;     // invisible tap target
const US_SEL_R         = 2.9;
const OPP_R            = 1.55;
const OPP_HIT_R        = 3;
const OPP_SEL_R        = 2.5;
const MINI_US_R        = 2.2;
const MINI_OPP_R       = 2;
const ARROW_MIN_LEN    = 1.2;     // shorter moves draw no arrow
const ARROW_HEAD_BACK  = 2.2;     // pull the line back so the head sits on the target
const BALL_PASS_START  = 0.3;     // the ball waits 30% of the step, then travels

const US    = "#d6ebff";
const RUN   = "#b5d9fd";
const OPP   = "#1d1f20";
const INK   = "#1d1f20";
const LINE  = "rgba(255,255,255,.8)";
const LINE_W = 0.3;

const PITCH_COLOURS = {
  steel: ["#2c455d", "#416180"],
  turf:  ["oklch(0.34 0.06 160)", "oklch(0.45 0.08 160)"],
};

export const PITCH_STEEL_DARK = PITCH_COLOURS.steel[0];

const ease  = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const lerp  = (a, b, t) => a + (b - a) * t;
const lp    = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sy    = (y) => L - y;

const ballAt = (p) => [p[0] + BALL_DX, p[1] + BALL_DY];

// A step holds every position, so a holder is looked up in either side.
const holderPos = (step, id) => step.ours[id] || step.opp[id];

function el(name, attrs, children) {
  const node = document.createElementNS(NS, name);
  for (const k in attrs) {
    const v = attrs[k];
    if (v !== null && v !== undefined) node.setAttribute(k, v);
  }
  if (children) for (const c of children) if (c) node.appendChild(c);
  return node;
}

function textEl(attrs, content) {
  const node = el("text", attrs);
  node.textContent = content;
  return node;
}

// The white markings: outer run-off, pitch, 23m and centre lines, shooting circles,
// dashed 5m outer circles, penalty spots and goals.
function pitchBase(colours) {
  const c = PITCH_COLOURS[colours] || PITCH_COLOURS.steel;
  const out = [
    el("rect", { x: -4, y: -4, width: 63, height: L + 8, fill: c[0] }),
    el("rect", { x: 0, y: 0, width: W, height: L, fill: c[1], stroke: LINE,
                 "stroke-width": LINE_W }),
  ];
  for (const y of [22.9, 45.7, 68.5]) {
    out.push(el("line", { x1: 0, y1: y, x2: W, y2: y, stroke: LINE, "stroke-width": LINE_W }));
  }
  out.push(el("path", { d: "M11.04,0 A14.63,14.63 0 0 0 25.67,14.63 L29.33,14.63 "
                         + "A14.63,14.63 0 0 0 43.96,0",
                        fill: "none", stroke: LINE, "stroke-width": LINE_W }));
  out.push(el("path", { d: `M11.04,${L} A14.63,14.63 0 0 1 25.67,${L - 14.63} `
                         + `L29.33,${L - 14.63} A14.63,14.63 0 0 1 43.96,${L}`,
                        fill: "none", stroke: LINE, "stroke-width": LINE_W }));
  out.push(el("path", { d: "M6.04,0 A19.63,19.63 0 0 0 25.67,19.63 L29.33,19.63 "
                         + "A19.63,19.63 0 0 0 48.96,0",
                        fill: "none", stroke: LINE, "stroke-width": LINE_W,
                        "stroke-dasharray": "1 1" }));
  out.push(el("path", { d: `M6.04,${L} A19.63,19.63 0 0 1 25.67,${L - 19.63} `
                         + `L29.33,${L - 19.63} A19.63,19.63 0 0 1 48.96,${L}`,
                        fill: "none", stroke: LINE, "stroke-width": LINE_W,
                        "stroke-dasharray": "1 1" }));
  out.push(el("circle", { cx: 27.5, cy: 6.47, r: 0.3, fill: LINE }));
  out.push(el("circle", { cx: 27.5, cy: L - 6.47, r: 0.3, fill: LINE }));
  out.push(el("rect", { x: 25.67, y: -1.3, width: 3.66, height: 1.3, fill: "none",
                        stroke: "#fff", "stroke-width": 0.35 }));
  out.push(el("rect", { x: 25.67, y: L, width: 3.66, height: 1.3, fill: "none",
                        stroke: "#fff", "stroke-width": 0.35 }));
  return out;
}

function markers() {
  const one = (id, colour) =>
    el("marker", { id, viewBox: "0 0 4 4", markerWidth: 4, markerHeight: 4, refX: 3,
                   refY: 2, orient: "auto" },
       [el("path", { d: "M0,0 L4,2 L0,4 z", fill: colour })]);
  return el("defs", {}, [one("arrA", RUN), one("arrW", "#fff"),
                         one("arrR", "rgba(29,31,32,.8)")]);
}

// Zones are teaching overlays: a dashed box, a highlighted third, or a dashed line.
function zoneEls(play) {
  const label = { "font-family": "Barlow Condensed", "font-weight": 600,
                  "font-size": 1.9, "letter-spacing": 0.15 };
  return (play.zones || []).map((z) => {
    if (z.k === "band") {
      return el("g", {}, [
        el("rect", { x: 0, y: sy(z.y1), width: W, height: z.y1 - z.y0,
                     fill: z.hi ? "rgba(255,255,255,.13)" : "rgba(0,0,0,0)" }),
        textEl({ x: W - 1.2, y: sy(z.y1) + 2.6, "text-anchor": "end",
                 fill: z.hi ? "#fff" : "rgba(255,255,255,.6)", ...label }, z.label),
      ]);
    }
    if (z.k === "line") {
      return el("g", {}, [
        el("line", { x1: 0, y1: sy(z.y), x2: W, y2: sy(z.y), stroke: "#fff",
                     "stroke-width": 0.4, "stroke-dasharray": "1.6 1" }),
        textEl({ x: 1.2, y: sy(z.y) - 1, fill: "#fff", ...label }, z.label),
      ]);
    }
    if (z.k === "box") {
      return el("g", {}, [
        el("rect", { x: z.x0, y: sy(z.y1), width: z.x1 - z.x0, height: z.y1 - z.y0,
                     fill: "rgba(255,255,255,.1)", stroke: "#fff", "stroke-width": 0.3,
                     "stroke-dasharray": "1 .8" }),
        textEl({ x: z.x0 + 0.8, y: sy(z.y1) + 2.4, fill: "#fff", ...label,
                 "font-size": 1.6 }, z.label),
      ]);
    }
    return null;
  });
}

function arrow(a, b, colour, marker, dash, width, opacity) {
  const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy);
  if (d < ARROW_MIN_LEN) return null;
  const back = Math.min(ARROW_HEAD_BACK, d * 0.4);
  const end = [b[0] - (dx / d) * back, b[1] - (dy / d) * back];
  return el("line", { x1: a[0], y1: sy(a[1]), x2: end[0], y2: sy(end[1]), stroke: colour,
                      "stroke-width": width, "stroke-dasharray": dash,
                      "marker-end": `url(#${marker})`, opacity,
                      "stroke-linecap": "round" });
}

// Interpolated positions, ball position and camera box for a point in the timeline.
function frameAt(play, i, prog) {
  const steps = play.steps;
  const cur = steps[i], prev = steps[Math.max(0, i - 1)];
  const e = ease(prog);
  const eb = ease(clamp((prog - BALL_PASS_START) / (1 - BALL_PASS_START), 0, 1));

  const ours = {};
  for (const k in cur.ours) ours[k] = lp(prev.ours[k] || cur.ours[k], cur.ours[k], e);
  const opp = {};
  for (const k in cur.opp) opp[k] = lp(prev.opp[k] || cur.opp[k], cur.opp[k], e);

  const at = (id) => ours[id] || opp[id];
  let ball;
  if (prev.ballHolder === cur.ballHolder || i === 0) {
    ball = ballAt(at(cur.ballHolder));
  } else {
    ball = lp(ballAt(holderPos(prev, prev.ballHolder)), ballAt(at(cur.ballHolder)), eb);
  }

  const camY = (step) => holderPos(step, step.ballHolder)[1] + CAM_LEAD;
  const centre = clamp(lerp(camY(prev), camY(cur), e),
                       CAM_HEIGHT / 2 - CAM_OVERSCAN, L - CAM_HEIGHT / 2 + CAM_OVERSCAN);

  return { ours, opp, ball, prev, cur, camCentre: centre };
}

function viewBox(full, camCentre) {
  if (full) return `-2 -2.5 59 ${L + 5}`;
  return `-2 ${sy(camCentre + CAM_HEIGHT / 2)} 59 ${CAM_HEIGHT}`;
}

/**
 * A small static pitch for the play list: final positions plus the dashed ball path.
 */
export function renderThumb(play, pitchColours) {
  const kids = [...pitchBase(pitchColours)];
  const last = play.steps[play.steps.length - 1];
  for (const k in last.opp) {
    kids.push(el("circle", { cx: last.opp[k][0], cy: sy(last.opp[k][1]), r: MINI_OPP_R,
                             fill: OPP }));
  }
  for (const k in last.ours) {
    kids.push(el("circle", { cx: last.ours[k][0], cy: sy(last.ours[k][1]), r: MINI_US_R,
                             fill: US }));
  }
  const path = play.steps
    .map((s) => ballAt(holderPos(s, s.ballHolder)))
    .map((q) => `${q[0]},${sy(q[1])}`)
    .join(" ");
  kids.push(el("polyline", { points: path, fill: "none", stroke: "#fff",
                             "stroke-width": 0.9, "stroke-dasharray": "2 1.4" }));
  return el("svg", { viewBox: viewBox(true, 0), "aria-hidden": "true" }, kids);
}

/**
 * The animated pitch. Build it once per play, then call update() every frame: it moves
 * the existing nodes rather than rebuilding them, so the 60fps loop stays cheap.
 *
 * handlers: { onSelect(role), onPointerDown(ev, key, team), onPointerMove, onPointerUp }
 */
export function createPitch(play, handlers) {
  const svg = el("svg", {});
  const layers = {
    base:    el("g", {}),
    zones:   el("g", {}),
    trails:  el("g", {}),
    opp:     el("g", {}),
    ours:    el("g", {}),
    ball:    el("circle", { r: BALL_R, fill: "#fff", stroke: INK, "stroke-width": 0.24 }),
  };
  svg.appendChild(markers());
  svg.appendChild(layers.base);
  svg.appendChild(layers.zones);
  svg.appendChild(layers.trails);
  svg.appendChild(layers.opp);
  svg.appendChild(layers.ours);
  svg.appendChild(layers.ball);

  let builtColours = null;      // pitch colour the base layer was drawn with
  let builtZones   = null;      // play the zone layer was drawn for
  let ourKeys      = "";        // key sets, so nodes are rebuilt only when they change
  let oppKeys      = "";
  let lastTrailKey = "";        // step + settings the trails were drawn for
  const ourNodes = new Map();   // role -> { g, ring, body, label }
  const oppNodes = new Map();   // id   -> { g, ring }

  if (handlers.onPointerMove) {
    svg.addEventListener("pointermove", handlers.onPointerMove);
    svg.addEventListener("pointerup", handlers.onPointerUp);
    svg.addEventListener("pointercancel", handlers.onPointerUp);
  }

  function buildOurs(keys, jobs) {
    layers.ours.replaceChildren();
    ourNodes.clear();
    for (const k of keys) {
      const hasJob = !!(jobs && jobs[k]);
      const ring = el("circle", { r: US_SEL_R, fill: "none", stroke: "#fff",
                                  "stroke-width": 0.4, opacity: 0 });
      const body = el("circle", { r: US_R, fill: US, stroke: INK,
                                  "stroke-width": hasJob ? 0.34 : 0.16 });
      const label = textEl({ "text-anchor": "middle", y: k.length > 2 ? 0.42 : 0.5,
                             fill: INK, "font-family": "Barlow Condensed",
                             "font-weight": 700, "font-size": k.length > 2 ? 1.15 : 1.4,
                             "pointer-events": "none" }, k);
      const g = el("g", { "data-key": k, "data-team": "ours" },
                   [el("circle", { r: US_HIT_R, fill: "transparent" }), ring, body, label]);
      g.addEventListener("click", () => {
        if (!g.dataset.edit) handlers.onSelect(k);
      });
      if (handlers.onPointerDown) {
        g.addEventListener("pointerdown", (ev) => handlers.onPointerDown(ev, k, "ours"));
      }
      layers.ours.appendChild(g);
      ourNodes.set(k, { g, ring, body });
    }
  }

  function buildOpp(keys) {
    layers.opp.replaceChildren();
    oppNodes.clear();
    for (const k of keys) {
      const ring = el("circle", { r: OPP_SEL_R, fill: "none", stroke: "#fff",
                                  "stroke-width": 0.4, opacity: 0 });
      const g = el("g", { "data-key": k, "data-team": "opp" }, [
        el("circle", { r: OPP_HIT_R, fill: "transparent" }),
        ring,
        el("circle", { r: OPP_R, fill: OPP, stroke: "rgba(255,255,255,.55)",
                       "stroke-width": 0.2 }),
      ]);
      if (handlers.onPointerDown) {
        g.addEventListener("pointerdown", (ev) => handlers.onPointerDown(ev, k, "opp"));
      }
      layers.opp.appendChild(g);
      oppNodes.set(k, { g, ring });
    }
  }

  function drawTrails(f, i, show) {
    layers.trails.replaceChildren();
    if (!show || i === 0) return;
    const { prev, cur } = f;
    for (const k in cur.opp) {
      if (!prev.opp[k]) continue;
      const a = arrow(prev.opp[k], cur.opp[k], "rgba(29,31,32,.8)", "arrR", null, 0.35, 0.8);
      if (a) layers.trails.appendChild(a);
    }
    for (const k in cur.ours) {
      if (!prev.ours[k]) continue;
      const a = arrow(prev.ours[k], cur.ours[k], RUN, "arrA", null, 0.4, 0.9);
      if (a) layers.trails.appendChild(a);
    }
    if (prev.ballHolder !== cur.ballHolder) {
      const a = arrow(ballAt(holderPos(prev, prev.ballHolder)),
                      ballAt(holderPos(cur, cur.ballHolder)), "#fff", "arrW", "1.1 .8",
                      0.32, 0.95);
      if (a) layers.trails.appendChild(a);
    }
  }

  /** state: { step, prog, sel, edit, trails, camera, pitch, play } */
  function update(state) {
    const p = state.play || play;
    const i = clamp(state.step, 0, p.steps.length - 1);
    const f = frameAt(p, i, state.prog);

    if (builtColours !== state.pitch) {
      layers.base.replaceChildren(...pitchBase(state.pitch));
      builtColours = state.pitch;
    }
    const zoneKey = p.id + ":" + (p.zones || []).length;
    if (builtZones !== zoneKey) {
      layers.zones.replaceChildren(...zoneEls(p).filter(Boolean));
      builtZones = zoneKey;
    }

    const ok = Object.keys(f.ours).join(",");
    if (ok !== ourKeys) { buildOurs(Object.keys(f.ours), p.jobs); ourKeys = ok; }
    const pk = Object.keys(f.opp).join(",");
    if (pk !== oppKeys) { buildOpp(Object.keys(f.opp)); oppKeys = pk; }

    const trailKey = `${p.id}:${i}:${state.trails ? 1 : 0}:${ourKeys}:${oppKeys}`;
    if (trailKey !== lastTrailKey) {
      drawTrails({ prev: p.steps[Math.max(0, i - 1)], cur: p.steps[i] }, i, state.trails);
      lastTrailKey = trailKey;
    }

    for (const [k, n] of ourNodes) {
      const q = f.ours[k];
      if (!q) continue;
      n.g.setAttribute("transform", `translate(${q[0]},${sy(q[1])})`);
      n.g.style.cursor = state.edit ? "grab" : "pointer";
      if (state.edit) n.g.dataset.edit = "1"; else delete n.g.dataset.edit;
      n.ring.setAttribute("opacity", state.sel === k ? 1 : 0);
    }
    for (const [k, n] of oppNodes) {
      const q = f.opp[k];
      if (!q) continue;
      n.g.setAttribute("transform", `translate(${q[0]},${sy(q[1])})`);
      n.g.style.cursor = state.edit ? "grab" : "default";
      n.ring.setAttribute("opacity", state.edit && state.sel === k ? 1 : 0);
    }

    layers.ball.setAttribute("cx", f.ball[0]);
    layers.ball.setAttribute("cy", sy(f.ball[1]));

    const full = state.edit || state.camera === "full";
    svg.setAttribute("viewBox", viewBox(full, f.camCentre));
  }

  /** Screen point to pitch metres, rounded to 0.1m and clamped just off the pitch. */
  function toPitch(ev) {
    const m = svg.getScreenCTM();
    if (!m) return null;
    const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
    return [Math.round(clamp(q.x, -1.5, 56.5) * 10) / 10,
            Math.round(clamp(L - q.y, -1.5, L + 1.5) * 10) / 10];
  }

  return { el: svg, update, toPitch };
}
