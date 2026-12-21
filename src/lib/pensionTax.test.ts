import { describe, expect, it } from 'vitest'
import {
  alphaMemberContributionPct,
  annualAllowanceCharge,
  applyAnnualAllowance,
  rasHigherRateRelief,
  reliefLimit,
  taperedAnnualAllowance,
} from './pensionTax'
import { coerceAssumptions, defaultAssumptions, makePerson, potPresets } from './storage'
import { potContributionAt, simulate, takeHomeBase } from './projection'
import { defaultTaxSettings, estimateTakeHome } from './tax'
import type { Assumptions, Person, SavingsPot } from './types'

const t = defaultTaxSettings
const off = { ...defaultTaxSettings, enabled: false }

describe('take-home pay by relief method', () => {
  // £50,000 with 5% (£2,500) going in, all basic rate once it is out.
  it('net pay: the pension escapes income tax but not NI', () => {
    const r = estimateTakeHome(50000, 5, t, 'netPay')
    expect(r.pensionContribution).toBe(2500)
    expect(r.incomeTax).toBeCloseTo(34930 * 0.2, 2) // (47,500 − 12,570) at 20%
    expect(r.nationalInsurance).toBeCloseTo(37430 * 0.08, 2) // on the full 50,000
    expect(r.takeHome).toBeCloseTo(47500 - 6986 - 2994.4, 2)
  })

  it('salary sacrifice: the pension escapes both', () => {
    const r = estimateTakeHome(50000, 5, t, 'salarySacrifice')
    expect(r.nationalInsurance).toBeCloseTo(34930 * 0.08, 2)
    expect(r.takeHome).toBeCloseTo(47500 - 6986 - 2794.4, 2)
  })

  it('relief at source: pay 80% from taxed pay, and £2,500 still lands', () => {
    const r = estimateTakeHome(50000, 5, t, 'reliefAtSource')
    expect(r.pensionContribution).toBe(2000)
    expect(r.pensionContributionGross).toBe(2500)
    expect(r.incomeTax).toBeCloseTo(37430 * 0.2, 2) // on the full 50,000
    // For a basic-rate taxpayer it comes to exactly what net pay leaves.
    expect(r.takeHome).toBeCloseTo(estimateTakeHome(50000, 5, t, 'netPay').takeHome, 6)
  })

  it('costs a higher-rate taxpayer the same either way once the refund is in', () => {
    // £80,000 with £4,000 going in. Net pay saves 40% on it straight away;
    // relief at source saves 20% at source and the other 20% via the refund.
    const net = estimateTakeHome(80000, 5, t, 'netPay')
    const ras = estimateTakeHome(80000, 5, t, 'reliefAtSource')
    const refund = rasHigherRateRelief(80000, 4000, t)
    expect(refund).toBeCloseTo(800, 6)
    expect(ras.takeHome + refund).toBeCloseTo(net.takeHome, 6)
  })

  it('takes the whole contribution and nothing else when tax is off', () => {
    for (const method of ['netPay', 'salarySacrifice', 'reliefAtSource'] as const) {
      expect(estimateTakeHome(50000, 5, off, method).takeHome).toBe(47500)
    }
  })
})

describe('higher-rate relief at source', () => {
  it('is nothing for a basic-rate taxpayer', () => {
    expect(rasHigherRateRelief(40000, 2000, t)).toBe(0)
  })

  it('also wins back a tapered personal allowance', () => {
    // £110,000 with £10,000 gross in. Without it: allowance 7,570, taxable
    // 102,430 → 7,540 + 64,730 × 40% = 33,432. With it the allowance is whole
    // again and the basic band is 47,700 wide: taxable 97,430 → 9,540 +
    // 49,730 × 40% = 29,432. Refund 4,000.
    expect(rasHigherRateRelief(110000, 10000, t)).toBeCloseTo(4000, 6)
  })

  it('is nothing with tax switched off', () => {
    expect(rasHigherRateRelief(110000, 10000, off)).toBe(0)
  })
})

describe('relief limit', () => {
  it('is earnings, or £3,600 if that is more', () => {
    expect(reliefLimit(0)).toBe(3600)
    expect(reliefLimit(2000)).toBe(3600)
    expect(reliefLimit(45000)).toBe(45000)
  })
})

