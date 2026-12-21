# Retirement Planner

A client-side calculator for projecting when a household can afford to retire,
based on pensions, savings, mortgage and spending plans.

## Running it

```bash
npm install
npm run dev
```

## Checks

```bash
npm test          # the projection engine, tax, storage and the optimiser
npm run build     # type-checks with `tsc -b`, then builds
npm run lint
```

`npm test` covers `src/lib` — the parts that decide what the numbers say. The
figures in those tests are worked out by hand in the comments rather than
captured from a previous run, so a change that shifts them has to argue with
the arithmetic rather than just re-record it.

Note that a bare `tsc --noEmit` reports nothing here: the root `tsconfig.json`
is `files: []` plus project references, so `tsc -b` is the real type check.

All three run in CI on every push and pull request.

## How it works

- Everything is modelled in **today's money** (real terms): pots grow at their
  inflation-adjusted rate, and living costs, desired income, state pensions,
  mortgage payments and accrued defined-benefit pensions hold their real value.
  Salaries are the exception — each person has their own growth rate, so pay can
  outpace inflation.
- **The household can hold two people**, each with their own age, retirement
  age, salary, life expectancy and state pension age. The projection runs by
  calendar year, so staggered retirements work naturally: one person's salary
  keeps supporting the household after the other stops.
