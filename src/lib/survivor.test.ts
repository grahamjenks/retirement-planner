import { describe, expect, it } from 'vitest'
import { coerceAssumptions, defaultAssumptions, makeDbScheme, makePerson } from './storage'
import { simulate } from './projection'
import { survivorshipAt } from './survivor'
import type { Assumptions, Person, SavingsPot, YearRow } from './types'

/*
 * Every plan here runs in real terms with growth set equal to inflation, so
 * nothing grows and each year's figures can be worked out by hand. Ann dies
 * young in most of them; Bob outlives her.
 */
const INFLATION = 2.5

function person(overrides: Partial<Person>): Person {
  return makePerson({
    currentAge: 70,
    retirementAge: 60,
    lifeExpectancy: 85,
    currentAnnualIncome: 0,
    takeHomePay: 0,
    salaryGrowthRate: INFLATION,
    statePensionAge: 67,
    statePensionAnnual: 0,
    currentPensionPot: 0,
    employeePensionPct: 0,
    employerPensionPct: 0,
    pensionGrowthRate: INFLATION,
    pensionAccessAge: 57,
    ...overrides,
  })
}

function pot(overrides: Partial<SavingsPot>): SavingsPot {
  return {
    id: 'isa',
    name: 'ISA',
    kind: 'savings',
    balance: 0,
    costBasis: 0,
    annualContribution: 0,
    growthRate: INFLATION,
    accessibleFromAge: 0,
    accessAtRetirement: false,
    bonusRatePct: 0,
    bonusCapAnnual: 0,
    contributionSchedule: [],
    contributionEndAge: 999,
    contributionEndsAtRetirement: false,
    ownerId: 'bob',
    ...overrides,
  }
}

function plan(overrides: Partial<Assumptions>): Assumptions {
  return coerceAssumptions({
    ...defaultAssumptions,
    people: [
      person({ id: 'ann', name: 'Ann', lifeExpectancy: 72 }),
      person({ id: 'bob', name: 'Bob' }),
    ],
    pots: [],
    properties: [],
    drawdownStrategy: 'priority',
    drawdownOrder: [],
    inflationRate: INFLATION,
    tax: { ...defaultAssumptions.tax, enabled: false },
    livingCostsMonthly: 0,
    livingCostsAnnualExtras: 20000,
    retirementMonthly: 0,
    retirementAnnualExtras: 20000,
    spendingChanges: [],
    oneOffEvents: [],
    survivorSpendingPct: 70,
    ...overrides,
  })
}

const row = (rows: YearRow[], t: number) => {
  const r = rows.find((x) => x.t === t)
  if (!r) throw new Error(`no row for t=${t}`)
  return r
}
const who = (r: YearRow, id: string) => {
  const py = r.people.find((p) => p.id === id)
  if (!py) throw new Error(`no ${id} in t=${r.t}`)
  return py
}

describe('who has died', () => {
  const a = plan({})

  it('keeps Ann alive up to and including the year she turns 72', () => {
    expect(survivorshipAt(a, 2).dead.has('ann')).toBe(false)
    expect(survivorshipAt(a, 3).dead.has('ann')).toBe(true)
  })

  it('names Bob as her survivor once she has gone, and nobody before', () => {
    expect(survivorshipAt(a, 2).survivorOf('ann')).toBeUndefined()
    expect(survivorshipAt(a, 3).survivorOf('ann')?.id).toBe('bob')
  })

  it('never marks the only person in a one-person plan as dead', () => {
    const single = plan({ people: [person({ id: 'ann', lifeExpectancy: 72 })] })
    expect(survivorshipAt(single, 10).dead.size).toBe(0)
  })

  it('keeps the longest-lived person when a late retirement stretches the plan past both lives', () => {
    // Bob's retirement age of 80 runs the horizon to t=10, past both lives.
    const a2 = plan({
      people: [
        person({ id: 'ann', lifeExpectancy: 72 }),
        person({ id: 'bob', lifeExpectancy: 74, retirementAge: 80 }),
      ],
    })
    const s = survivorshipAt(a2, 6)
    expect(s.dead.has('ann')).toBe(true)
    expect(s.dead.has('bob')).toBe(false)
  })

  it('records it on each year of the projection', () => {
    const rows = simulate(a)
    expect(who(row(rows, 2), 'ann').alive).toBe(true)
    expect(who(row(rows, 3), 'ann').alive).toBe(false)
    expect(who(row(rows, 3), 'bob').alive).toBe(true)
  })
})

