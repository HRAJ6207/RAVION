---
name: editorial-motion-palettes
description: "Optional multi-palette editorial motion layer for RAVION (ravion.ai.studio, RIVO/RIVA by HR.Himanshu): mood-reactive color backdrops (obsidian-default #030712, crimson-velvet, amber-gold, violet-swirl), editorial display framing, smooth variant/swatch crossfades, and drawer/sheet choreography with accessible contrast and prefers-reduced-motion compliance."
---

# Editorial Motion Palettes — RAVION Design Layer

Extend `.agents/skills/ui-ux-pro-max/SKILL.md` with optional, mood-reactive editorial palettes and compositor-only (`transform` / `opacity`) transition choreography. `#030712` (`obsidian-default`) remains the default baseline.

## 1. Selectable Mood Palettes (`data-ravion-mood`)

Keep every palette dark-canvas friendly with strong foreground contrast (`>= 4.5:1` for body text, crisp border highlights, and clear `focus-visible` rings):

| Palette ID | Label | Core Canvas | Ambient Glow A | Ambient Glow B | Rim / Accent |
| --- | --- | --- | --- | --- | --- |
| `obsidian-default` | Obsidian Default | `#030712` | `rgba(0, 229, 255, 0.20)` | `rgba(139, 92, 246, 0.16)` | `#22d3ee` |
| `crimson-velvet` | Crimson Velvet | `#090407` | `rgba(225, 29, 72, 0.24)` | `rgba(159, 18, 57, 0.18)` | `#fb7185` |
| `amber-gold` | Amber Gold | `#090603` | `rgba(245, 158, 11, 0.22)` | `rgba(217, 119, 6, 0.16)` | `#fbbf24` |
| `violet-swirl` | Violet Swirl | `#06040c` | `rgba(168, 85, 247, 0.25)` | `rgba(236, 72, 153, 0.18)` | `#c084fc` |

- Always default to `obsidian-default` (`#030712`) when unset or invalid.
- Never override semantic status colors (success/warning/error) without pairing icons and text labels.
- Keep palette switchers non-intrusive inside Appearance, Landing showcase, and `ProUpgradeModal`—never clutter the main header.

## 2. Editorial Display Framing & Typography

- Apply `text-wrap: balance` to hero headlines and modal titles.
- Use restrained uppercase monospace eyebrow labels with generous letter spacing paired with crisp display headings.
- Keep `tabular-nums` for prices, counters, and metrics, and `overflow-wrap: anywhere` on long identifiers and tags.

## 3. Mood-Reactive Motion (`transform` / `opacity` Only)

- **Ambient backdrop crossfades:** Transition mood-reactive glow layers behind the RIVO / RIVA hero and Landing Page showcase using `opacity` and `transform` only.
- **Variant / swatch / persona / currency pills:** Use smooth spring press states, subtle active scale/glow feedback, and `aria-pressed` / `aria-selected` semantics.
- **Drawer & sheet choreography:** Use crisp slide-and-scale modal/sheet entrance choreography (`revion-sheet-enter`) matching a tactile configurator and checkout sheet feel.
- **Reduced motion compliance:** Gate continuous or spatial motion behind `@media (prefers-reduced-motion: no-preference)`. Under `prefers-reduced-motion: reduce`, render immediate final visible states (`opacity: 1; transform: none`) with zero spatial movement.

## 4. Zero Removals & Safeguards

- Do **not** remove, hide, or rename any existing feature, widget, card, badge (including `LiveLocationMapCard.tsx` and its `GOOGLE MAPS` badge), route, API endpoint, or test.
- Keep `src/shared/ravionBrandSanitizer.ts`, `public/sw.js`, `server.ts`, `docs/audits/*` 404 blocks, `/api/desktop-companion/*` `browser_sandbox`, `POST /api/billing/checkout` `503 BILLING_PROVIDER_UNCONFIGURED`, and permanent chat deletion untouched.
- Verify changes with `npx tsc --noEmit`, `npm run lint`, `npm run build`, and `npx vitest run`.