- **Two pension types.** A *defined contribution* pot (workplace scheme, SIPP)
  is invested, accessible from 55/57, and drawn down. A *defined benefit*
  scheme (Civil Service Nuvos or alpha, NHS, teachers') has no pot at all — each
  year worked accrues a share of salary (Nuvos: 2.3%) as extra annual pension,
  paid for life from its normal pension age (Nuvos: 65). It can't be drawn
  early and can't run out.
- **Savings pots are shared**, each with its own balance, contribution, growth
  rate, access age and contribution end age. A Lifetime ISA is locked until 60,
  takes a 25% bonus on the first £4,000/yr, and closes to contributions at 50.
  Age rules follow whichever person owns the pot.
- **A pot is taxed according to what it is.** An ISA or cash pot pays nothing
  on the way out. A SIPP or other pension is taxed as income when drawn, with
  the usual tax-free quarter. A general investment account is outside any
  wrapper, so selling realises a capital gain — say what the holdings cost and
  the plan works out the tax. Leave that figure alone and it tracks the
  balance, which assumes no gain rather than taxing a guess.
- **Spending is shared**, switching from working-age living costs to retirement
  spending once everyone has retired, with optional step-changes at set ages.
- **A couple is planned for the years after one of them has gone.** Each
  person is alive up to the age entered as their life expectancy and gone from
  the year after, if the other outlives them. From then on:
  - their salary, state pension and salary-based pensions stop, and so do
    their contributions;
  - household spending falls to a share of what the two of you spent — 70% by
    default, from the PLSA's Retirement Living Standards, where one person
    needs about 70% of a couple at the moderate and comfortable levels. It
    applies to working and retirement spending and to step-changes, but not
    the mortgage;
  - each salary-based scheme pays the survivor its survivor's share of what the
    member had built up, for life — 37.5% by default, as in Nuvos and alpha —
    whether or not the member had started drawing it. A lump sum not yet paid
    is not paid at all;
  - any state pension the survivor inherits (usually nothing under the new
    State Pension) is added to theirs from their own State Pension Age;
  - their pots and DC pension pass to the survivor and can be drawn at once,
    whatever the access age. An inherited pension is tax-free if the death
    came before 75, and otherwise taxed in full as the survivor's income. A
    general investment account is rebased to its value at death, since there
    is no capital gains tax on death.

  A one-person plan simply ends at that person's life expectancy.
- **One-off events** are lump sums that happen in a single year — an inheritance
  arriving, a gift given away, or a payment into a pension. Each one names an
  age, an amount and where it lands: a savings pot, or someone's DC pension,
  where it is locked until their access age like the rest of the pot. The money
  comes from outside the plan rather than from income or another pot, and the
  amount you enter is the amount that lands. Money out never takes a pot below
  zero.
- **Most you could spend** is the ceiling on retirement living costs: the
  highest flat yearly figure the plan still meets every year to the end, with
  pots and pensions run down to nothing rather than left over. It is found by
  searching for the level at which the plan just stops falling short. Being a
  flat ceiling it ignores any spending step-changes, and like the retirement
  figure it sits alongside the mortgage rather than including it.
- Each year, salaries, state pensions and DB pensions are counted first; any
  gap is drawn from unlocked pots and DC pensions — either spread across them
  proportionally, or in an order you choose.

## Tax

Income tax is applied to pension income — the state pension, salary-based
pensions, and the taxable share of DC drawdown. ISA and cash savings
withdrawals are returns of capital and are not taxed.

Capital gains tax is applied to general investment accounts. Each sale carries
the pot's average cost, so the gain is the pot's unrealised gain scaled by the
share being sold; gains above the £3,000 annual exempt amount are charged at
18% on whatever basic-rate band the owner's income leaves free and 24% above
it. Because the charge is worked out year by year, spreading a sale across
several years to use more than one exempt amount shows up as the saving it is.

Rates and bands are editable under **Income tax**, and the whole thing can be
switched off.

Salaries are held as take-home pay. If you haven't entered your own figure,
it's estimated from gross the way a payslip would show it — the sidebar shows
the working. Enter the number from your payslip to override it.

### Pension tax relief

Each person says how their workplace scheme takes their own contribution,
which decides where the relief turns up:

- **Net pay** (the default, and how alpha, NHS and teachers' schemes work):
  taken before income tax, so the relief is immediate. NI is still charged on
  it.
- **Salary sacrifice**: pay is cut and the employer pays in instead, so
  neither income tax nor NI is charged on it.
- **Relief at source**: paid from taxed pay. You pay 80%, the provider adds
  the other 20%, and a higher-rate taxpayer claims the rest back through self
  assessment. That refund is counted as income in the year, beside the pay it
  relieved.

The contribution percentage is always the gross amount going in, so the pot
fills the same whichever way it is paid; only what it costs changes.

A salary-based scheme's member contribution (alpha: 4.6% to 8.05% by salary)
comes out of pay while any scheme is still building up. It buys nothing
extra — the pension is set by the accrual rate — but it is money the household
doesn't get to spend.

A SIPP is relief at source too. Relief is only given on personal contributions
up to that year's earnings, or £3,600 gross if that is more, so someone with
no salary paying £8,000 in sees £720 of relief, not £2,000. What the household
pays is what counts as spent; a LISA bonus or SIPP relief lands without being
paid for.

### Annual allowance

Every year, each person's pension saving is tested against the £60,000 annual
allowance: money landing in DC pots and SIPPs (employer money and relief
included), one-off payments into a pension, and sixteen times any new DB
pension. The allowance tapers by £1 for every £2 of adjusted income over
£260,000 for anyone with threshold income over £200,000, down to £10,000.

Unused allowance carries forward for three years and is used oldest first.
The plan tracks that across its own years; for the years before it starts,
enter what you have left as one figure and it is treated as expiring after the
plan's third year. Saving above what is available is charged at the person's
top rate of income tax, as part of that year's tax.

## Not modelled

Relief on one-off payments into a pension: they land at face value, so enter
the gross figure if you want relief counted. They do count against the annual
allowance. Also left out: the £10,000 money purchase annual allowance after
drawing taxable money from a pot, scheme pays, the top-up for low earners in
net pay schemes, and NI on salary sacrifice above £2,000 from April 2029.

Dividend and interest tax inside a general investment account: only the gain
on a sale is charged, not the income the holdings throw off along the way.
Capital losses are not carried against gains either — a pot worth less than it
cost simply realises nothing.

Death in service: lump-sum death grants, life insurance, and the enhanced
survivor's pension some schemes pay when a member dies while still working.
Children's pensions. A death is fixed at each person's life expectancy rather
than drawn at random.

## Data & privacy

No backend, no analytics. Every input lives only in this browser's
`localStorage`. Use **Export backup** to save a JSON copy, **Import backup** to
restore, or **Reset** to erase. Older single-person saves and backups are
migrated automatically.