describe('tapered annual allowance', () => {
  it.each([
    [190000, 500000, 60000, 'threshold income under £200,000: no taper at all'],
    [250000, 260000, 60000, 'adjusted income at the limit: no taper yet'],
    [250000, 300000, 40000, '£40,000 over: £20,000 off'],
    [250000, 360000, 10000, 'exactly down to the floor'],
    [400000, 500000, 10000, 'never below the floor'],
  ])('threshold %i, adjusted %i → %i (%s)', (threshold, adjusted, want) => {
    expect(taperedAnnualAllowance(threshold, adjusted, t)).toBe(want)
  })
})

describe('carry forward', () => {
  it('banks what a quiet year leaves and drops the oldest year', () => {
    const r = applyAnnualAllowance(50000, 60000, [1, 2, 3])
    expect(r.excess).toBe(0)
    expect(r.carryForward).toEqual([2, 3, 10000])
  })

  it('uses this year first, then the oldest year', () => {
    const r = applyAnnualAllowance(100000, 60000, [10000, 20000, 30000])
    expect(r.excess).toBe(0)
    expect(r.carryForwardUsed).toBe(40000)
    // 10k and 20k gone, 20k of the newest left; this year leaves nothing.
    expect(r.carryForward).toEqual([0, 20000, 0])
  })

  it('charges what nothing covers', () => {
    const r = applyAnnualAllowance(200000, 60000, [10000, 20000, 30000])
    expect(r.excess).toBe(80000)
    expect(r.carryForward).toEqual([0, 0, 0])
  })
})

describe('annual allowance charge', () => {
  it('taxes the excess as the top slice of income', () => {
    // £45,000 income leaves 5,270 of basic band: 5,270 at 20% + 4,730 at 40%.
    expect(annualAllowanceCharge(10000, 45000, t)).toBeCloseTo(1054 + 1892, 6)
  })

  it('is nothing with tax off or nothing over', () => {
    expect(annualAllowanceCharge(10000, 45000, off)).toBe(0)
    expect(annualAllowanceCharge(0, 45000, t)).toBe(0)
  })
})

describe('alpha member contributions', () => {
  it.each([
    [20000, 4.6],
    [36199, 4.6],
    [36200, 5.45],
    [56000, 5.45],
    [56001, 7.35],
    [150000, 7.35],
    [150001, 8.05],
  ])('£%i pays %f%%', (salary, pct) => {
    expect(alphaMemberContributionPct(salary)).toBe(pct)
  })
})

// --- Through the projection -------------------------------------------------

/**
 * One person, salary held flat in real terms (growth equals inflation), no
 * state pension, no savings and nothing to spend, so the only tax is what the
 * pension rules put there.
 */
function plan(person: Partial<Person>, rest: Partial<Assumptions> = {}): Assumptions {
  return coerceAssumptions({
    ...defaultAssumptions,
    inflationRate: 2.5,
    people: [
      makePerson({
        id: 'me',
        currentAge: 40,
        retirementAge: 45,
        lifeExpectancy: 50,
        salaryGrowthRate: 2.5,
        statePensionAnnual: 0,
        statePensionAge: 99,
        currentPensionPot: 0,
        employeePensionPct: 0,
        employerPensionPct: 0,
        ...person,
      }),
    ],
    pots: [],
    properties: [],
    drawdownOrder: [],
    livingCostsMonthly: 0,
    livingCostsAnnualExtras: 0,
    retirementMonthly: 0,
    retirementAnnualExtras: 0,
    spendingChanges: [],
    oneOffEvents: [],
    tax: { ...defaultTaxSettings },
    ...rest,
  })
}

function preset(startsWith: string): SavingsPot {
  const found = potPresets.find((p) => p.label.startsWith(startsWith))
  if (!found) throw new Error(`no preset labelled ${startsWith}`)
  return { ...found.defaults, id: 'pot', ownerId: 'me' } as SavingsPot
}

