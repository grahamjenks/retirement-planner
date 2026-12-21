---
name: update-tax-year-rates
description: Refresh the planner's UK rates and thresholds for a new tax year (or after a Budget), from official sources, without silently changing people's saved plans.
---

# Update rates for a new tax year

Run this after each Budget and before 6 April. Every figure must come from an
official page fetched now (web search), not from memory.

## 1. Inventory every rate in the code

Search rather than trusting this list, because new rules add new places:

```bash
grep -rnE "[0-9]{4,}|Pct: [0-9]|RATE|THRESHOLD|LIMIT|20[0-9]{2}/[0-9]{2}" src/lib --include=*.ts | grep -v test
```

Known locations:

| Where | What |
| --- | --- |
| `tax.ts` `defaultTaxSettings` | personal allowance, basic and higher band widths, income tax rates, taper threshold, tax-free pension %, lump sum allowance, CGT exempt amount and rates; after #19 also the annual allowance and its taper |
| `tax.ts` NI constants | `NI_PRIMARY_THRESHOLD`, `NI_UPPER_LIMIT`, main and upper rates |
| `pensionTax.ts` | relief earnings floor, DB input factor, alpha member contribution tiers (dated by tax year) |
| `storage.ts` defaults | `statePensionAnnual`, `statePensionAge`, `pensionAccessAge`, LISA bonus and £4,000 cap, DB scheme presets (accrual rates) |
| README | any figure quoted in prose |

## 2. Check each against its source

- Income tax, NI, CGT: gov.uk "Rates and allowances" pages for the year.
- Pensions (AA, taper, MPAA, lump sum allowance): gov.uk "Rates and
  allowances: pension schemes".
- State pension: gov.uk "Benefit and pension rates" for the year.
- Civil Service alpha contributions: civilservicepensionscheme.org.uk
  contribution rates.
- ISA / LISA limits: gov.uk ISA pages.
- Note frozen thresholds as frozen; that's still a check.

Make a table: figure, old value, new value, source link, effective date.
Watch for mid-year changes (e.g. the October 2024 CGT rate change) and
announced future changes (e.g. salary sacrifice NI from April 2029), which go
in the PR as "announced, not yet in effect".

## 3. Decide what happens to saved plans

`coerceTax` keeps whatever a save holds, so changing `defaultTaxSettings`
alone only affects new plans. Existing users keep last year's figures
forever. Pick one and say which in the PR:

- **Defaults only.** Simplest, but existing plans go stale.
- **Move untouched values.** A stored value still equal to the old default
  was never edited, so update it; leave edited values alone. This needs the
  old defaults recorded and a test for both cases (untouched moves, edited
  stays). This is usually the right choice; ask Graham the first time.

Values that aren't in `TaxSettings` (NI constants, alpha tiers) aren't stored
and change for everyone; call that out.

The model is in today's money, so a frozen nominal threshold is, strictly, a
falling real one. The planner applies figures as entered; don't try to
project freezes unless asked.

## 4. Tests

Hand-worked expected figures in `tax.test.ts` and `pensionTax.test.ts` use
the defaults, so they'll move. Rework each affected comment's arithmetic with
the new figures and update the expectation from that, not from the test
output. If a test only exists to check a band boundary, keep the boundary.

## 5. Finish

- `npm test`, `npm run build`, `npm run lint`.
- Measure the default plan before and after (earliest retirement, most you
  could spend, lifetime tax) and put it in the PR.
- Check the **Income tax** section shows the new values in a browser
  (`verify-in-browser`).
- PR title like "Update rates for 2027/28", with the source table in the body.
