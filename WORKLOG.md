# Pennyfurrow — work log

A running record so a fresh session can pick this up cold. Newest section last.

## What this is

One file, `index.html` (~145 KB), no build step, no dependencies, no network calls.
Everything — sprites, sound, saves — is generated in the page. Two test suites in
`tests/` drive it: a Node DOM-stub harness and a headless-Chrome CDP suite.

## Ground rules that must not be broken

- **Single file.** No bundler, no CDN, no assets on disk. Art is drawn in code and
  upscaled with EPX; audio is WebAudio synthesis.
- **`SAVE_VER` stays `1`.** `load()` rejects any other version and would wipe a farm.
  Every new state field must be added to **both** `freshState()` and `load()`, with a
  `num()` / `obj()` clamp and a sane default for old saves.
- **Goals may only be appended** to `QUESTS`: `S.quest` is an index into it.
- Both suites must stay green before anything is called done:
  `node tests/logic-tests.mjs` and `node tests/browser-tests.mjs`.

## Architecture notes

- **Render seam.** `sceneItems()` returns plain data (`{k,x,y,w,d,h,...}`). A view
  object supplies `project / unproject / pick / bounds / farmBounds / sortKey /
  drawGround / drawItem`. `FLAT` and `ISO` implement it; `VM` points at the live one
  and `setView(id)` swaps them, saving the choice in `S.view`. A real 3D renderer
  would be a third object on the same seam — nothing else needs to change.
- **Camera** works in projected space: `cam`, `view{scale,w,h,zoom,free,refollow}`,
  `camRange()` reads `VM.bounds()` / `VM.farmBounds()`. `fitCanvas()` snaps the scale
  to whole device pixels and then shrinks it if the viewport floor would overflow the
  stage (that overflow was a real bug: the canvas covered the toolbar on phones).
- **World model is free placement.** `S.plots`, `S.bld`, `S.fences` are lists of
  placed things; `PLACE` describes footprints; `startPlace / doPlace / endPlace`
  drive the ghost preview. `PLOT_SPOTS` only survives to migrate old saves.
- **Time.** `frame()` advances the world only while the tab is visible and unpaused —
  no offline catch-up at all (deliberate: see below). `stepWorld(dt, offline)` still
  takes the flag because the tests use it to fast-forward.
- **Input.** `targetAt(px,py)` is the single source of truth for taps, the cursor and
  the hover label. `VM.pick()` converts a screen point to a world point (in ISO it
  hit-tests tall items front-to-back first).

## Done

Earlier sessions:
1. Base game: 7 crops, 3 animals, buildings, 14 goals, localStorage save, WebAudio.
2. Density pass (`RES = 2`, EPX upscaling, 32 px tiles), map panning and zoom,
   scenery margin of woods.
3. Audio engine: sfx / music / nature buses, footsteps by distance walked, generative
   music, nature ambience, volume sliders.
4. On-canvas tool dock, hover cursor + tile highlight + hint label.

This session:
5. Free placement of plots, coop, barn, cottage, trough, fences and gates, with a
   ghost preview and a Remove mode (half refund).
6. Fences block the player and animals; gates let only the player through.
7. Weather (sun / cloud / rain / storm) with rain watering plots and filling troughs,
   plus an `advice()` line driving the goal chip.
8. Produce collects in a basket by the shed (`S.nest`), collected by tapping the shed.
9. Animal health: hunger and thirst drain `a.hp`, an empty bar kills, a health bar
   shows over the animal. Hungry loose animals eat unfenced crops.
10. Villagers (Mara, Tomas, Ivy) with one order a day; they walk off the farm once
    the order is delivered and are back the next morning.
11. Hired hands (waterer, harvester, planter, herder) that work on a daily wage, paid
    at dawn; unpaid hands leave.
12. Market: prices drift daily (0.72x–1.38x, mean-reverting) with a 14-day history,
    goods age in dated FIFO stacks and lose value past their shelf life, a Prices tab
    that explains all of it, and a slider to sell part of a stack.
13. Isometric view on the render seam: `V`, the `2D`/`ISO` button or the menu.
    Keyboard movement is screen-relative, so `D` walks right in both views.
14. Pause (`P` or the button) and no background time: the farm freezes when the tab
    is hidden or closed and resumes exactly where it was.
15. First cottage is free; storms and night send animals into their shed.
16. Seed picker strip above the tools: pick a seed, or Auto (best coins per minute).
17. Settings: day length (2.5 / 5 / 10 / 20 min), 12-hour clock, pixel icons, reset.
18. Tests rewritten for all of it: 109 logic checks, 180 browser checks, screenshots
    in `/tmp/pixelfarm-shots` (desktop, phone, isometric).
19. Named **Pennyfurrow**, pushed to <https://github.com/bihim/pennyfurrow> and served
    at <https://bihim.github.io/pennyfurrow/>.

## Deliberate decisions

- **No offline progress.** The user asked for it: the farm waits. `OFFLINE_CAP` and
  `simulate()` still exist for the tests and for the old-save migration path.
- Animals cannot die while the game is closed, because the clock does not run.
- Villagers leave after a delivery rather than lingering with nothing to say.
- `PLOT_SPOTS` is kept only as a migration table and as a convenient grid for tests.

## Added after the first deploy

20. **Day cut.** `startCut(title, line, fn, hold)` fades the screen to black, runs a
    callback while it is dark, names the new day, then fades back. Day rollover and
    sleeping both use it; it runs on frame time, so it plays even while paused.
21. **Interiors.** `inside` holds `{t, b, camX, camY, free}`. While it is set, `render()`
    draws `drawInside()` in screen space instead of the world, and taps go to
    `insideTap()`. `insideLayout()` is the single source of the room's geometry, read
    by both the drawing and the hit tests, so what you tap is what you see. Rooms:
    cottage (bed → sleep, table → goals, hearth, window → the weather), coop and barn
    (nest → collect, feed sack → feed everyone here, water bowl, the herd on the straw
    with health bars and hunger marks). The door or `Esc` leaves, through the same cut.

## Reviewed and fixed after the first deploy

An advisor pass on the live build found these; all are fixed and covered by tests:

- Sheltering animals walked into the solid shed footprint and could never leave, and
  ignored fences on the way. They now stand on a free door tile, path around fences,
  and an `unstick()` rule frees anything already standing where it should not be.
- The free cottage still read "300 coins" in the Build sheet, and removing it refunded
  150 — an unlimited coin loop. The sheet reads the real price, and the refund is half
  of what was actually paid (`S.b.paidHome`).
- A chosen seed silently fell back to the best seed when the packet ran out. It now
  says so and opens the seed shop; only `auto` substitutes. The hired Planter follows
  the same choice, and the choice is saved in `S.seed`.
- Isometric art was anchored at the front corner of each footprint, so sprites sat left
  of their base. `isoAnchor()` takes screen x from the centre and screen y from the
  front edge. The margin woods are baked flat for the flat view and stood up as scene
  items in the isometric one (`marginTrees()`); `bgKey` resets on a view change.
- Storms now cost health for animals left outside, so shelter means something, and the
  Animals sheet can bring them in or let them out by hand.

## Requested but not built

Asked for in conversation, not done:

- More content: extra crops, animals and buildings (beehive and honey, a pond and
  fishing, a greenhouse, decorations) and about six more goals (append only).
- Per-plot crop timers drawn on the canvas, and a minimap.
- Seasons layered on top of the weather.

## Other ideas

- Export / import of a save as text.
- A real 3D renderer on the existing view seam.
- Sound for rain and storms (the weather is currently silent).