describe('spending after the first death', () => {
  // Two state pensions of £10,000 exactly meet £20,000 of spending, so
  // nothing is drawn while both are alive.
  const a = plan({
    people: [
      person({ id: 'ann', lifeExpectancy: 72, statePensionAnnual: 10000 }),
      person({ id: 'bob', statePensionAnnual: 10000 }),
    ],
    pots: [pot({ balance: 100000 })],
  })
  const rows = simulate(a)

  it('needs nothing from savings while both are alive', () => {
    expect(row(rows, 2).outgoings).toBeCloseTo(20000, 6)
    expect(row(rows, 2).withdrawal).toBeCloseTo(0, 6)
  })

  it('falls to 70% of the couple’s spending: £14,000', () => {
    expect(row(rows, 3).outgoings).toBeCloseTo(14000, 6)
  })

  it('loses Ann’s state pension, so £4,000 has to come from the ISA', () => {
    // £14,000 of spending against Bob's £10,000.
    expect(row(rows, 3).statePensionTotal).toBeCloseTo(10000, 6)
    expect(row(rows, 3).withdrawal).toBeCloseTo(4000, 6)
  })

  it('applies to step-changes in spending too', () => {
    const stepped = plan({
      ...a,
      spendingChanges: [{ id: 's', fromAge: 74, amount: 30000 }],
    })
    // Ann's age anchors the axis and keeps counting after she has gone: at
    // t=4 she would be 74, so the step applies, scaled to £21,000.
    expect(row(simulate(stepped), 4).outgoings).toBeCloseTo(21000, 6)
  })

  it('stays at the full amount when the survivor share is set to 100%', () => {
    expect(row(simulate(plan({ ...a, survivorSpendingPct: 100 })), 3).outgoings).toBeCloseTo(
      20000,
      6,
    )
  })

  it('leaves the mortgage as it was', () => {
    const withMortgage = plan({
      ...a,
      properties: [
        {
          ...defaultAssumptions.properties[0],
          id: 'home',
          ownerId: 'ann',
          mortgageAnnualPayment: 6000,
          mortgageYearsRemaining: 10,
          sellAtAge: null,
        },
      ],
    })
    // £14,000 of spending plus the full £6,000 payment.
    expect(row(simulate(withMortgage), 3).outgoings).toBeCloseTo(20000, 6)
  })
})