describe('salary-based scheme contributions', () => {
  const db: Partial<Person> = {
    pensionType: 'db',
    currentAnnualIncome: 45000,
    dbMemberContributionPct: 5.45,
    pensionReliefMethod: 'netPay',
    dbSchemes: [
      {
        id: 'alpha',
        name: 'alpha',
        accruedAnnualPension: 0,
        accrualRatePct: 2.32,
        accruing: true,
        normalPensionAge: 67,
        followsStatePensionAge: false,
        lumpSum: 0,
        survivorPensionPct: 37.5,
      },
    ],
  }

  it('come off take-home pay', () => {
    const a = plan(db)
    const want = estimateTakeHome(45000, 5.45, t, 'netPay').takeHome
    expect(takeHomeBase(a.people[0], a.tax)).toBeCloseTo(want, 6)
    expect(simulate(a)[0].salaryTotal).toBeCloseTo(want, 6)
    // £2,452.50 in, before tax: 2,452.50 × (1 − 20%) less to spend.
    const none = plan({ ...db, dbMemberContributionPct: 0 })
    expect(takeHomeBase(none.people[0], none.tax) - want).toBeCloseTo(2452.5 * 0.8, 6)
  })

  it('stop once no scheme is building up', () => {
    const preserved = plan({
      ...db,
      dbSchemes: db.dbSchemes!.map((s) => ({ ...s, accruing: false })),
    })
    const want = estimateTakeHome(45000, 0, t, 'netPay').takeHome
    expect(takeHomeBase(preserved.people[0], preserved.tax)).toBeCloseTo(want, 6)
  })

  it('count 16 times the new pension against the allowance', () => {
    // 2.32% of 45,000 = 1,044 a year of pension, worth 16,704.
    const row = simulate(plan(db))[0]
    expect(row.people[0].pensionInput).toBeCloseTo(16704, 6)
    expect(row.annualAllowanceCharge).toBe(0)
  })
})

describe('SIPP relief in the projection', () => {
  it('only tops up £2,880 for someone with no earnings', () => {
    // No salary, so relief stops at £3,600 gross: £2,880 of the £8,000 gets
    // its 25%, and the rest lands as paid.
    const a = plan(
      { currentAnnualIncome: 0 },
      { pots: [{ ...preset('SIPP'), balance: 0, annualContribution: 8000 }] },
    )
    const row = simulate(a)[0]
    expect(row.potContributions[0]).toBeCloseTo(8000 + 720, 6)
    // The household paid £8,000, not £8,720.
    expect(row.potContributionsTotal).toBeCloseTo(8000, 6)
    expect(row.outgoings).toBeCloseTo(8000, 6)
  })

  it('tops up the lot for someone earning more than they pay in', () => {
    const a = plan(
      { currentAnnualIncome: 45000 },
      { pots: [{ ...preset('SIPP'), balance: 0, annualContribution: 8000 }] },
    )
    expect(simulate(a)[0].potContributions[0]).toBeCloseTo(10000, 6)
  })

  it('pays a higher-rate taxpayer the rest of their relief', () => {
    // £80,000 salary, no workplace pension, £8,000 into a SIPP: £10,000 gross
    // widens the basic band by £10,000, all of it out of the 40% band.
    const a = plan(
      { currentAnnualIncome: 80000 },
      { pots: [{ ...preset('SIPP'), balance: 0, annualContribution: 8000 }] },
    )
    const row = simulate(a)[0]
    expect(row.pensionReliefReclaimed).toBeCloseTo(2000, 6)
    expect(row.guaranteedIncome - row.salaryTotal).toBeCloseTo(2000, 6)
  })

  it('pairs with a pension call the pure function still answers alone', () => {
    // Without the owner's earnings to hand there is no limit to apply.
    expect(potContributionAt({ ...preset('SIPP'), annualContribution: 8000 }, 40, false, 60)).toBe(
      10000,
    )
  })

  it('counts only what the household pays into a LISA as spent', () => {
    const a = plan(
      { currentAnnualIncome: 45000 },
      { pots: [{ ...preset('Lifetime'), balance: 0, annualContribution: 4000 }] },
    )
    const row = simulate(a)[0]
    expect(row.potContributions[0]).toBeCloseTo(5000, 6)
    expect(row.outgoings).toBeCloseTo(4000, 6)
  })
})

describe('relief at source through a workplace pot', () => {
  it('adds the self-assessment refund as income', () => {
    const a = plan({
      currentAnnualIncome: 80000,
      employeePensionPct: 5,
      pensionReliefMethod: 'reliefAtSource',
    })
    const row = simulate(a)[0]
    expect(row.people[0].pensionContribution).toBeCloseTo(4000, 6)
    expect(row.pensionReliefReclaimed).toBeCloseTo(800, 6)
  })

  it('adds nothing under net pay, where the relief is already in take-home', () => {
    const a = plan({ currentAnnualIncome: 80000, employeePensionPct: 5 })
    expect(simulate(a)[0].pensionReliefReclaimed).toBe(0)
  })
})

