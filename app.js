// ISCA Playbook - home list, animated play detail, edit mode and local edits.
import { VERSION, CHANGELOG } from "./version.js?v=0.02";
import { createPitch, renderThumb } from "./pitch.js?v=0.02";

// The ?v= stamp the service worker precaches with: VERSION without its leading "v".
const STAMP = VERSION.replace(/^v/, "");

const EDIT_KEY     = "isca4-playbook-edits";
const VIEW_KEY     = "isca4-playbook-view";
const SETTINGS_KEY = "isca4-playbook-settings";

const STEP_MS       = 1600;   // one step transition at 1x speed
const HOLD_MS       = 1400;   // pause on a step before advancing
const HOLD_LAST_MS  = 2800;   // longer pause on the final step
const OPEN_DELAY_MS = 900;    // settle before a play starts itself
const REPLAY_MS     = 700;    // pause before replaying from the end
const MAX_FRAME_MS  = 64;     // cap the delta so a backgrounded tab does not jump
const CENTRE_SPOT   = [27.5, 45.7];

const PHASES = ["All", "Core", "Build", "Progress", "Attack", "Press", "Defend",
                "Transition"];

const PRINCIPLES = [
  ["01", "Plus-one first",
   "Before we play out, have one more player than their first wave of pressers.",
   "The Hockey Site"],
  ["02", "Win the second pass",
   "The first pass escapes the press; the second gets us up the pitch. Support it in waves.",
   "The Hockey Site · SSP"],
  ["03", "Protect the middle",
   "Without the ball, deny the centre and force play wide, where the sideline helps us.",
   "The Hockey Site · hockeytraining.co.uk"],
  ["04", "Five seconds",
   "Lose it? Nearest three press at once for five seconds, then drop into shape.",
   "Sportplan · hockeytraining.co.uk"],
];

const EDIT_FIELDS = [
  ["name",     "Play name", 1],
  ["trigger",  "When we use it", 2],
  ["why",      "Why it works", 3],
  ["jobs",     "Who does what — one per line, e.g. “LB: Tuck in”", 4],
  ["points",   "Coaching points — one per line", 3],
  ["mistakes", "Common mistakes — one per line", 3],
  ["drill",    "Train it", 3],
];

const DEFAULT_SETTINGS = { speed: 1, loop: true, camera: "follow", pitch: "steel",
                           trails: true };

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── Small DOM helper ────────────────────────────────────────────────────────

function h(tag, attrs, kids) {
  const node = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "data") Object.assign(node.dataset, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "style") node.setAttribute("style", v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids || []) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

// The "+" registration marks that sit at a blueprint card's corners.
const corners = () =>
  ["tl", "tr", "bl", "br"].map((p) => h("i", { class: "corner " + p }));

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ── Persistence ─────────────────────────────────────────────────────────────

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    /* private mode or a full quota: edits just do not persist */
  }
}

const loadEdits = () => readJSON(EDIT_KEY, {}) || {};

// An edit is only applied if its steps are whole: every step needs both sides and a
// ball holder who is actually on the pitch in that step.
function validEdit(e) {
  if (!e || typeof e !== "object") return false;
  if (!e.steps) return true;
  return Array.isArray(e.steps) && e.steps.length > 0 && e.steps.every(
    (s) => s && s.ours && s.opp && (s.ours[s.ballHolder] || s.opp[s.ballHolder]));
}

// ── App state ───────────────────────────────────────────────────────────────

const app = document.getElementById("app");

const state = {
  screen: "home",
  pi: 0,
  step: 0,
  prog: 1,
  auto: false,
  phase: "All",
  sel: null,
  edit: false,
  touched: null,
  importText: "",
  msg: "",
  settings: { ...DEFAULT_SETTINGS, ...(readJSON(SETTINGS_KEY, {}) || {}) },
};

let PLAYS = [];
let SOURCES = {};
let STATUSES = {};
let ORIGINALS = {};          // play id -> JSON of the shipped version
let pitch = null;            // the live pitch renderer on the play screen
let refs = {};               // nodes on the play screen that change as it plays
let anim = false;            // a step transition is running
let hold = 0;                // auto-play waits until this timestamp
let drag = null;

const currentPlay = () => PLAYS[state.pi];
const editableFields = (p) => ({
  name: p.name, trigger: p.trigger, why: p.why, points: p.points,
  mistakes: p.mistakes, drill: p.drill, jobs: p.jobs, steps: p.steps,
});

function persistCurrent() {
  const all = loadEdits();
  all[currentPlay().id] = editableFields(currentPlay());
  writeJSON(EDIT_KEY, all);
}

function applyEdits(all) {
  for (const p of PLAYS) {
    const e = all[p.id];
    Object.assign(p, JSON.parse(ORIGINALS[p.id]), validEdit(e) ? e : {});
  }
}

function saveSettings() {
  writeJSON(SETTINGS_KEY, state.settings);
}

// ── Routing ─────────────────────────────────────────────────────────────────