describe('a salary-based survivor’s pension', () => {
  const scheme = makeDbScheme({
    id: 'nuvos',
    name: 'Nuvos',
    accruedAnnualPension: 12000,
    accruing: false,
    normalPensionAge: 65,
    survivorPensionPct: 37.5,
  })
  const a = plan({
    people: [
      person({ id: 'ann', lifeExpectancy: 72, pensionType: 'db', dbSchemes: [scheme] }),
      person({ id: 'bob' }),
    ],
    pots: [pot({ balance: 500000 })],
  })
  const rows = simulate(a)

  it('pays Ann her own £12,000 while she is alive', () => {
    expect(who(row(rows, 2), 'ann').dbIncome).toBeCloseTo(12000, 6)
    expect(who(row(rows, 2), 'bob').survivorPension).toBe(0)
  })

  it('stops Ann’s pension when she dies', () => {
    expect(who(row(rows, 3), 'ann').dbIncome).toBe(0)
  })

  it('pays Bob 37.5% of it, £4,500, for the rest of his life', () => {
    for (const t of [3, 10, 15]) {
      const bob = who(row(rows, t), 'bob')
      expect(bob.survivorPension).toBeCloseTo(4500, 6)
      expect(bob.dbIncome).toBeCloseTo(4500, 6)
      expect(row(rows, t).dbIncomeTotal).toBeCloseTo(4500, 6)
    }
  })

  it('is taxed as Bob’s income', () => {
    // Bob's £15,000 state pension plus £4,500 is £19,500, £6,930 over the
    // £12,570 allowance: £1,386 at 20%.
    const taxed = plan({
      ...a,
      people: [a.people[0], { ...a.people[1], statePensionAnnual: 15000 }],
      tax: { ...defaultAssumptions.tax, enabled: true },
    })
    expect(who(row(simulate(taxed), 3), 'bob').taxPaid).toBeCloseTo(1386, 6)
  })

  it('is paid from the death even if Ann had not reached her pension age', () => {
    // Ann is 60 and dies in her 62nd year, three years before Nuvos would
    // have paid her. Her preserved pension still carries its survivor's share.
    const young = plan({
      ...a,
      people: [
        { ...a.people[0], currentAge: 60, lifeExpectancy: 61 },
        { ...a.people[1], currentAge: 60 },
      ],
    })
    const r = simulate(young)
    expect(who(row(r, 1), 'ann').dbIncome).toBe(0)
    expect(who(row(r, 2), 'bob').survivorPension).toBeCloseTo(4500, 6)
  })

  it('does not pay the lump sum of someone who died before it was due', () => {
    const young = plan({
      ...a,
      people: [
        {
          ...a.people[0],
          currentAge: 60,
          lifeExpectancy: 61,
          dbSchemes: [{ ...scheme, lumpSum: 30000 }],
        },
        { ...a.people[1], currentAge: 60 },
      ],
    })
    const r = simulate(young)
    // Nuvos would have paid at 65, t=5. Ann is gone by then, so the ISA only
    // ever falls by what Bob spends.
    expect(r.some((x) => x.potOneOffs[0] > 0)).toBe(false)
    expect(row(r, 5).potStartBalances[0] - row(r, 5).potBalances[0]).toBeCloseTo(
      row(r, 5).withdrawal,
      6,
    )
  })

  it('counts what Ann built up by working, not just what she had to start', () => {
    // Ann is 55 and still working on £40,000 at 2.3% accrual: £920 a year
    // on top of £12,000. She works t=0..2 and dies after t=2, leaving
    // £14,760, of which Bob gets 37.5%: £5,535.
    const working = plan({
      ...a,
      people: [
        {
          ...a.people[0],
          currentAge: 55,
          lifeExpectancy: 57,
          retirementAge: 65,
          currentAnnualIncome: 40000,
          dbSchemes: [{ ...scheme, accruing: true, accrualRatePct: 2.3 }],
        },
        { ...a.people[1], currentAge: 55 },
      ],
    })
    expect(who(row(simulate(working), 3), 'bob').survivorPension).toBeCloseTo(5535, 6)
  })

  it('pays nothing for a scheme with no survivor’s share', () => {
    const none = plan({
      ...a,
      people: [
        { ...a.people[0], dbSchemes: [{ ...scheme, survivorPensionPct: 0 }] },
        a.people[1],
      ],
    })
    expect(who(row(simulate(none), 3), 'bob').survivorPension).toBe(0)
  })
})

describe('an inherited state pension', () => {
  const a = plan({
    people: [
      person({ id: 'ann', lifeExpectancy: 72, statePensionAnnual: 11000, statePensionInherited: 3000 }),
      person({ id: 'bob', statePensionAnnual: 11000 }),
    ],
    pots: [pot({ balance: 500000 })],
  })
  const rows = simulate(a)

  it('adds £3,000 to Bob’s own once Ann has died', () => {
    const bob = who(row(rows, 3), 'bob')
    expect(bob.inheritedStatePension).toBeCloseTo(3000, 6)
    expect(bob.statePension).toBeCloseTo(14000, 6)
    expect(row(rows, 3).statePensionTotal).toBeCloseTo(14000, 6)
  })

  it('waits for Bob’s own State Pension Age', () => {
    // Ann dies after 70, at t=1, when Bob is 65. He reaches 67 at t=3.
    const early = plan({
      ...a,
      people: [{ ...a.people[0], lifeExpectancy: 70 }, { ...a.people[1], currentAge: 64 }],
    })
    const rows = simulate(early)
    expect(who(row(rows, 1), 'bob').inheritedStatePension).toBe(0)
    expect(who(row(rows, 2), 'bob').inheritedStatePension).toBe(0)
    expect(who(row(rows, 3), 'bob').inheritedStatePension).toBeCloseTo(3000, 6)
  })
})

