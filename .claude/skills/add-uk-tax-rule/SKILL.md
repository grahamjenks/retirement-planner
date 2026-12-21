---
name: add-uk-tax-rule
description: Add or change a UK tax or pension rule in the planner's engine (income tax, NI, CGT, relief, allowances, DB scheme rules) with sourced rates and hand-worked tests.
---

# Add a UK tax or pension rule

Use this for any change to what the plan charges, relieves or allows: a new
tax, a new allowance, a scheme rule, or a fix to how an existing one is
applied. PRs #15 (CGT on the GIA) and #19 (pension relief and the annual
allowance) are the worked examples; read the one closest to the change.

## 1. Pin down the rule before writing code

- Find the rule on gov.uk (HMRC manuals for edge cases, scheme sites such as
  civilservicepensionscheme.org.uk for DB rules). Search the web; don't rely on
  memory, because rates change every April and at fiscal events.
- Write down, for the PR: the rate or threshold, the tax year it applies to,
  the link, and the edge cases (tapers, floors, carry forward, who it applies
  to, per person or per household).
- Decide what is in scope and what is not. Anything left out goes in the
  README's "Not modelled" list in the same PR.

## 2. Put the rate where users can edit it

- A rate or threshold a user might reasonably change goes in `TaxSettings`
  (`src/lib/tax.ts`): the field with a doc comment naming the rule and current
  value, its default in `defaultTaxSettings`, its line in `coerceTax`
  (`src/lib/storage.ts`), and a field under **Income tax** in the UI.
- A structural constant (e.g. the DB input factor of 16, the £3,600 relief
  floor) can be a named `export const` with a comment citing the source.
- Never leave a bare number in `projection.ts`.
- Respect the `enabled` switch: with tax modelling off the rule must do nothing.

## 3. Engine change

- Put self-contained rule logic in `src/lib/tax.ts` or its own module
  (`pensionTax.ts` is the pattern), as pure functions over plain data. Wire it
  into `simulate()` in `projection.ts`.
- Apply it per person. Bands, allowances and exempt amounts are each person's.
- If it changes what a withdrawal costs, reuse the bisection in
  `grossUpPension` / `grossUpTaxable` so pots still deliver the spending
  asked of them.
- Add any new per-year output to `YearRow` / `PersonYear` in `types.ts`, and
  keep `taxPaid` the total of every tax so existing charts stay right.

## 4. Existing plans

- New stored fields get a default that leaves an old save's projection
  unchanged, unless moving it is the point of the change.
- Add a test that coerces an old-shaped plan and checks the projection. PR #15
  also showed the bug the default prevents (a migrated GIA taxed on its whole
  balance); do the same if there's an obvious wrong default.
- If existing plans are meant to move, measure the default plan before and
  after (earliest retirement, most you could spend, lifetime tax) for the PR.

## 5. Tests, worked by hand

- New `*.test.ts` beside the module. Each expected figure is derived in a
  comment from the rule, e.g.
  `// £60,000: 7,540 basic + 9,730 at 40% = 11,432`, then
  `expect(...).toBeCloseTo(11432, 2)`.
- Cover: each band boundary, the taper or floor, zero and negative inputs, tax
  switched off, one and two people, and the migration.
- Never fix a failing figure by pasting in the new output. If an old figure
  moves, explain why in the comment.

## 6. Finish

- `npm test`, `npm run build`, `npm run lint`.
- Check the UI with the `verify-in-browser` skill: the new field appears,
  edits move the results, and the tooltip or table shows the new line.
- Update the README "Tax" and "Not modelled" sections.
- PR body: what was wrong or missing, a before/after table, the rule as
  modelled, what isn't modelled, checks with counts, source links.
