---
name: ui-ux-pro-max
description: "Design intelligence rules for RAVION (ravion.ai.studio, RIVO/RIVA by HR.Himanshu): #030712 dark-theme surface hierarchy, typography/reflow, accessible chips/badges, GPU-accelerated micro-interactions, prefers-reduced-motion compliance, and strict zero-removal additive upgrades."
---

# UI/UX Pro Max — RAVION Design Intelligence

Apply these rules for all UI, layout, styling, accessibility, and interaction work in `RAVION` (`ravion.ai.studio`, RIVO/RIVA by HR.Himanshu).

## 1. Brand & Additive-Only Rule

- **Zero-removal upgrades:** Always make additive, non-destructive improvements. Do **not** remove, hide, rename, or break existing features, UI widgets, cards, badges, routes, or API endpoints.
- **Preserve core cards & badges:** Keep the Live Location card and its `GOOGLE MAPS` badge intact.
- **White-label sanitization:** Route user-facing text and outputs through `src/shared/ravionBrandSanitizer.ts` (`ravionBrandSanitizer.ts`). Never expose third-party AI model or vendor names in the UI, client bundles, error messages, or public paths.
- **Internal artifacts stay private:** Never expose internal audit files (`docs/audits/*`, `AUDIT*.md`) or internal diagnostics in UI views or public routes.

## 2. Surface Hierarchy & Typography (`#030712`)

- **Core dark canvas:** Keep `#030712` as the primary background canvas. Build visual depth with subtle tonal elevation, soft layered surfaces, and crisp, low-glare border contrast rather than harsh flat outlines.
- **Balanced headings:** Apply `text-wrap: balance` to display headings and card titles for clean, even line breaks.
- **Safe wrapping & reflow:** Apply `overflow-wrap: anywhere` (and `min-w-0` inside flex/grid items) on long URLs, IDs, code snippets, and tags to prevent clipping or layout blowout.
- **Tabular numerals:** Use `font-variant-numeric: tabular-nums` (`tabular-nums`) for timers, counters, metrics, prices, and aligned numeric columns.
- **Mobile viewport integrity:** Ensure zero horizontal overflow (`overflow-x: clip` where appropriate, never hiding operable content) on narrow mobile viewports down to `320px`.

## 3. Chips, Badges & Accessibility

- **Never rely on color alone:** Always pair status color indicators with an icon and/or clear text label.
- **Native interactive semantics:** Use native `<button>` elements for actions and toggles rather than clickable `<div>`/`<span>` elements.
- **Keyboard focus visibility:** Maintain clear, high-contrast `focus-visible` rings across all interactive controls, chips, tags, and buttons.
- **ARIA state & live updates:** Apply appropriate semantics where relevant:
  - `aria-pressed` for toggle buttons/chips
  - `aria-selected` for selectable tabs/options
  - `aria-controls` linking triggers to controlled panels or disclosures
  - `aria-live="polite"` for asynchronous status updates, notifications, and Smart Listening state announcements
- **Operable tag overflow:** For crowded tag/chip rows, use keyboard- and screen-reader-operable `+n` disclosure controls rather than silently truncating tags.

## 4. Motion & Micro-Interactions

- **GPU-accelerated properties only:** Prefer `transform` and `opacity` for animations and transitions to keep interactions fluid and avoid layout/paint thrashing.
- **Signature motion language:**
  - Smooth ambient hero backdrop movement
  - Subtle staggered card entrances
  - Crisp spring-like press feedback states on primary buttons and cards
  - Fluid Smart Listening pulse ring feedback
- **Reduced motion compliance:** Strictly honor `@media (prefers-reduced-motion: reduce)` (and `motion-reduce:` utilities). Disable or minimize non-essential ambient, stagger, and pulse animations when the user prefers reduced motion.

## 5. Safeguards & Baseline Verification

Keep all existing security, routing, billing, and data-integrity safeguards untouched:

- `public/sw.js` network-only rules for `/api/*` requests
- `docs/audits/*` 404 blocks
- `/api/desktop-companion/*` `browser_sandbox` isolation
- `POST /api/billing/checkout` returning `503 BILLING_PROVIDER_UNCONFIGURED`
- Permanent chat deletion behavior

Before finishing any UI or frontend change, run the full baseline verification suite:

```bash
npx tsc --noEmit
npm run lint
npm run build
npx vitest run
```