describe('a DC pension left to the survivor', () => {
  /*
   * Bob has a £20,000 state pension: £7,430 over the allowance, £1,486 of
   * tax. Spending stays at £30,000 after Ann dies (survivor share 100%), so
   * Bob needs £30,000 − (£20,000 − £1,486) = £11,486 more, and the only place
   * it can come from is the pension Ann left.
   */
  const a = plan({
    people: [
      person({ id: 'ann', lifeExpectancy: 72, currentPensionPot: 200000 }),
      person({ id: 'bob', statePensionAnnual: 20000 }),
    ],
    retirementAnnualExtras: 30000,
    survivorSpendingPct: 100,
    tax: { ...defaultAssumptions.tax, enabled: true },
  })

  it('comes out tax-free when Ann died before 75', () => {
    const r = row(simulate(a), 3)
    expect(r.shortfall).toBeCloseTo(0, 6)
    expect(who(r, 'ann').pensionWithdrawal).toBeCloseTo(11486, 4)
    expect(r.taxPaid).toBeCloseTo(1486, 4)
  })

  it('is taxed in full as Bob’s income when Ann died at 75 or over', () => {
    // Ann's life expectancy of 76 has her die at t=7. No tax-free quarter:
    // 80% of each pound reaches Bob, so £11,486 takes £14,357.50 gross.
    const late = plan({
      ...a,
      people: [{ ...a.people[0], lifeExpectancy: 76 }, a.people[1]],
    })
    const r = row(simulate(late), 7)
    expect(r.shortfall).toBeCloseTo(0, 6)
    expect(who(r, 'ann').pensionWithdrawal).toBeCloseTo(14357.5, 4)
    expect(who(r, 'bob').taxablePensionWithdrawal).toBeCloseTo(14357.5, 4)
    expect(who(r, 'bob').taxPaid).toBeCloseTo(1486 + 2871.5, 4)
    expect(who(r, 'ann').taxPaid).toBe(0)
  })

  it('can be drawn straight away, even before Ann’s access age', () => {
    // Both 50; Ann dies after 52. Her pension would have stayed locked until
    // 57, but an inherited pension can be drawn at any age.
    const young = plan({
      ...a,
      people: [
        { ...a.people[0], currentAge: 50, retirementAge: 50, lifeExpectancy: 52 },
        { ...a.people[1], currentAge: 50, retirementAge: 50, statePensionAnnual: 0 },
      ],
      retirementAnnualExtras: 10000,
      tax: { ...defaultAssumptions.tax, enabled: false },
    })
    const rows = simulate(young)
    expect(row(rows, 0).blockedByLock).toBe(true)
    expect(row(rows, 3).shortfall).toBeCloseTo(0, 6)
    expect(row(rows, 3).lockedBalance).toBeCloseTo(0, 6)
    expect(who(row(rows, 3), 'ann').pensionWithdrawal).toBeCloseTo(10000, 6)
  })
})

describe('savings left to the survivor', () => {
  it('rebases a general investment account to its value at death', () => {
    // £100,000 that cost £20,000. Sold by Ann, that is an £80,000 gain. Left
    // to Bob, the gain dies with her and his sales realise nothing.
    const a = plan({
      people: [person({ id: 'ann', lifeExpectancy: 72 }), person({ id: 'bob' })],
      pots: [
        pot({ id: 'gia', name: 'GIA', kind: 'taxable', balance: 100000, costBasis: 20000, ownerId: 'ann' }),
      ],
      retirementAnnualExtras: 10000,
      tax: { ...defaultAssumptions.tax, enabled: true },
    })
    const rows = simulate(a)
    expect(row(rows, 2).realisedGains).toBeGreaterThan(0)
    expect(row(rows, 3).withdrawal).toBeCloseTo(7000, 6)
    expect(row(rows, 3).realisedGains).toBeCloseTo(0, 6)
    expect(row(rows, 3).capitalGainsTax).toBe(0)
  })

  it('opens a Lifetime ISA that was still locked', () => {
    const a = plan({
      people: [
        person({ id: 'ann', currentAge: 50, lifeExpectancy: 52 }),
        person({ id: 'bob', currentAge: 50 }),
      ],
      pots: [pot({ id: 'lisa', name: 'LISA', balance: 100000, accessibleFromAge: 60, ownerId: 'ann' })],
      livingCostsAnnualExtras: 10000,
    })
    const rows = simulate(a)
    expect(row(rows, 2).shortfall).toBeCloseTo(10000, 6)
    expect(row(rows, 3).shortfall).toBeCloseTo(0, 6)
    expect(row(rows, 3).withdrawal).toBeCloseTo(7000, 6)
  })

  it('stops Ann’s contributions', () => {
    const a = plan({
      people: [
        // Ann's pay covers her saving, so the ISA is not funding itself.
        person({
          id: 'ann',
          currentAge: 50,
          lifeExpectancy: 52,
          retirementAge: 65,
          currentAnnualIncome: 10000,
          takeHomePay: 10000,
        }),
        person({ id: 'bob', currentAge: 50, retirementAge: 65 }),
      ],
      pots: [pot({ balance: 0, annualContribution: 5000, ownerId: 'ann' })],
      livingCostsAnnualExtras: 0,
    })
    const rows = simulate(a)
    expect(row(rows, 2).potContributions[0]).toBeCloseTo(5000, 6)
    expect(row(rows, 3).potContributions[0]).toBe(0)
  })
})

