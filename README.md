# ISCA Playbook

A mobile-first, installable playbook for the ISCA Hockey 4th XI: 14 animated 4-3-3 plays
covering how we build out from the back, progress through midfield, attack, press, defend
and handle transitions.

**Live:** https://philoutram.github.io/isca-playbook/

Players study it on their phones; the captain uses it at training. It installs as a PWA
and works offline, so it opens pitch-side with no signal.

## What's in it

- **Home** - the four things we always do, a phase filter (All / Core / Build / Progress /
  Attack / Press / Defend / Transition) and all 14 plays, each with a mini pitch showing
  final positions and the ball path.
- **Play detail** - an animated SVG pitch with a follow camera, play/pause, step controls
  and a scrub bar; tap any player for their job; then when to use it, why it works, who
  does what, coaching points, common mistakes, a training drill, and a source panel saying
  which outside source each point came from and what we added ourselves.
- **Edit mode** - drag players, tap a player to give them the ball, add or delete steps,
  add or remove opponents, and rewrite every piece of text. Edits save to this device and
  export as JSON to share with the team.
- **Settings** - animation speed, loop, follow or whole-pitch camera, steel or turf pitch,
  and movement trails.

## Running it locally

A service worker needs http, so open it through a server rather than from the file system:

```bash
pnpm dlx serve .
```

## The files

| File | What it is |
|---|---|
| `index.html` | The shell. Fonts, manifest and the versioned script and style tags. |
| `styles.css` | The "Industry" design system: square corners, hairline borders, "+" registration marks, steel blue on light grey. |
| `app.js` | State, routing, both screens, edit mode, export and import. |
| `pitch.js` | The SVG pitch: markings, zones, players, ball, trails and the follow camera. |
| `data/plays.json` | All 14 plays and 68 steps, plus the source library. The source of truth. |
| `sw.js` | Offline cache. The page is network-first; everything else is cache-first behind a `?v=` stamp. |
| `version.js` | `VERSION` and the changelog shown by the badge. |

## The data model

The pitch is in metres. `x` runs 0-55 across (left touchline = 0) and `y` runs 0-91.4
along it, with our back-line at 0 and us attacking upwards, so drawing flips y:
`svgY = 91.4 - y`.

Each entry in `steps[]` is a **full snapshot**, not a delta:

```json
{
  "caption": "RCH plays to LCH...",
  "ballHolder": "LCH",
  "ours": { "GK": [27.5, 3], "LB": [5.1, 20.2], "...": [0, 0] },
  "opp":  { "f1": [21.6, 16.9], "...": [0, 0] }
}
```

Our eleven roles are GK, LB, LCH, RCH, RB, LM, CM, RM, LW, CF and RW. Opposition ids are
arbitrary and unlabelled. `ballHolder` is a key in either `ours` or `opp`.

`zones[]` draws teaching overlays: `{k:'box',x0,x1,y0,y1,label}` is a dashed rectangle,
`{k:'band',y0,y1,label,hi}` a horizontal third, and `{k:'line',y,label}` a dashed line
across the pitch.

Plays 01-04 come from the captain's club slides. Their labels map to the app's:
SW -> RCH, CB -> LCH, LF/RF -> LW/RW.

## Sources

Every play's source panel stays honest: each point is attributed to numbered sources, and
"Added by us" lists what isn't in any source. Exact player positions are always our
interpretation.

## Publishing a change

Bump `VERSION` in `version.js` and prepend a changelog entry, then move the `?v=` stamps
with it in three places - `index.html`, the imports at the top of `app.js`, and `V` in
`sw.js` - so returning visitors don't get new HTML with old cached scripts. Then re-run
the publish script.