function routeFromHash() {
  const m = location.hash.match(/^#\/play\/([\w-]+)$/);
  if (!m) return null;
  const i = PLAYS.findIndex((p) => p.id === m[1]);
  return i >= 0 ? i : null;
}

function setHash(screen, pi) {
  const want = screen === "play" ? `#/play/${PLAYS[pi].id}` : "#/";
  if (location.hash !== want) {
    history.pushState(null, "", want);
  }
}

window.addEventListener("popstate", () => {
  const pi = routeFromHash();
  if (pi === null) {
    if (state.screen !== "home") goHome(true);
  } else {
    openPlay(pi, true);
  }
});

// ── Screen: home ────────────────────────────────────────────────────────────

function renderHome() {
  const edits = loadEdits();
  const nEdited = Object.keys(edits).length;

  const head = h("header", { class: "home-head" }, [
    h("div", { class: "home-head-top" }, [
      h("div", { class: "kicker kicker-accent", text: "ISCA Hockey · 4th XI" }),
      h("div", { class: "home-formation" }, [
        h("span", { text: "4-3-3 · 26/27" }),
        gearButton(),
      ]),
    ]),
    h("h1", { class: "home-title", text: "Playbook" }),
    h("p", { class: "home-intro", text:
      "How we move the ball up the pitch, and where each of us should be when we do. "
      + "Every play animates pass by pass — tap one to watch it, step through it, or "
      + "scrub it back at training." }),
  ]);

  const principles = h("section", { class: "principles" }, [
    h("div", { class: "kicker", style: "margin-bottom:12px",
               text: "Four things we always do" }),
    h("div", { class: "principles-grid" }, PRINCIPLES.map(([n, title, body, src]) =>
      h("div", { class: "blueprint principle" }, [
        ...corners(),
        h("div", { class: "principle-n", text: n }),
        h("div", { class: "principle-title", text: title }),
        h("div", { class: "principle-body", text: body }),
        h("div", { class: "principle-src", text: src }),
      ]))),
  ]);

  const chips = h("div", { class: "phase-row", role: "group",
                           "aria-label": "Filter plays by phase" },
    PHASES.map((label) => h("button", {
      class: "chip", type: "button", "aria-pressed": String(state.phase === label),
      text: label,
      onclick: () => { state.phase = label; render(); },
    })));

  const shown = PLAYS.map((p, pi) => ({ p, pi })).filter(({ p }) =>
    state.phase === "All" || (state.phase === "Core" ? p.core : p.phase === state.phase));

  const list = h("div", { class: "play-list" }, shown.length
    ? shown.map(({ p, pi }) => playCard(p, pi, !!edits[p.id]))
    : [h("div", { class: "empty-note", text: "No plays in that phase yet." })]);

  const editsPanel = h("section", { class: "panel-wrap" }, [
    h("div", { class: "blueprint panel" }, [
      ...corners(),
      h("div", { class: "kicker", text: "Your edits" }),
      h("div", { class: "panel-text" }, [
        "Open any play and tap ", h("b", { text: "Edit" }), " to drag players, change "
        + "who has the ball, add steps and rewrite text. ",
        nEdited
          ? `${nEdited} play${nEdited > 1 ? "s" : ""} edited on this device.`
          : "No edits on this device yet.",
        " Edits are saved on this phone only — export them to share with the team.",
      ]),
      h("div", { class: "btn-row" }, [
        h("button", { class: "btn btn-primary", type: "button", text: "Export edits",
                      onclick: exportEdits }),
        h("button", { class: "btn", type: "button", text: "Reset all",
                      onclick: resetAllEdits }),
      ]),
      h("textarea", { class: "field-input", rows: 2,
                      placeholder: "Paste exported edits here to import",
                      oninput: (ev) => { state.importText = ev.target.value; } },
        [state.importText]),
      h("button", { class: "btn", type: "button", text: "Import pasted edits",
                    onclick: importEdits }),
      state.msg && h("div", { class: "panel-msg", text: state.msg }),
    ]),
  ]);

  const sourcesPanel = h("section", { class: "panel-wrap" }, [
    h("div", { class: "blueprint panel" }, [
      ...corners(),
      h("div", { class: "kicker", text: "Sources" }),
      h("div", { class: "panel-note" }, [
        "Each play lists what comes from which source (numbered) and what we added. Tags: ",
        h("b", { text: "Sourced" }), ", ", h("b", { text: "Partly sourced" }), ", ",
        h("b", { text: "Our addition" }),
        ". Exact player positions are always our interpretation.",
      ]),
      h("div", { class: "source-list" },
        Object.values(SOURCES).map((s) => sourceLink(s))),
    ]),
  ]);

  app.replaceChildren(head, principles,
    h("section", { style: "padding:26px 0 0" }, [chips, list]),
    editsPanel, sourcesPanel);

  // Rebuilding the row resets its scroll, so bring the active chip back into view:
  // without this, filtering by a phase off to the right hides which filter is on.
  const active = chips.querySelector('[aria-pressed="true"]');
  if (active) {
    chips.scrollLeft = active.offsetLeft - (chips.clientWidth - active.clientWidth) / 2;
  }
}

function sourceLink(s) {
  const inner = [
    h("span", { class: "t", text: s.title + (s.url ? " ↗" : "") }),
    h("span", { class: "by", text: " — " + s.by }),
  ];
  return s.url
    ? h("a", { class: "source-link", href: s.url, target: "_blank", rel: "noopener" },
         inner)
    : h("span", { class: "source-link" }, inner);
}

function playCard(p, pi, edited) {
  const st = STATUSES[p.sources.status] || ["", "transparent", "inherit"];
  const thumb = h("div", { class: "play-thumb" }, [renderThumb(p, state.settings.pitch)]);
  return h("button", {
    class: "blueprint play-card", type: "button",
    onclick: () => openPlay(pi),
  }, [
    ...corners(),
    thumb,
    h("div", { class: "play-main" }, [
      h("div", { class: "play-meta" }, [
        `${p.num} · ${p.phase}`,
        p.core && h("span", { class: "tag-core", text: "CORE" }),
        h("span", { class: "tag-src", text: st[0],
                    style: `background-color:${st[1]};color:${st[2]}` }),
        edited && h("span", { class: "tag-edited", text: "EDITED" }),
      ]),
      h("div", { class: "play-name", text: p.name }),
      h("div", { class: "play-trigger", text: p.trigger }),
    ]),
    h("div", { class: "play-chevron", text: "›", "aria-hidden": "true" }),
  ]);
}

// ── Screen: play detail ─────────────────────────────────────────────────────

function renderPlay() {
  const p = currentPlay();
  const n = p.steps.length;
  const i = clamp(state.step, 0, n - 1);
  state.step = i;

  pitch = createPitch(p, {
    onSelect: (role) => { state.sel = state.sel === role ? null : role; syncStep(); },
    onPointerDown, onPointerMove, onPointerUp,
  });

  const topbar = h("div", { class: "topbar" }, [
    h("button", { class: "topbar-back", type: "button", text: "‹ All plays",
                  onclick: () => goHome() }),
    h("div", { class: "topbar-right" }, [
      gearButton(),
      h("div", { class: "topbar-count",
                 text: `${p.num} / ${String(PLAYS.length).padStart(2, "0")}` }),
      h("button", { class: "btn-edit", type: "button",
                    "aria-pressed": String(state.edit),
                    text: state.edit ? "Done" : "Edit", onclick: toggleEdit }),
    ]),
  ]);

  const pitchGround = h("div", {
    class: "pitch-ground" + (state.edit ? " is-editing" : ""),
  }, [pitch.el]);

  const legend = h("div", { class: "legend" }, [
    h("div", { class: "legend-item" }, [h("span", { class: "swatch-us" }), "ISCA"]),
    h("div", { class: "legend-item" }, [h("span", { class: "swatch-opp" }), "Opposition"]),
    h("div", { class: "legend-item" }, [h("span", { class: "swatch-run" }), "Run"]),
    h("div", { class: "legend-item" }, [h("span", { class: "swatch-pass" }), "Pass"]),
    h("div", { class: "legend-item legend-hint", text: "Tap a player for their job" }),
  ]);

  refs.playBtn = h("button", { class: "blueprint btn-play", type: "button",
                               onclick: togglePlay }, [...corners(), h("span", {})]);
  refs.stepCount = h("div", { class: "step-count" });
  refs.prevBtn = h("button", { class: "ctl ctl-arrow", type: "button", text: "‹",
                               "aria-label": "Previous step", onclick: prevStep });
  refs.nextBtn = h("button", { class: "ctl ctl-arrow", type: "button", text: "›",
                               "aria-label": "Next step", onclick: nextStep });

  const controls = h("div", { class: "controls" }, [
    h("button", { class: "ctl", type: "button", text: "↺", "aria-label": "Restart",
                  onclick: restart }),
    refs.prevBtn, refs.playBtn, refs.nextBtn, refs.stepCount,
  ]);

  refs.scrub = h("input", { type: "range", class: "scrub", min: 0, max: n - 1,
                            step: 0.01, "aria-label": "Scrub timeline",
                            oninput: onScrub });
  refs.segments = p.steps.map((_, k) =>
    h("button", { class: "segment", type: "button",
                  "aria-label": `Go to step ${k + 1}`, onclick: () => goStep(k) },
      [h("span", {})]));

  const scrubWrap = h("div", { class: "scrub-wrap" }, [
    refs.scrub, h("div", { class: "segments" }, refs.segments),
  ]);

  refs.captionLabel = h("div", { class: "caption-label" });
  refs.captionText = h("div", { class: "caption-text" });
  const caption = h("div", { class: "blueprint caption-card" },
    [...corners(), refs.captionLabel, refs.captionText]);

  refs.selSlot = h("div", {});
  refs.jobRows = [];

  const body = h("div", { class: "play-body" }, [
    h("div", { class: "kicker kicker-accent", text: p.phase }),
    h("h2", { class: "play-head-name", text: p.name }),
    h("div", { class: "blueprint pitch-frame" }, [...corners(), pitchGround]),
    legend, controls, scrubWrap, caption, refs.selSlot,
    state.edit ? editPanel(p, n) : null,
  ]);

  app.replaceChildren(topbar, body, contentSections(p));
  syncStep();
}

function contentSections(p) {
  const jobs = Object.entries(p.jobs || {});
  refs.jobRows = jobs.map(([role, text]) =>
    h("button", { class: "job-row", type: "button", data: { role },
                  onclick: () => { state.sel = state.sel === role ? null : role;
                                   syncStep(); } }, [
      h("div", { class: "job-role", text: role }),
      h("div", { class: "job-text", text }),
    ]));

  const src = p.sources;
  const order = [];
  for (const f of src.from) for (const k of f.refs) if (!order.includes(k)) order.push(k);
  const st = STATUSES[src.status] || ["", "transparent", "inherit"];

  const prev = state.pi > 0 ? PLAYS[state.pi - 1] : null;
  const next = state.pi < PLAYS.length - 1 ? PLAYS[state.pi + 1] : null;

  return h("div", { class: "sections" }, [
    h("section", { class: "stack-14" }, [
      h("div", {}, [
        h("div", { class: "section-label", style: "margin-bottom:6px",
                   text: "When we use it" }),
        h("div", { class: "lead-line", text: p.trigger }),
      ]),
      h("div", {}, [
        h("div", { class: "section-label", style: "margin-bottom:6px",
                   text: "Why it works" }),
        h("div", { class: "body-line", text: p.why }),
      ]),
    ]),

    jobs.length ? h("section", {}, [
      h("div", { class: "section-label", text: "Who does what" }),
      h("div", { class: "jobs" }, refs.jobRows),
    ]) : null,

    h("section", {}, [
      h("div", { class: "section-label", style: "margin-bottom:10px",
                 text: "Coaching points" }),
      h("div", { class: "num-list" }, p.points.map((t, k) =>
        h("div", { class: "num-item" }, [
          h("div", { class: "n", text: String(k + 1).padStart(2, "0") }),
          h("div", { class: "t", text: t }),
        ]))),
    ]),

    h("section", {}, [
      h("div", { class: "section-label", style: "margin-bottom:10px",
                 text: "Common mistakes" }),
      h("div", { class: "num-list" }, p.mistakes.map((t) =>
        h("div", { class: "num-item" }, [
          h("div", { class: "x", text: "✕" }),
          h("div", { class: "t", text: t }),
        ]))),
    ]),

    h("section", { class: "drill" }, [
      h("div", { class: "drill-label", text: "Train it" }),
      h("div", { class: "drill-text", text: p.drill }),
    ]),

    h("section", { class: "blueprint src-panel" }, [
      ...corners(),
      h("div", { class: "src-head" }, [
        h("div", { class: "section-label", style: "margin-bottom:0",
                   text: "Where this comes from" }),
        h("span", { class: "src-status", text: st[0],
                    style: `background-color:${st[1]};color:${st[2]}` }),
      ]),
      h("div", { class: "source-list" }, order.map((k, ix) => {
        const s = SOURCES[k] || { title: k, by: "" };
        const inner = [
          h("span", { class: "n", text: String(ix + 1) }),
          h("span", {}, [
            h("span", { class: "t", text: s.title + (s.url ? " ↗" : "") }),
            h("span", { class: "by", text: " — " + s.by }),
          ]),
        ];
        return s.url
          ? h("a", { class: "src-ref", href: s.url, target: "_blank", rel: "noopener" },
               inner)
          : h("span", { class: "src-ref" }, inner);
      })),
      h("div", {}, [
        h("div", { class: "src-sub src-sub-from",
                   text: "What the sources say (paraphrased)" }),
        h("div", { class: "src-points" }, src.from.map((f) =>
          h("div", { class: "src-point" }, [
            h("span", { class: "tick", text: "✓" }),
            h("span", {}, [
              f.text + " ",
              h("span", { class: "refs",
                          text: `[${f.refs.map((k) => order.indexOf(k) + 1).join(", ")}]` }),
            ]),
          ]))),
      ]),
      src.addedByUs && src.addedByUs.length ? h("div", {}, [
        h("div", { class: "src-sub src-sub-ours",
                   text: "Added by us — not in any source" }),
        h("div", { class: "src-points" }, src.addedByUs.map((t) =>
          h("div", { class: "src-point is-ours" }, [
            h("span", { text: "+" }), h("span", { text: t }),
          ]))),
      ]) : null,
    ]),

    h("div", { class: "pager" }, [
      prev ? h("button", { class: "pager-btn", type: "button",
                           onclick: () => openPlay(state.pi - 1) }, [
        h("div", { class: "lab", text: "‹ Previous" }),
        h("div", { class: "nm", text: prev.name }),
      ]) : h("div", {}),
      next ? h("button", { class: "pager-btn pager-next", type: "button",
                           onclick: () => openPlay(state.pi + 1) }, [
        h("div", { class: "lab", text: "Next ›" }),
        h("div", { class: "nm", text: next.name }),
      ]) : h("div", {}),
    ]),
  ]);
}

// Everything on the play screen that changes when the step or selection changes,
// without rebuilding the screen.
function syncStep() {
  const p = currentPlay();
  const n = p.steps.length;
  const i = state.step;

  refs.captionLabel.textContent = i === 0 ? "Set-up" : `Step ${i + 1} of ${n}`;
  refs.captionText.textContent = p.steps[i].caption;
  refs.stepCount.textContent = `${i + 1}/${n}`;
  refs.playBtn.lastChild.textContent =
    state.auto ? "Pause" : (i === n - 1 ? "Replay" : "Play");
  refs.prevBtn.disabled = i === 0;
  refs.nextBtn.disabled = i === n - 1;
  refs.segments.forEach((s, k) => s.classList.toggle("is-done", k <= i));

  for (const row of refs.jobRows) {
    row.classList.toggle("is-sel", row.dataset.role === state.sel);
  }

  const sel = state.sel;
  if (!state.edit && sel) {
    const text = (p.jobs || {})[sel]
      || "No special job in this play — hold your shape and stay an option.";
    refs.selSlot.replaceChildren(h("div", { class: "sel-card" }, [
      h("div", { class: "sel-badge", text: sel }),
      h("div", { class: "sel-text", text }),
      h("button", { class: "sel-close", type: "button", text: "×",
                    "aria-label": "Close", onclick: () => { state.sel = null;
                                                            syncStep(); } }),
    ]));
  } else {
    refs.selSlot.replaceChildren();
  }

  if (refs.editTitle) refs.editTitle.textContent = `Editing step ${i + 1} of ${n}`;
  drawPitchFrame();
}

function drawPitchFrame() {
  if (!pitch) return;
  pitch.update({
    play: currentPlay(), step: state.step, prog: state.edit ? 1 : state.prog,
    sel: state.edit ? (state.touched && state.touched.k) : state.sel,
    edit: state.edit, trails: state.settings.trails,
    camera: state.edit ? "full" : state.settings.camera, pitch: state.settings.pitch,
  });
  const n = currentPlay().steps.length;
  const value = state.step === 0 ? 0 : state.step - 1 + state.prog;
  if (refs.scrub && document.activeElement !== refs.scrub) {
    refs.scrub.max = n - 1;
    refs.scrub.value = String(value);
  }
}

// ── Transport ───────────────────────────────────────────────────────────────

function togglePlay() {
  const n = currentPlay().steps.length;
  if (state.auto) { state.auto = false; syncStep(); return; }
  if (state.step === n - 1) {
    anim = false;
    hold = performance.now() + REPLAY_MS;
    state.step = 0;
    state.prog = 1;
  } else {
    hold = 0;
  }
  state.auto = true;
  syncStep();
}

function nextStep() {
  const n = currentPlay().steps.length;
  if (state.step >= n - 1) return;
  anim = !state.edit && !reducedMotion;
  state.auto = false;
  state.step += 1;
  state.prog = anim ? 0 : 1;
  syncStep();
}

function prevStep() {
  anim = false;
  state.auto = false;
  state.step = Math.max(0, state.step - 1);
  state.prog = 1;
  syncStep();
}

function restart() {
  anim = false;
  hold = performance.now() + OPEN_DELAY_MS;
  state.auto = !reducedMotion;
  state.step = 0;
  state.prog = 1;
  syncStep();
}

function goStep(k) {
  anim = k === state.step + 1 && !reducedMotion;
  state.auto = false;
  state.step = k;
  state.prog = anim ? 0 : 1;
  syncStep();
}

// A slider value t maps to step = ceil(t), progress = t - step + 1.
function onScrub(ev) {
  const t = parseFloat(ev.target.value);
  anim = false;
  state.auto = false;
  if (t <= 0) {
    state.step = 0;
    state.prog = 1;
  } else {
    const s = Math.ceil(t);
    state.step = s;
    state.prog = clamp(t - s + 1, 0, 1);
  }
  syncStep();
}

function advance(dt) {
  const n = currentPlay().steps.length;
  const sp = state.settings.speed || 1;
  const now = performance.now();

  if (anim) {
    state.prog = Math.min(1, state.prog + (dt * sp) / STEP_MS);
    if (state.prog >= 1) {
      anim = false;
      hold = now + (state.step === n - 1 ? HOLD_LAST_MS : HOLD_MS) / sp;
      syncStep();
    } else {
      drawPitchFrame();
    }
  } else if (state.auto && now > hold) {
    if (state.step < n - 1) {
      anim = !reducedMotion;
      state.step += 1;
      state.prog = anim ? 0 : 1;
      if (!anim) hold = now + HOLD_MS / sp;
      syncStep();
    } else if (state.settings.loop) {
      state.step = 0;
      state.prog = 1;
      hold = now + HOLD_MS / sp;
      syncStep();
    } else {
      state.auto = false;
      syncStep();
    }
  }
}

let lastTs = 0;
function loop(ts) {
  const dt = lastTs ? Math.min(MAX_FRAME_MS, ts - lastTs) : 16;
  lastTs = ts;
  if (state.screen === "play" && !state.edit) advance(dt);
  requestAnimationFrame(loop);
}

// ── Navigation ──────────────────────────────────────────────────────────────

function openPlay(pi, fromHistory) {
  anim = false;
  hold = performance.now() + OPEN_DELAY_MS;
  state.screen = "play";
  state.pi = pi;
  state.step = 0;
  state.prog = 1;
  state.auto = !state.edit && !reducedMotion;
  state.sel = null;
  state.touched = null;
  state.msg = "";
  writeJSON(VIEW_KEY, { screen: "play", id: PLAYS[pi].id });
  if (!fromHistory) setHash("play", pi);
  render();
  window.scrollTo(0, 0);
}

function goHome(fromHistory) {
  anim = false;
  state.screen = "home";
  state.auto = false;
  state.sel = null;
  writeJSON(VIEW_KEY, { screen: "home" });
  if (!fromHistory) setHash("home", state.pi);
  render();
  window.scrollTo(0, 0);
}

function render() {
  pitch = null;
  refs = {};
  if (state.screen === "home") renderHome();
  else renderPlay();
}

// ── Edit mode ───────────────────────────────────────────────────────────────

function toggleEdit() {
  anim = false;
  state.edit = !state.edit;
  state.auto = false;
  state.prog = 1;
  state.sel = null;
  state.touched = null;
  render();
}

function onPointerDown(ev, k, team) {
  if (!state.edit) return;
  ev.stopPropagation();
  try { pitch.el.setPointerCapture(ev.pointerId); } catch (e) { /* not captureable */ }
  const steps = currentPlay().steps;
  const i = state.step;
  const from = steps[i][team][k];
  // Later steps where this player has not moved yet follow the drag, up to the first
  // step where they do something different.
  const follow = [];
  for (let j = i + 1; j < steps.length; j++) {
    const v = steps[j][team][k];
    if (v && v[0] === from[0] && v[1] === from[1]) follow.push(j);
    else break;
  }
  drag = { k, team, follow, start: pitch.toPitch(ev), moved: false };
  state.touched = { k, team };
  drawPitchFrame();
  syncEditButtons();
}

function onPointerMove(ev) {
  if (!drag || !state.edit) return;
  const q = pitch.toPitch(ev);
  if (!q || !drag.start) return;
  if (!drag.moved && Math.hypot(q[0] - drag.start[0], q[1] - drag.start[1]) < 0.8) return;
  drag.moved = true;
  const steps = currentPlay().steps;
  for (const j of [state.step, ...drag.follow]) steps[j][drag.team][drag.k] = q;
  drawPitchFrame();
}

function onPointerUp() {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (!d.moved) {
    // A tap rather than a drag hands that player the ball, through any later steps
    // that still had the old holder.
    const steps = currentPlay().steps;
    const i = state.step;
    const old = steps[i].ballHolder;
    steps[i].ballHolder = d.k;
    for (let j = i + 1; j < steps.length && steps[j].ballHolder === old; j++) {
      steps[j].ballHolder = d.k;
    }
  }
  persistCurrent();
  drawPitchFrame();
}

function fieldValue(p, f) {
  if (f === "points" || f === "mistakes") return (p[f] || []).join("\n");
  if (f === "jobs") {
    return Object.entries(p.jobs || {}).map(([r, t]) => `${r}: ${t}`).join("\n");
  }
  return p[f] || "";
}

function setField(f, v) {
  const p = currentPlay();
  if (f === "points" || f === "mistakes") {
    p[f] = v.split("\n").map((s) => s.trim()).filter(Boolean);
  } else if (f === "jobs") {
    const out = {};
    for (const line of v.split("\n")) {
      const m = line.match(/^\s*([A-Za-z]{1,4})\s*[:\-–]\s*(.+)$/);
      if (m) out[m[1].toUpperCase()] = m[2].trim();
    }
    p.jobs = out;
  } else {
    p[f] = v;
  }
  persistCurrent();
}

function editPanel(p, n) {
  refs.editTitle = h("div", { class: "kicker kicker-accent",
                              text: `Editing step ${state.step + 1} of ${n}` });
  refs.removeOppSlot = h("div", { style: "display:contents" });

  const panel = h("div", { class: "blueprint edit-panel" }, [
    ...corners(),
    refs.editTitle,
    h("div", { class: "panel-note", text:
      "Drag a player to move them in this step. Later steps follow until that player "
      + "next moves. Tap a player to give them the ball. Use ‹ › to move between steps." }),
    h("div", { class: "edit-grid" }, [
      h("button", { class: "btn", type: "button", text: "+ Add step after",
                    onclick: addStep }),
      h("button", { class: "btn", type: "button", text: "Delete this step",
                    onclick: deleteStep }),
      h("button", { class: "btn", type: "button", text: "+ Add opponent",
                    onclick: addOpponent }),
      refs.removeOppSlot,
    ]),
    h("label", { class: "edit-field" }, [
      h("span", { text: "Step caption" }),
      h("textarea", { class: "field-input", rows: 3,
                      oninput: (ev) => {
                        currentPlay().steps[state.step].caption = ev.target.value;
                        refs.captionText.textContent = ev.target.value;
                        persistCurrent();
                      } }, [p.steps[state.step].caption]),
    ]),
    h("div", { class: "edit-sub", text: "Play text" }),
    ...EDIT_FIELDS.map(([f, label, rows]) =>
      h("label", { class: "edit-field" }, [
        h("span", { text: label }),
        h("textarea", { class: "field-input", rows,
                        oninput: (ev) => setField(f, ev.target.value) },
          [fieldValue(p, f)]),
      ])),
    h("button", { class: "btn-link", type: "button",
                  text: "Reset this play to the original", onclick: resetPlay }),
  ]);
  syncEditButtons(panel);
  return panel;
}

// The "Remove opponent" button only exists once an opponent has been touched.
function syncEditButtons() {
  if (!refs.removeOppSlot) return;
  const canRemove = state.edit && state.touched && state.touched.team === "opp";
  refs.removeOppSlot.replaceChildren(canRemove
    ? h("button", { class: "btn", type: "button", text: "Remove opponent",
                    onclick: removeOpponent })
    : document.createComment(""));
}

function addStep() {
  const p = currentPlay();
  const copy = JSON.parse(JSON.stringify(p.steps[state.step]));
  copy.caption = "New step — describe what happens.";
  p.steps.splice(state.step + 1, 0, copy);
  persistCurrent();
  state.step += 1;
  state.prog = 1;
  render();
}

function deleteStep() {
  const p = currentPlay();
  if (p.steps.length < 2) {
    alert("A play needs at least one step.");
    return;
  }
  if (!confirm(`Delete step ${state.step + 1}?`)) return;
  p.steps.splice(state.step, 1);
  persistCurrent();
  state.step = Math.min(state.step, p.steps.length - 1);
  state.prog = 1;
  render();
}

function addOpponent() {
  const p = currentPlay();
  const k = "x" + Date.now().toString(36).slice(-4);
  for (let j = state.step; j < p.steps.length; j++) {
    p.steps[j].opp[k] = [...CENTRE_SPOT];
  }
  persistCurrent();
  state.touched = { k, team: "opp" };
  drawPitchFrame();
  syncEditButtons();
}

function removeOpponent() {
  const p = currentPlay();
  const k = state.touched && state.touched.k;
  if (!k) return;
  if (p.steps.slice(state.step).some((s) => s.ballHolder === k)) {
    alert("Give the ball to someone else first — this opponent has it in this or a "
          + "later step.");
    return;
  }
  for (let j = state.step; j < p.steps.length; j++) delete p.steps[j].opp[k];
  persistCurrent();
  state.touched = null;
  drawPitchFrame();
  syncEditButtons();
}

function resetPlay() {
  const p = currentPlay();
  if (!confirm(`Reset “${p.name}” to the original version?`)) return;
  const all = loadEdits();
  delete all[p.id];
  writeJSON(EDIT_KEY, all);
  Object.assign(p, JSON.parse(ORIGINALS[p.id]));
  state.step = 0;
  state.prog = 1;
  state.touched = null;
  render();
}

// ── Export / import / reset ─────────────────────────────────────────────────

function exportEdits() {
  const text = JSON.stringify(loadEdits());
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => {});
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = "isca-playbook-edits.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
  state.msg = "Edits downloaded and copied to the clipboard.";
  render();
}