describe('annual allowance in the projection', () => {
  // £100,000 salary, 10% own and 60% employer: £70,000 in, £10,000 over.
  const big: Partial<Person> = {
    currentAnnualIncome: 100000,
    employeePensionPct: 10,
    employerPensionPct: 60,
  }

  it('charges saving over the allowance at the top rate it reaches', () => {
    // Taxable pay is 90,000 after net pay; the 10,000 excess takes it to
    // 100,000, all of it at 40% and still clear of the allowance taper.
    const row = simulate(plan(big))[0]
    expect(row.people[0].pensionInput).toBeCloseTo(70000, 6)
    expect(row.people[0].annualAllowance).toBe(60000)
    expect(row.annualAllowanceCharge).toBeCloseTo(4000, 6)
    expect(row.taxPaid).toBeCloseTo(4000, 6)
  })

  it('lets unused allowance from before the plan cover it', () => {
    const rows = simulate(plan({ ...big, unusedAnnualAllowance: 25000 }))
    // 25,000 brought in covers 10,000 in each of the first two years, and the
    // 5,000 left covers half of the third. Then it has expired.
    expect(rows[0].annualAllowanceCharge).toBe(0)
    expect(rows[1].annualAllowanceCharge).toBe(0)
    expect(rows[2].annualAllowanceCharge).toBeCloseTo(2000, 6)
    expect(rows[3].annualAllowanceCharge).toBeCloseTo(4000, 6)
  })

  it('carries a quiet year forward into a big one', () => {
    // £30,000 a year in, then a £100,000 lump sum at 42: that year is
    // £130,000 against 60,000 plus 30,000 from each of the two years before,
    // which leaves 10,000 over. On £100,000 of pay that lands where the
    // personal allowance tapers: 40% plus 20% for the lost allowance.
    const a = plan(
      { currentAnnualIncome: 100000, employerPensionPct: 30 },
      {
        oneOffEvents: [{ id: 'e', name: 'Lump sum', atAge: 42, amount: 100000, targetId: 'pension:me' }],
      },
    )
    const rows = simulate(a)
    expect(rows[0].annualAllowanceCharge).toBe(0)
    expect(rows[1].annualAllowanceCharge).toBe(0)
    expect(rows[2].people[0].pensionInput).toBeCloseTo(130000, 6)
    expect(rows[2].annualAllowanceCharge).toBeCloseTo(6000, 6)
  })

  it('tapers the allowance for a very high earner', () => {
    // £300,000 salary with 10% from the employer: threshold income 300,000,
    // adjusted 330,000, so the allowance is 60,000 − 35,000 = 25,000. £30,000
    // in leaves 5,000 over, charged at 45%.
    const row = simulate(plan({ currentAnnualIncome: 300000, employerPensionPct: 10 }))[0]
    expect(row.people[0].annualAllowance).toBe(25000)
    expect(row.annualAllowanceCharge).toBeCloseTo(2250, 6)
  })

  it('charges nothing with tax switched off', () => {
    const a = plan(big, { tax: { ...defaultTaxSettings, enabled: false } })
    expect(simulate(a)[0].annualAllowanceCharge).toBe(0)
  })
})

describe('saves from before relief was modelled', () => {
  it('get net pay, no carry forward, and alpha rates on their salary', () => {
    const old = { ...defaultAssumptions.people[0], currentAnnualIncome: 60000 } as Record<
      string,
      unknown
    >
    delete old.pensionReliefMethod
    delete old.unusedAnnualAllowance
    delete old.dbMemberContributionPct
    const [person] = coerceAssumptions({ ...defaultAssumptions, people: [old] }).people
    expect(person.pensionReliefMethod).toBe('netPay')
    expect(person.unusedAnnualAllowance).toBe(0)
    expect(person.dbMemberContributionPct).toBe(7.35)
  })

  it('keep a method they chose and refuse one they could not have', () => {
    const people = coerceAssumptions({
      ...defaultAssumptions,
      people: [
        { ...defaultAssumptions.people[0], pensionReliefMethod: 'reliefAtSource' },
        { ...defaultAssumptions.people[0], id: 'b', pensionReliefMethod: 'cash' },
      ],
    }).people
    expect(people[0].pensionReliefMethod).toBe('reliefAtSource')
    expect(people[1].pensionReliefMethod).toBe('netPay')
  })
})
