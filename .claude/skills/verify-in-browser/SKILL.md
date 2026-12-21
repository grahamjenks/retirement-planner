---
name: verify-in-browser
description: Check a retirement planner change in a real browser against a local production build, for one- and two-person plans, before reporting it done or opening a PR.
---

# Verify a change in a local browser build

Tests cover `src/lib` only. Anything that reaches the screen (a field, a
label, a chart, a layout) also needs checking in a browser. Vercel previews
need a Vercel login, so they can't be used from a cloud session: build and
serve locally instead.

## 1. Build and serve

```bash
npm run build
npx vite preview --port 4173 --strictPort &
```

Use the production build, not `npm run dev`, so the check matches what Vercel
serves. (`.claude/launch.json` has a `planner` dev server on 5173 for the
desktop app's preview pane if you're working interactively.)

## 2. Drive it with Playwright

In cloud sessions `require('playwright')` works from any directory with
`chromium.launch()`; don't install it. Write the script outside the repo
(e.g. `/tmp/verify.cjs`) so it isn't committed.

Start from a known plan, not whatever is in storage:

- Fresh default: a new context has empty `localStorage`, which gives the
  default one-person plan.
- A specific plan: build it with the engine's own shape and seed it before
  load with `page.addInitScript`, setting
  `localStorage['retirement-planner:assumptions:v3']` to the JSON.
- Two people: click "+ Add a partner".

Collect console errors from the start (`page.on('console')` and
`page.on('pageerror')`). Any error fails the check.

## 3. What to check

- **The change itself.** Read the values, not just that it renders: type into
  the new field, then read back the hero figures (earliest retirement, most
  you could spend) and the relevant table row, and confirm they move the way
  the arithmetic says.
- **Every result tab.** Click each `role="tab"` and confirm it renders without
  errors.
- **One-person plans name nobody.** On the default plan, no visible text should
  contain "Me" as a name (`page.getByText(/\bMe\b/)` count of 0). With a
  partner added, names should appear.
- **Widths.** 390, 700, 1100, 1280 and 1440px. Fields shouldn't stretch past
  ~360px; at 1440 the sidebar is the 384px column.
- **Charts.** A new or changed chart has its `figcaption` and hidden table, and
  the caption's figures match the data.
- **Old saves.** If storage changed, seed an old-shaped save and confirm it
  loads and its figures are unchanged (or changed as intended).

## 4. Report

Put measured output in the PR rather than "looks fine": a short block of what
was typed and what was read back, the widths checked, and "console errors:
none". Screenshots only if layout is the point; take them at
`deviceScaleFactor: 2`.

Stop the preview server you started (by its PID) when done.