function importEdits() {
  try {
    const obj = JSON.parse(state.importText);
    const ok = Object.fromEntries(Object.entries(obj)
      .filter(([k, e]) => ORIGINALS[k] && validEdit(e)));
    if (!Object.keys(ok).length) throw new Error("nothing usable");
    const all = { ...loadEdits(), ...ok };
    writeJSON(EDIT_KEY, all);
    applyEdits(all);
    state.importText = "";
    state.msg = `Imported edits for ${Object.keys(ok).length} play(s).`;
  } catch (e) {
    state.msg = "That doesn’t look like a valid edits file.";
  }
  render();
}

function resetAllEdits() {
  if (!confirm("Reset every play to the original version? This removes all edits on "
               + "this device.")) return;
  try { localStorage.removeItem(EDIT_KEY); } catch (e) { /* nothing to clear */ }
  applyEdits({});
  state.msg = "All plays reset.";
  render();
}

// ── Settings sheet ──────────────────────────────────────────────────────────

function gearButton() {
  return h("button", { class: "btn-gear", type: "button", "aria-label": "Settings",
                       onclick: openSettings }, [gearIcon()]);
}

function gearIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = '<circle cx="12" cy="12" r="3.2"></circle>'
    + '<path d="M12 2.6v2.6M12 18.8v2.6M21.4 12h-2.6M5.2 12H2.6'
    + 'M18.6 5.4l-1.8 1.8M7.2 16.8l-1.8 1.8M18.6 18.6l-1.8-1.8M7.2 7.2L5.4 5.4"></path>';
  return svg;
}

