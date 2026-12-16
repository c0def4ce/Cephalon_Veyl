# Website design refactor — Operational Interface

## Scope

Local refactor of the public site served at `https://cephalon-veyl.c0def4ce.workers.dev/`. No deploy or remote Cloudflare change was made.

The reference image `dashboard_update_goal.png` is a design target only; the written direction in the request is treated as the source of truth. The image remains untracked and excluded from assets by `.assetsignore` (`/*.png`).

## Files changed

- `styles.css`: appended section 13, “Veyl Operational Interface”. This is an override layer: the original component rules stay in place, so selectors used by `app.js` are unchanged.
- `index.html`: pre-paint dark default, theme-color update, skip link, main landmark, and accessible navigation button state.
- `app.js`: dark default preference, theme-color update, and `setNavOpen()` so the tablet/mobile menu exposes `aria-expanded`/`aria-label`.
- `bot/test/site-design.test.js`: static checks for the design contract.

## Design mapping

- **Black/gunmetal surfaces:** new `--bg`, `--surface-0..3` tokens; panels and cards use layered gradients plus inset highlights and deeper shadows.
- **Restrained gold detailing:** `--line` / `--line-strong` are gold-derived and used for dividers, borders, eyebrows, timer labels, and header rules.
- **Deep red emissive states:** `--red`, `--red-bright`, `--red-soft` drive active nav, pulse indicators, focus rings, active chips/toggles, live telemetry, scanline, and primary actions. Effects are small and low-opacity rather than full-surface glows.
- **Typography:** Barlow Condensed headings and Rajdhani body copy are retained, with larger heading sizes, wider tracking on interface labels, and 16px body text.
- **Orbiter background:** darker overlays over the existing `assets/warframe/prime/orbiter.jpg`; lower ambient opacity and reduced saturation/brightness so text stays dominant.
- **Telemetry/world-state panels:** metric cards, event rows, console tiles, relay health, world-event cards, and tables now use the same surface/border/typography tokens.
- **Subtle motion:** `veylPulse` for status dots and `veylScan` for the hero. Both are disabled by `body.reduce-motion` and `prefers-reduced-motion`.

## Responsive behaviour

- **Desktop (≥1101px):** persistent 258px sidebar and a two-column operational dashboard (`1.35fr / .65fr`).
- **Tablet (641–1100px):** collapsible sidebar behind the `☰` button, full-width main area, stacked dashboard panels, 2-column metric cards.
- **Mobile (≤640px):** compact topbar, hidden secondary telemetry/operator details, single-column metric/console/world-state cards, event timers moved below readable event text.

## Accessibility

- Text statuses remain textual (`ONLINE`, `DEGRADED`, `LIVE`, `VAULTED`, etc.); colour is supplemental, never the only signal.
- Skip link, `main` landmark, and `aria-controls`/`aria-expanded` on the nav button.
- Gold/red `:focus-visible` outline with 3px offset.
- High-contrast light theme is still available from the toggle; it uses the same layout and emphasis rules with darker text on pale gunmetal surfaces.

## Verification

Run:

```powershell
node --test bot/test/site-design.test.js
npm --prefix bot test
```

At the time of writing: the targeted run is 6 pass / 0 fail and `npm --prefix bot test` is 105 pass / 0 fail. A local-browser Lighthouse run on the file preview scored Accessibility 1.00 and Best Practices 1.00; the only SEO deduction was an invalid/missing `robots.txt` in the file-preview context.

Then visually compare the local site (`index.html`, `styles.css`, `app.js`) against the target direction before approving a deploy.
