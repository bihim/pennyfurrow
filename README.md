# Pennyfurrow

A small pixel farming sim in **one file**: `index.html`. Start with bare grass and one
seed, and end up with twelve plots you tilled yourself, fenced pasture, sheds, hired
hands and a market you have learned to read.

It is built to teach the loop behind farming games: water and weather, animals that
need feed and water, land you have to place, and a market where prices move every day
and produce rots if you sit on it.

No build step, no dependencies, no network calls. Everything (sprites, sound, saves)
is generated in the page — the art is drawn at twice the old pixel density and rounded
with EPX. Open the file and play.

```
xdg-open index.html      # or: python3 -m http.server 8000
```

## How it plays

- **Tap the farm** to walk there and act. **Hand** does the obvious thing: harvest if
  ripe, plant if empty, water if dry.
- **Can** waters (refill at the well), **Seeds** plants the selected crop, **Feed**
  feeds animals once you own some.
- Keyboard: `WASD`/arrows walk, `E` act, `1-4` tools, `V` flips flat/isometric, `Esc`
  closes a panel. The keys follow the **screen**, so `D` walks right in both views.
- **Nothing is placed for you.** Open **Build**, pick plot, coop, barn, cottage, trough,
  fence or gate, then tap where it goes. A ghost shows what fits; red means blocked.
  Pick **Remove** to take fences and buildings back up (half refund).
- **Fences** block you and your animals; a **gate** lets you through and keeps them in.
  Crops left outside a fence get eaten by any hungry animal that wanders over.
- **Weather** runs sunny / cloudy / rainy / stormy. Rain waters every plot and fills the
  troughs; sun dries the soil faster. The goal chip tells you what the farm needs next.
- **Animals** have a health bar. No feed, no water, or a storm they are left out in,
  and it drops; empty and the animal dies. Feeding restores it, a filled trough keeps
  them watered, rain counts as water. They go into their shed on their own at night and
  in a storm, and the Animals sheet can bring them in or let them out by hand. Nothing
  can die while the game is closed, because the clock does not run then.
- **Produce collects in a basket** by the shed. Tap the shed to gather the eggs, wool
  or milk waiting there.
- **Cottage**: tap it to sleep through to morning. **Villagers** (Mara, Tomas, Ivy) ask
  for one delivery a day at about 1.4× the market, and head home once you deliver.
- **Hired hands** (the Hands panel) water, harvest, plant or tend your animals for a
  daily wage, paid at dawn. Miss a wage and they walk off the farm.
- **Isometric view**: the `V` key, the `2D`/`ISO` button at the lower right, or the ☰
  menu. Same world, same saves — the renderer takes the scene as plain data, so a real
  3D view can be hung off the same seam later.
- **Day length** is yours to set in ☰ (2.5 / 5 / 10 / 20 real minutes a farm day), and
  the clock reads in 12-hour time.
- **Move the map**: drag it with the mouse or a finger, zoom with the wheel, a pinch or
  the `+` / `−` buttons at the lower right; `◎` re-centres on the farmer. Walking with
  the keyboard, or arriving where you tapped, resumes following. A ring of woods around
  the fields gives the map somewhere to be dragged to; nothing happens out there.
- The goal chip at the top always shows the next step; 14 goals take you from first
  seed to full farm, then free play.
- **The farm only runs while you are looking at it.** Close the tab, switch away or
  press **P** and the clock stops; come back and it carries on from exactly there.
  The pause button sits with the map controls at the lower right.
- **Your first cottage is free.** Build it wherever you like.
- **You can go inside.** Tap the cottage, the coop or the barn and the screen fades to
  black, then you are standing in the room: a bed to sleep in, a table, a window and a
  lit hearth at home; nest boxes with today's eggs, a feed sack, a water bowl and your
  animals on the straw in the sheds. Everything in there is tappable — collect from the
  nest, feed everyone at once, sleep till morning. The door (or `Esc`) takes you out.
- **The day change plays as a scene break**: the screen goes black, the new day and its
  weather are named, then it comes back up. Sleeping in the bed does the same.
- **Storms and nightfall send the animals into their shed** — a chicken with a coop or
  a cow with a barn takes cover on its own, and a little badge on the shed shows how
  many are inside. An animal with nowhere to go stays out in it.
- **Plant what you want**: the strip above the tools lists every seed you hold, plus
  **Auto**, which sows whatever pays best per minute. Tapping the Plant tool again
  toggles Auto.
- A broke player can always get a free wheat seed from the market panel.

## Sound

All audio is synthesised in the page — no files. Three buses with their own volume
sliders in the ☰ menu, plus an overall slider and the mute button in the HUD:

- **Effects** — planting, digging, watering, harvesting, coins, building, UI clicks and
  footsteps that change with the ground (grass, path, tilled soil) and fire by distance
  walked, not on a timer. Animals answer when you feed or collect.
- **Nature** — a low wind bed under everything, with birds and gusts through the day and
  crickets (plus the odd owl) at night, switched by the same clock that tints the screen.
- **Music** — a slow, sparse, generated piece: soft bell notes wandering a pentatonic
  scale over an occasional pad, through a long echo. Phrases start a second after your
  first tap and never leave a long silence. It can be turned off on its own.

Audio only starts after your first tap or key press (browsers require that) and is
suspended while the tab is hidden.

## Content

| Crop | Seed | Grows | Sells | Unlocks at |
|---|---|---|---|---|
| Wheat | 5 | 25s | 14 | start |
| Carrot | 14 | 50s | 38 | 3 harvests |
| Potato | 26 | 85s | 74 | 10 |
| Corn | 48 | 135s | 140 | 20 |
| Tomato | 74 | 150s | 92 ×4 picks | 32 |
| Strawberry | 96 | 140s | 78 ×5 picks | 45 |
| Pumpkin | 150 | 310s | 500 | 60 |

Animals: chicken (eggs, eats wheat), sheep (wool, eats corn), cow (milk, eats potatoes).
Buildings: coop, barn, bigger watering can, sprinkler (auto-water), feed silo
(auto-feed), collector (auto-gather).

Kept watered, later crops always earn more per minute than earlier ones, and no crop
dominates by more than ~1.2×; the trade is attention (many quick picks) versus idle time (pumpkins).

## The market

- Every good has a **list price**. Each morning demand moves it between 0.72× and 1.38×
  of that, then drifts back towards normal — a spike today is usually gone in a few days.
- The **Prices** tab in the market shows what everything fetches now, how far that is
  from list, a 14-day history bar chart, the shelf life and how old your own stock is.
- **Produce ages.** Milk keeps 4 days, strawberries 5, tomatoes 7, eggs 10, wheat 30,
  wool 60. Past the shelf life it loses value by the day; at twice the shelf life it is
  thrown out, oldest stock first.
- **Sell what you choose**: every row in the Sell tab has a slider, so 15 of your 20
  corn can go while the rest waits for a better day.
- Hands cost a wage every morning whether or not there was work for them — the first
  lesson in fixed costs.

## Saving

`localStorage` key `pixelfarm.v1.save`, autosaved every 8 seconds and on tab hide.
Corrupt or foreign saves are repaired or ignored rather than crashing. Reset the farm
from the ☰ menu (two taps).

## Tests

```
node tests/logic-tests.mjs      # 109 checks: rules, economy, saves, pacing
node tests/browser-tests.mjs    # 180 checks: real clicks, touches, placement, weather,
                                #             animal health, shelter, interiors, the
                                #             day cut, pause, the seed picker, the
                                #             market and spoilage, hands,
                                #             the isometric view, footsteps and audio
                                #             levels, in headless Chrome
```

Audio is checked by signal level (an `AnalyserNode` taps each bus), not by ear: every
sound is measured solo at the default mix, and the full mix is checked for clipping.

The browser suite finds Chrome automatically (or set `CHROME=/path/to/chrome`), serves
the folder itself, and drops screenshots in `/tmp/pixelfarm-shots`.

## Where it lives

- **Play it:** <https://bihim.github.io/pennyfurrow/>
- **Repo:** <https://github.com/bihim/pennyfurrow> (GitHub Pages serves `main`, root folder)

`WORKLOG.md` is the running record of what is built, what was decided and why, and
what is still open — read that first if you are picking this up cold.

## Hosting

This folder is its own git repo, pushed to `bihim/pennyfurrow` and served by GitHub
Pages from `main`. The parent `~/Documents/Projects` repo no longer tracks these files,
so GitHub is the backup now.

- **Vercel** — `vercel` from this folder, or import it as a project with the root
  directory set to `pixel_farming_simulator`. No framework, no build command; it is a
  static file.
- **GitHub Pages** — Pages serves a repository, so this folder needs its own:
  ```
  cd pixel_farming_simulator
  git init && git add . && git commit -m "Pennyfurrow"
  gh repo create pennyfurrow --public --source=. --push
  ```
  then enable Pages on the `main` branch, root folder. (Creating a repo here makes it a
  nested repo inside `Projects`; if the parent's daily backup should keep tracking these
  files, publish from a copy outside `Projects` instead.)