function segGroup(options, current, onPick) {
  return h("div", { class: "seg-group" }, options.map(([value, label]) =>
    h("button", { class: "seg-opt", type: "button",
                  "aria-pressed": String(current === value), text: label,
                  onclick: () => onPick(value) })));
}

function openSettings() {
  const s = state.settings;
  // Reopening keeps the sheet's pressed states honest without a second render path.
  const refresh = () => { saveSettings(); close(); openSettings();
                          if (state.screen === "play") drawPitchFrame(); };

  const sheet = h("div", { class: "sheet", role: "dialog", "aria-modal": "true",
                           "aria-label": "Settings",
                           onclick: (ev) => ev.stopPropagation() }, [
    h("div", { class: "sheet-head" }, [
      h("div", { class: "sheet-title", text: "Settings" }),
      h("button", { class: "sel-close", type: "button", text: "×",
                    "aria-label": "Close",
                    style: "color:var(--color-text)",
                    onclick: () => close() }),
    ]),
    h("div", { class: "setting" }, [
      h("div", { class: "setting-label", text: `Animation speed — ${s.speed}×` }),
      segGroup([[0.5, "0.5×"], [0.75, "0.75×"], [1, "1×"], [1.5, "1.5×"], [2, "2×"]],
               s.speed, (v) => { s.speed = v; refresh(); }),
    ]),
    h("div", { class: "setting" }, [
      h("div", { class: "setting-label", text: "Loop" }),
      segGroup([[true, "On"], [false, "Off"]], s.loop, (v) => { s.loop = v; refresh(); }),
    ]),
    h("div", { class: "setting" }, [
      h("div", { class: "setting-label", text: "Camera" }),
      segGroup([["follow", "Follow ball"], ["full", "Whole pitch"]], s.camera,
               (v) => { s.camera = v; refresh(); }),
    ]),
    h("div", { class: "setting" }, [
      h("div", { class: "setting-label", text: "Pitch colour" }),
      segGroup([["steel", "Steel"], ["turf", "Turf"]], s.pitch,
               (v) => { s.pitch = v; refresh(); if (state.screen === "home") render(); }),
    ]),
    h("div", { class: "setting" }, [
      h("div", { class: "setting-label", text: "Movement trails" }),
      segGroup([[true, "Show"], [false, "Hide"]], s.trails,
               (v) => { s.trails = v; refresh(); }),
    ]),
  ]);

  const backdrop = h("div", { class: "sheet-backdrop",
                              onclick: () => close() }, [sheet]);
  function close() {
    backdrop.remove();
    document.removeEventListener("keydown", onKey);
  }
  function onKey(ev) {
    if (ev.key === "Escape") close();
  }
  document.addEventListener("keydown", onKey);
  document.body.appendChild(backdrop);
}

