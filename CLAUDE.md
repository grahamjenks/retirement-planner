# Retirement Planner

A client-only UK retirement calculator: React 19, Vite, TypeScript, Tailwind 4
and recharts. No backend, no analytics; every input lives in the browser's
`localStorage`. Hosted on Vercel.

## Checks

Run all three before calling anything done. CI runs the same three on every
push and pull request, and runs each even if an earlier one fails.

```bash
npm test         # vitest, src/**/*.test.ts, node environment (no DOM)
npm run build    # tsc -b, then vite build. This is the real type check
npm run lint     # oxlint
```

- A bare `tsc --noEmit` reports nothing: the root `tsconfig.json` is
  `files: []` plus project references. Use `npm run build`.
- When a run fails, re-run only the failing file (`npx vitest run src/lib/tax.test.ts`)
  while fixing, then the full set once at the end.

## Layout

- `src/lib/` is the engine: plain functions over plain data, all under test.
  - `projection.ts`: `simulate()` runs the plan year by year; also the
    earliest-retirement and most-you-could-spend searches.
  - `tax.ts`: `TaxSettings` and `defaultTaxSettings`, income tax, NI, CGT,
    gross-up by bisection, take-home estimate.
  - `pensionTax.ts` (PR #19): relief, annual allowance, taper, carry forward,
    alpha member contribution rates.
  - `storage.ts`: defaults, pot presets, and the `coerce*` functions that turn
    any stored or imported JSON into valid `Assumptions`. Storage key
    `retirement-planner:assumptions:v3`; v1 and v2 migrate on load.
  - `types.ts`: `Assumptions`, `Person`, `SavingsPot`, `YearRow`.
  - `format.ts`: `formatCurrency`, `ownedLabel`, `personAge`.
  - `drawdownOptimiser.ts`, `montecarlo.ts`, `analysis.ts`, `scenarios.ts`.
- `src/components/`: one file per editor, chart, table or tooltip.
- `src/App.tsx` is large (~1,200 lines). Prefer adding a component over
  growing it.

## How the model works (things that are easy to get wrong)

- **Everything is in today's money.** Pots grow at their real rate; spending,
  state and DB pensions hold real value. Salaries are the exception, with
  their own growth rate. Tax thresholds are applied as entered, in today's
  money.
- **Salaries are take-home.** Income tax is charged on pension income (state,
  DB, the taxable share of DC drawdown) and CGT on GIA sales. ISA and cash
  withdrawals are untaxed.
- **Drawdown grosses up.** A taxed pot must still deliver the spending asked
  of it, so withdrawals are solved by bisection (`grossUpPension`,
  `grossUpTaxable`). Reuse these; don't write a new solver.
- **The optimiser re-simulates**, so new tax behaviour reaches it without
  changes. Check its output still makes sense after an engine change.
- **One or two people.** Every rule that is per person (allowances, bands,
  relief) must be applied per person, not per household.

## Rules for changes

- **Tests are worked out by hand.** Each expected figure comes from arithmetic
  written in a comment beside it (see `tax.test.ts`, `pensionTax.test.ts`),
  never captured from a previous run. If a change moves an existing figure,
  argue with the arithmetic in the comment; don't just re-record it.
- **Existing plans must not move by accident.** A new field gets a default in
  `storage.ts` and is read through the matching `coerce*` function, with a
  default that leaves an old save's projection unchanged unless the change is
  meant to move it. Add a test that loads an old-shaped plan and checks the
  projection. If a change is meant to move existing plans, say so and give
  before/after figures in the PR.
- **Rates are editable settings, not literals.** A UK rate or threshold goes in
  `TaxSettings` (with its default, its `coerceTax` line and a field under
  **Income tax**), or failing that a named, commented constant that cites its
  source. Cite the gov.uk page in the PR.
- **Stored settings win over defaults.** `coerceTax` keeps whatever a user's
  save holds, so changing `defaultTaxSettings` only changes new plans.
- **Keep the README honest.** The "Tax" and "Not modelled" sections are the
  user-facing statement of what the model does. Update them in the same PR.
- **One-person plans name nobody.** Build any label that names a person through
  `ownedLabel` or `personAge` from `format.ts`; never by hand.
- **Charts need text alternatives.** Wrap a new chart in `ChartFigure` with a
  one-sentence caption and the figures as a table.
- **The sidebar is a `@container`.** Size field grids with container queries
  (`@xl:`, `@4xl:` as the existing grids do), not viewport breakpoints, or they break in the 384px `xl`
  column.
- **The CSP is strict** (`vercel.json`): self-hosted scripts, fonts and images
  only. No CDNs, no external fetches.

## Verifying in a browser

Vercel previews sit behind a Vercel login and can't be reached from a cloud
session. Verify against a local build instead (see the `verify-in-browser`
skill). Check a one-person and a two-person plan.

## Pull requests

- One focused change per PR, on its own branch, opened as a draft.
- Title says what changes for the user ("Tax the general investment account,
  as its own description promised"), not the code.
- Body: what was wrong or missing, what changes in existing plans (a
  before/after table with real figures), what is now modelled, what still
  isn't, and the checks with their counts. Link the rate sources.
- Squash-merge lag: after pushing to a PR's branch, GitHub can take minutes
  to update the PR head. Before merging, check `pulls/N` `head.sha` matches
  the commit you pushed (PR #17's change missed main this way and needed #18).
