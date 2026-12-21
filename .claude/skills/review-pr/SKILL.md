---
name: review-pr
description: Review a retirement planner pull request for correct UK figures, protection of saved plans, test quality, UI conventions and security, and report findings by severity.
---

# Review a pull request

Use this for a PR in this repo, whether it's yours or someone else's. Read
CLAUDE.md first; this skill checks a diff against it.

## 0. Get the change

```bash
gh api repos/grahamjenks/retirement-planner/pulls/N --jq '.head.ref, .head.sha, .base.ref'
git fetch origin <head-ref> && git diff origin/main...FETCH_HEAD --stat
```

Read the PR body too. Every claim in it (figures, test counts, "nothing
changes for existing plans") needs checking against the diff, not taking on
trust. Check CI (`gh api repos/.../commits/<sha>/check-runs`) and run
`npm test`, `npm run build` and `npm run lint` on the head yourself.

## 1. The figures are right

- Every UK rate or threshold changed or added has a source (gov.uk, HMRC
  manual, scheme site) and is current for the tax year it claims. Look it up;
  don't rely on memory.
- Per-person rules are applied per person, not to the household.
- Rules respect `tax.enabled`.
- Money stays in today's money; no nominal figure mixed in.
- `taxPaid` still totals every tax, so existing charts stay right.
- Gross-up reuses `grossUpPension` / `grossUpTaxable` and still converges
  (bounded loop, sane upper bound).
- Work one case by hand from the diff, independently of the tests, and
  compare it with what the code gives.

## 2. Tests are honest

- New expected figures have the arithmetic in a comment, and the arithmetic
  is right. A bare number that looks pasted from output is a finding.
- An existing expectation that changed has a reason. Re-recorded figures
  with no explanation are a blocker.
- Boundaries, zero, negative, tax off, one and two people are covered where
  they apply.
- No `it.skip`, `.only`, or loosened `toBeCloseTo` precision to get green.

## 3. Saved plans are protected

- Every new stored field is read through its `coerce*` function in
  `storage.ts` with a default and a bound.
- Old saves and old backups (v1, v2 and v3 shapes) still load, and there's a
  test that their projection doesn't move, unless moving it is the stated
  point. If it is, the PR gives before/after figures.
- A changed default in `defaultTaxSettings` only reaches new plans; check the
  PR knows that.

## 4. Security

The app has no backend, but it holds people's financial details and reads
files they import. Check:

- **Imported and stored JSON is untrusted.** Anything from `importAssumptions`,
  `loadAssumptions` or the scenario store (`coerceStore` in `scenarios.ts`) must go through `coerce*`: types
  checked, numbers finite, ages and counts bounded (`MAX_PEOPLE`,
  `MAX_POTS`, `MAX_PROJECTION_YEARS`, and so on). An unbounded age or count
  can hang the tab (PR #3). No `Object.assign` or spread of raw parsed objects
  into state, which would let `__proto__` or unexpected keys through.
- **No HTML injection.** No `dangerouslySetInnerHTML`, `innerHTML`, `eval`,
  `new Function` or `document.write`. Names and labels a user typed reach the
  DOM only as React text. Any new `target="_blank"` link has
  `rel="noopener noreferrer"`.
- **Nothing leaves the browser.** No `fetch`, beacons, analytics, error
  reporting, external fonts, CDN scripts or images. The CSP in `vercel.json`
  enforces `'self'`; any loosening of it (new sources, `unsafe-eval`, removing
  `frame-ancestors`) is a blocker unless the PR justifies it.
- **Personal data stays put.** No plan data in URLs, query strings, console
  logs or the page title. Export files and print output contain only what the
  user asked for.
- **Dependencies.** A new package is a finding unless it's justified: check
  it's the real package (name, publisher, weekly downloads), that the
  lockfile change matches `package.json`, and that there are no install
  scripts pulling from elsewhere. Run `npm audit --omit=dev` and report new
  advisories.
- **CI.** Changes to `.github/workflows` must not add `pull_request_target`,
  wider `permissions`, secrets, or third-party actions pinned to a branch
  rather than a version or SHA.
- **No secrets** in the diff (keys, tokens, `.env` files).

## 5. UI conventions

- Labels that name a person go through `ownedLabel` / `personAge`.
- New charts are wrapped in `ChartFigure` with a caption and table.
- Sidebar grids use container queries, not viewport breakpoints.
- If the change reaches the screen, run the `verify-in-browser` skill or
  confirm the PR shows that it was checked.

## 6. The write-up

- README "Tax" and "Not modelled" match what the code now does.
- The PR body says what changes for existing plans, with real figures.
- The title says what changes for the user.

## Report

Group findings by severity, each with `file:line`, what's wrong, why it
matters (a figure, a plan that moves, an exploit) and a suggested fix:

- **Blocker**: wrong figures, saved plans moving unannounced, a security
  issue, a failing check.
- **Should fix**: missing tests or sources, README out of date.
- **Nit**: wording and style. Keep these few.

End with a one-line verdict. Post on GitHub only if asked, with the Claude
Code footer. Never approve or merge from a review.