// ── Version badge ───────────────────────────────────────────────────────────

function renderVersionBadge() {
  document.body.appendChild(h("button", {
    class: "version-badge", type: "button", text: VERSION, title: "Changelog",
    onclick: showChangelog,
  }));
}

function showChangelog() {
  const panel = h("div", { class: "changelog",
                           onclick: (ev) => ev.stopPropagation() }, [
    h("h2", { text: "Changelog" }),
    ...CHANGELOG.map((e) => h("section", {}, [
      h("h3", {}, [e.version + " ", h("span", { class: "muted", text: e.date })]),
      h("ul", {}, e.notes.map((n) => h("li", { text: n }))),
    ])),
  ]);
  const overlay = h("div", { class: "changelog-overlay",
                             onclick: () => close() }, [panel]);
  function close() {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  }
  function onKey(ev) {
    if (ev.key === "Escape") close();
  }
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
}

// ── Boot ────────────────────────────────────────────────────────────────────

async function boot() {
  const res = await fetch(`data/plays.json?v=${STAMP}`);
  const data = await res.json();
  PLAYS = data.plays;
  SOURCES = data.sources;
  STATUSES = data.sourceStatuses;
  for (const p of PLAYS) ORIGINALS[p.id] = JSON.stringify(editableFields(p));
  applyEdits(loadEdits());

  const fromHash = routeFromHash();
  if (fromHash !== null) {
    state.screen = "play";
    state.pi = fromHash;
    hold = performance.now() + OPEN_DELAY_MS;
    state.auto = !reducedMotion;
  } else {
    const saved = readJSON(VIEW_KEY, null);
    const i = saved && saved.screen === "play"
      ? PLAYS.findIndex((p) => p.id === saved.id) : -1;
    if (i >= 0) {
      state.screen = "play";
      state.pi = i;
      hold = performance.now() + OPEN_DELAY_MS;
      state.auto = !reducedMotion;
      history.replaceState(null, "", `#/play/${PLAYS[i].id}`);
    }
  }

  render();
  renderVersionBadge();
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  console.error(err);
  app.replaceChildren(h("div", { class: "panel-wrap" }, [
    h("div", { class: "blueprint panel" }, [
      ...corners(),
      h("div", { class: "kicker", text: "Could not load the plays" }),
      h("div", { class: "panel-text", text:
        "Check your connection and reload. Once the app has opened online, it works "
        + "offline from then on." }),
    ]),
  ]));
});

// Register the service worker so the playbook installs and works pitch-side with no
// signal. The relative path resolves on the GitHub Pages /isca-playbook/ subpath.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Service worker registration failed:", err);
    });
  });
}