describe('a death before retirement', () => {
  // Ann earns £30,000 take-home until she dies after 52; Bob has already
  // retired. While she works, the household is on working-age spending.
  const a = plan({
    people: [
      person({
        id: 'ann',
        currentAge: 50,
        lifeExpectancy: 52,
        retirementAge: 65,
        currentAnnualIncome: 40000,
        takeHomePay: 30000,
      }),
      person({ id: 'bob', currentAge: 50, retirementAge: 50 }),
    ],
    pots: [pot({ balance: 500000 })],
    livingCostsAnnualExtras: 25000,
    retirementAnnualExtras: 20000,
  })
  const rows = simulate(a)

  it('stops her salary', () => {
    expect(row(rows, 2).salaryTotal).toBeCloseTo(30000, 6)
    expect(row(rows, 3).salaryTotal).toBe(0)
  })

  it('moves the household onto retirement spending, at the survivor’s share', () => {
    expect(row(rows, 2).householdRetired).toBe(false)
    expect(row(rows, 3).householdRetired).toBe(true)
    expect(row(rows, 3).outgoings).toBeCloseTo(14000, 6)
  })
})

describe('plans saved before survivors were modelled', () => {
  const old = JSON.parse(JSON.stringify(plan({}))) as Record<string, unknown>
  delete old.survivorSpendingPct
  const people = old.people as Record<string, unknown>[]
  people.forEach((p) => delete p.statePensionInherited)
  people[0].pensionType = 'db'
  people[0].dbSchemes = [{ id: 's', name: 'alpha', accruedAnnualPension: 5000 }]
  const loaded = coerceAssumptions(old)

  it('assume a survivor spends 70% of what the couple did', () => {
    expect(loaded.survivorSpendingPct).toBe(70)
  })

  it('assume a 37.5% survivor’s pension, the Nuvos and alpha figure', () => {
    expect(loaded.people[0].dbSchemes[0].survivorPensionPct).toBe(37.5)
  })

  it('assume no inherited state pension', () => {
    expect(loaded.people.every((p) => p.statePensionInherited === 0)).toBe(true)
  })

  it('clamp shares read from a file', () => {
    const wild = coerceAssumptions({
      ...old,
      survivorSpendingPct: -20,
      people: [{ ...people[0], dbSchemes: [{ id: 's', survivorPensionPct: 400 }] }, people[1]],
    })
    expect(wild.survivorSpendingPct).toBe(0)
    expect(wild.people[0].dbSchemes[0].survivorPensionPct).toBe(100)
  })
})

describe('a one-person plan', () => {
  // With nobody to survive them, nothing about death applies, so the new
  // settings cannot move the projection: an old save with none of them and
  // the same plan set to extremes come out identical.
  const single = plan({
    people: [person({ id: 'ann', lifeExpectancy: 80, statePensionAnnual: 9000 })],
    pots: [pot({ balance: 200000, ownerId: 'ann' })],
  })
  const old = JSON.parse(JSON.stringify(single)) as Record<string, unknown>
  delete old.survivorSpendingPct
  ;(old.people as Record<string, unknown>[]).forEach((p) => delete p.statePensionInherited)

  it('projects exactly as before, whatever the survivor settings say', () => {
    const loaded = coerceAssumptions(old)
    const extreme = coerceAssumptions({
      ...old,
      survivorSpendingPct: 10,
      people: [{ ...(old.people as Record<string, unknown>[])[0], statePensionInherited: 50000 }],
    })
    expect(simulate(extreme)).toEqual(simulate(loaded))
    expect(simulate(loaded).every((r) => r.people[0].alive)).toBe(true)
  })

  it('ends at that person’s life expectancy', () => {
    const rows = simulate(coerceAssumptions(old))
    expect(rows[rows.length - 1].age).toBe(80)
  })
})
