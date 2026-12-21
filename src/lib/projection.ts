import {
  annualAllowanceCharge,
  applyAnnualAllowance,
  DB_INPUT_FACTOR,
  rasHigherRateRelief,
  reliefLimit,
  taperedAnnualAllowance,
} from './pensionTax'
import type { CarryForward } from './pensionTax'
import {
  capitalGainsTax,
  estimateTakeHome,
  gainOnDisposal,
  grossUpPension,
  grossUpTaxable,
  marginalTax,
  taxFreePart,
} from './tax'
import type { TakeHomeEstimate, TaxSettings } from './tax'
import { ownedLabel } from './format'
import { pensionSourceId, personIdFromSource } from './types'
import { inheritedPensionTax, survivorSpendingFactor, survivorshipAt } from './survivor'
import type {
  Assumptions,
  ContributionStep,
  DbScheme,
  Person,
  PersonYear,
  SavingsPot,
  YearRow,
} from './types'

/**
 * The longest a projection will ever run, in years. Ages are bounded well
 * below this when they are read in; this is the backstop that holds even if
 * one is not.
 */
export const MAX_PROJECTION_YEARS = 120

/**
 * The share of salary this person pays into a pension themselves, gross. For
 * a pot that is their own contribution; for a salary-based scheme it is the
 * member contribution, charged only while a scheme is still building up.
 */
export function contributionPctFor(person: Person, age = person.currentAge): number {
  if (person.pensionType === 'dc') return pensionPctAt(person, age).employeePct
  return person.dbSchemes.some((s) => s.accruing)
    ? Math.max(0, person.dbMemberContributionPct)
    : 0
}

/**
 * Spendable pay. A take-home figure entered by hand always wins; otherwise it
 * is estimated from gross, because treating gross as spendable overstates what
 * the household has by thousands a year.
 */
export function takeHomeBase(
  person: Person,
  tax: TaxSettings,
  age = person.currentAge,
): number {
  if (person.takeHomePay > 0) return person.takeHomePay
  return takeHomeEstimateFor(person, tax, age).takeHome
}

/** The full estimate, for showing the working in the UI. */
export function takeHomeEstimateFor(
  person: Person,
  tax: TaxSettings,
  age = person.currentAge,
): TakeHomeEstimate {
  return estimateTakeHome(
    person.currentAnnualIncome,
    contributionPctFor(person, age),
    tax,
    person.pensionReliefMethod,
  )
}

/** The age a defined-benefit tranche starts paying. alpha tracks the SPA. */
export function schemePensionAge(scheme: DbScheme, person: Person): number {
  return scheme.followsStatePensionAge ? person.statePensionAge : scheme.normalPensionAge
}

/**
 * Converts a nominal annual growth rate into a "real" (inflation-adjusted) rate.
 * The whole model runs in today's money: pots grow at their real rate, and
 * living costs, desired income, state pensions, mortgage payments and accrued
 * defined-benefit pensions are treated as holding their real value. Salaries
 * are the exception — each has its own growth rate, so pay can outpace
 * inflation.
 */
export function realRate(nominalPct: number, inflationPct: number): number {
  return (1 + nominalPct / 100) / (1 + inflationPct / 100) - 1
}

export function findPerson(a: Assumptions, id: string): Person | undefined {
  return a.people.find((p) => p.id === id)
}

/** The person whose ages govern a pot's access and contribution rules. */
export function potOwner(a: Assumptions, pot: SavingsPot): Person {
  return findPerson(a, pot.ownerId) ?? a.people[0]
}

/**
 * The age this pot unlocks, in its owner's years. Pots set to follow
 * retirement track whatever retirement age that person is modelled at.
 */
export function effectiveAccessAge(pot: SavingsPot, ownerRetirementAge: number): number {
  return pot.accessAtRetirement ? ownerRetirementAge : pot.accessibleFromAge
}

export function effectiveContributionEndAge(
  pot: SavingsPot,
  ownerRetirementAge: number,
): number {
  return pot.contributionEndsAtRetirement ? ownerRetirementAge : pot.contributionEndAge
}

/** Working-life living costs: regular monthly spend plus yearly extras. */
export function workingCostsAnnual(a: Assumptions): number {
  return Math.max(0, a.livingCostsMonthly) * 12 + Math.max(0, a.livingCostsAnnualExtras)
}

/** Baseline retirement spend: regular monthly spend plus yearly extras. */
export function retirementBaselineAnnual(a: Assumptions): number {
  return Math.max(0, a.retirementMonthly) * 12 + Math.max(0, a.retirementAnnualExtras)
}

/**
 * Planned household spend at a given age of the first person: the baseline,
 * overridden by the latest step-change that has taken effect by then.
 */
export function spendingAtAge(a: Assumptions, age: number): number {
  let amount = retirementBaselineAnnual(a)
  const bands = [...a.spendingChanges].sort((x, y) => x.fromAge - y.fromAge)
  for (const band of bands) {
    if (age >= band.fromAge) amount = band.amount
  }
  return Math.max(0, amount)
}

/**
 * What is being paid into a pot at a given age, before any bonus or relief —
 * the base amount, or the latest scheduled step that has come into effect.
 *
 * Deliberately a single pass that keeps the latest qualifying step rather
 * than sorting: this runs for every pot in every year, and the whole loop
 * runs again for each retirement search and each Monte Carlo trial, so a
 * sort per call would be thousands of them. It also means the stored order
 * of the steps does not matter.
 */
export function amountFromSchedule(
  base: number,
  steps: readonly ContributionStep[],
  age: number,
): number {
  let amount = Math.max(0, base)
  let latest = -Infinity
  for (const step of steps) {
    if (age >= step.fromAge && step.fromAge >= latest) {
      latest = step.fromAge
      amount = Math.max(0, step.amount)
    }
  }
  return amount
}

export function contributionAmountAt(pot: SavingsPot, ownerAge: number): number {
  return amountFromSchedule(pot.annualContribution, pot.contributionSchedule, ownerAge)
}

/**
 * What share of salary goes into a DC pension at a given age, split back into
 * the employee and employer halves.
 *
 * A step carries the combined percentage, because that is the figure the year
 * grid ticks on and off: a career break or a change of scheme moves both
 * halves together. The split follows the headline ratio, so someone paying 5%
 * against an employer's 3% who drops to half still has their employer paying
 * the larger share of it.
 */
export function pensionPctAt(
  person: Person,
  age: number,
): { employeePct: number; employerPct: number } {
  const employee = Math.max(0, person.employeePensionPct)
  const employer = Math.max(0, person.employerPensionPct)
  const headline = employee + employer
  if (person.pensionSchedule.length === 0) {
    return { employeePct: employee, employerPct: employer }
  }
  const combined = amountFromSchedule(headline, person.pensionSchedule, age)
  if (combined <= 0) return { employeePct: 0, employerPct: 0 }
  // Nothing to take a ratio from, so it all counts as the employee's.
  if (headline <= 0) return { employeePct: combined, employerPct: 0 }
  const scale = combined / headline
  return { employeePct: employee * scale, employerPct: employer * scale }
}

/**
 * What the owner pays into a pot this year out of their own money, before any
 * bonus or relief — nothing once contributions have stopped.
 */
export function potPaymentAt(
  pot: SavingsPot,
  ownerAge: number,
  ownerRetired: boolean,
  ownerRetirementAge: number,
): number {
  if (ownerRetired || ownerAge >= effectiveContributionEndAge(pot, ownerRetirementAge)) return 0
  return contributionAmountAt(pot, ownerAge)
}

/**
 * The amount landing in a pot this year, including any government bonus or
 * tax relief (a LISA's 25% top-up on the first £4,000, a SIPP's relief).
 *
 * A pension pot's relief is also limited by `reliefRoomGross`: relief is only
 * given on personal contributions up to the owner's earnings, or £3,600 gross
 * if that is more. What is paid in beyond that still lands, just without
 * relief. Leave it out where the owner's earnings are not to hand.
 */
export function potContributionAt(
  pot: SavingsPot,
  ownerAge: number,
  ownerRetired: boolean,
  ownerRetirementAge: number,
  reliefRoomGross = Number.POSITIVE_INFINITY,
): number {
  const contribution = potPaymentAt(pot, ownerAge, ownerRetired, ownerRetirementAge)
  const rate = Math.max(0, pot.bonusRatePct) / 100
  let bonusable = Math.min(contribution, Math.max(0, pot.bonusCapAnnual))
  if (pot.kind === 'pension') {
    // The room is gross; what is paid is net of the relief that grosses it up.
    bonusable = Math.min(bonusable, Math.max(0, reliefRoomGross) / (1 + rate))
  }
  return contribution + bonusable * rate
}

/**
 * Mortgage payments due across every property in a given year.
 *
 * Mortgages used to be a single household figure. They now belong to the
 * property they are secured on, so selling a house clears its own debt — but
 * the rest of the app still wants one number per year, which is this.
 */
export function mortgagePaymentAt(a: Assumptions, t: number): number {
  return a.properties.reduce(
    (sum, pr) =>
      Math.max(0, pr.mortgageYearsRemaining) - t > 0
        ? sum + Math.max(0, pr.mortgageAnnualPayment)
        : sum,
    0,
  )
}

/** Years until the last mortgage in the household is paid off. */
export function mortgageYearsRemaining(a: Assumptions): number {
  return a.properties.reduce(
    (most, pr) => Math.max(most, Math.max(0, pr.mortgageYearsRemaining)),
    0,
  )
}

/** Still owed across every property today. */
export function totalMortgageBalance(a: Assumptions): number {
  return a.properties.reduce((sum, pr) => sum + Math.max(0, pr.mortgageBalance), 0)
}

/** Property value less what is still owed on it, today. */
export function propertyEquity(a: Assumptions): number {
  return a.properties.reduce(
    (sum, pr) => sum + Math.max(0, Math.max(0, pr.value) - Math.max(0, pr.mortgageBalance)),
    0,
  )
}

/** Selling costs as a share of value: never negative, never over the value. */
function clampPct(v: number): number {
  return Math.min(100, Math.max(0, v))
}

export function annualPensionContribution(
  person: Person,
  salary: number,
  age = person.currentAge,
): number {
  if (person.pensionType !== 'dc') return 0
  const { employeePct, employerPct } = pensionPctAt(person, age)
  return salary * ((employeePct + employerPct) / 100)
}

/** Every drawable source: savings pots plus each person's DC pension. */
export function allSourceIds(a: Assumptions): string[] {
  return [
    ...a.pots.map((p) => p.id),
    ...a.people.filter((p) => p.pensionType === 'dc').map((p) => pensionSourceId(p.id)),
  ]
}

/**
 * The drawdown priority list, repaired against the current household: stored
 * ids that no longer exist are dropped and anything new is appended, so the
 * stored order stays valid as pots and people are added or removed.
 */
export function resolveDrawdownOrder(a: Assumptions, stored: string[]): string[] {
  const valid = allSourceIds(a)
  const validSet = new Set(valid)
  const order = (stored ?? []).filter((id) => validSet.has(id))
  const seen = new Set(order)
  for (const id of valid) {
    if (!seen.has(id)) {
      order.push(id)
      seen.add(id)
    }
  }
  return order
}

/** Retirement ages actually being modelled — overridden for one person when scanning. */
export interface RetirementOverride {
  personId: string
  retirementAge: number
}

function retirementAgeFor(person: Person, override?: RetirementOverride): number {
  return override && override.personId === person.id ? override.retirementAge : person.retirementAge
}

/**
 * Simulates the household year by year, in today's money.
 *
 * Each year: salaries, state pensions and defined-benefit pensions are counted
 * as income; anything the household still needs is drawn from savings pots and
 * DC pensions that are unlocked at that point.
 */
export function simulate(
  a: Assumptions,
  override?: RetirementOverride,
  /**
   * Optional per-year shock to every real investment return, in decimal (0.05
   * = five points better than assumed). Used by the Monte Carlo run so the
   * order of good and bad years matters, not just the average.
   */
  returnShocks?: number[],
): YearRow[] {
  const rows: YearRow[] = []
  if (a.people.length === 0) return rows

  const currentYear = new Date().getFullYear()
  const potGrowth = a.pots.map((p) => realRate(p.growthRate, a.inflationRate))
  const order = resolveDrawdownOrder(a, a.drawdownOrder)
  const potIndexById = new Map(a.pots.map((p, i) => [p.id, i]))

  const retirementAges = new Map(
    a.people.map((p) => [p.id, retirementAgeFor(p, override)] as const),
  )

  // Run to the last year anyone is expected to be alive, but never further
  // than a life could run. Every year costs a pass of this loop, and the loop
  // runs ~45 times for the retirement search and ~500 for Monte Carlo, so an
  // age that slipped through — a hand-edited backup, a mistyped field — would
  // otherwise hang the tab for hours with no way back.
  const horizon = Math.min(
    MAX_PROJECTION_YEARS,
    Math.max(
      ...a.people.map((p) => Math.max(0, p.lifeExpectancy - p.currentAge)),
      ...a.people.map(
        (p) => Math.max(0, (retirementAges.get(p.id) ?? p.retirementAge) - p.currentAge),
      ),
    ),
  )

  const propertyGrowth = a.properties.map((pr) => realRate(pr.growthRate, a.inflationRate))
  const propertyValues = a.properties.map((pr) => Math.max(0, pr.value))
  const propertyMortgages = a.properties.map((pr) => Math.max(0, pr.mortgageBalance))
  const propertiesSold = new Set<string>()

  let balances = a.pots.map((p) => Math.max(0, p.balance))
  /*
   * Base cost of each taxable pot, carried year to year beside its balance
   * so a sale knows how much of what it takes is gain. Every other kind of
   * pot holds a standing 0: there is no gain to measure in an ISA.
   */
  let bases = a.pots.map((p) => (p.kind === 'taxable' ? Math.max(0, p.costBasis) : 0))
  const pensionPots = new Map(
    a.people.map((p) => [p.id, p.pensionType === 'dc' ? Math.max(0, p.currentPensionPot) : 0]),
  )
  // Every person has a pensionPots entry, including salary-based ones whose
  // pot is a standing 0 — so membership here, not the map, says who has a pot.
  const dcPersonIds = new Set(
    a.people.filter((p) => p.pensionType === 'dc').map((p) => p.id),
  )
  // Accrued annual pension per scheme, keyed "<personId>:<schemeId>".
  const dbAccrued = new Map<string, number>()
  a.people.forEach((p) => {
    if (p.pensionType !== 'db') return
    p.dbSchemes.forEach((sch) => {
      dbAccrued.set(`${p.id}:${sch.id}`, Math.max(0, sch.accruedAnnualPension))
    })
  })
  const lumpSumPaid = new Set<string>()
  // Tax-free pension cash is capped over a lifetime, so it carries across years.
  const taxFreeUsed = new Map<string, number>(a.people.map((p) => [p.id, 0]))
  // Unused annual allowance, oldest year first. What was left over before the
  // plan starts is one figure with no years attached, so it is treated as the
  // newest — usable for the plan's first three years, then gone.
  const carryForward = new Map<string, CarryForward>(
    a.people.map((p) => [p.id, [0, 0, Math.max(0, p.unusedAnnualAllowance)]]),
  )

  // Who had already died by the previous year, so a death can be noticed in
  // the year it first takes effect.
  let deadBefore = new Set<string>()

  for (let t = 0; t <= horizon; t++) {
    const anchorAge = a.people[0].currentAge + t
    const survivorship = survivorshipAt(a, t)
    const { dead } = survivorship
    /**
     * Whose income a pound of this person's pension counts as. Someone who has
     * died is taxed through their survivor: whatever is drawn from what they
     * left lands on the survivor's tax bill, and so does any capital gain.
     */
    const taxpayerFor = (personId: string): string =>
      survivorship.survivorOf(personId)?.id ?? personId
    /*
     * Mortgages run down in a straight line to zero at the end of their term.
     * A real repayment mortgage is interest-heavy early, so this understates
     * what is still owed in the first years; it is the outstanding balance at
     * a *sale* that matters here, and that is usually years out.
     */
    let mortgagePayment = 0
    let mortgageActive = false
    a.properties.forEach((pr, i) => {
      if (propertiesSold.has(pr.id)) return
      const yearsLeft = Math.max(0, pr.mortgageYearsRemaining) - t
      if (yearsLeft <= 0) {
        propertyMortgages[i] = 0
        return
      }
      mortgageActive = true
      mortgagePayment += Math.max(0, pr.mortgageAnnualPayment)
      propertyMortgages[i] = Math.max(0, propertyMortgages[i] - propertyMortgages[i] / yearsLeft)
    })

    const accessAges = a.pots.map((pot) => {
      const owner = potOwner(a, pot)
      return effectiveAccessAge(pot, retirementAges.get(owner.id) ?? owner.retirementAge)
    })
    const potOwnerAges = a.pots.map((pot) => potOwner(a, pot).currentAge + t)
    // A pot whose owner has died passes to the survivor, who can reach it
    // straight away: a Lifetime ISA carries no withdrawal charge on death, and
    // an inherited pension can be drawn at any age.
    const potOpen = a.pots.map(
      (pot, i) => dead.has(potOwner(a, pot).id) || potOwnerAges[i] >= accessAges[i],
    )
    const pensionOpen = (person: Person): boolean =>
      dead.has(person.id) || person.currentAge + t >= person.pensionAccessAge

    /*
     * A taxable pot inherited on a death is rebased to what it is worth on the
     * day: there is no capital gains tax on death, and the survivor takes the
     * holdings at market value. Without this the survivor would be taxed on a
     * gain the estate never had to pay.
     */
    a.pots.forEach((pot, i) => {
      const ownerId = potOwner(a, pot).id
      if (pot.kind === 'taxable' && dead.has(ownerId) && !deadBefore.has(ownerId)) {
        bases[i] = balances[i]
      }
    })
    deadBefore = dead

    // --- Income and contributions for each person ---
    const peopleYears: PersonYear[] = []
    const pensionYear = new Map<string, PensionYearState>()
    let salaryTotal = 0
    let grossSalaryTotal = 0
    let statePensionTotal = 0
    let dbIncomeTotal = 0
    let householdRetired = true

    for (const person of a.people) {
      const age = person.currentAge + t
      const alive = !dead.has(person.id)
      const retireAt = retirementAges.get(person.id) ?? person.retirementAge
      // Someone who has died is no longer working, so they cannot hold the
      // household back from retirement spending.
      const retired = !alive || age >= retireAt
      if (!retired) householdRetired = false

      const realSalaryGrowth = realRate(person.salaryGrowthRate, a.inflationRate)
      const growth = (1 + realSalaryGrowth) ** t
      // Gross drives pension accrual and contribution percentages; take-home is
      // what the household can actually spend.
      const salary = retired ? 0 : Math.max(0, person.currentAnnualIncome) * growth
      // Pay into a pension and less of the salary reaches the bank, so a year
      // the schedule pauses contributions is a year with more spendable pay.
      const takeHome = retired ? 0 : takeHomeBase(person, a.tax, age) * growth
      grossSalaryTotal += salary
      salaryTotal += takeHome

      // The member's own workplace contribution, gross, and which deductions
      // it escapes. Relief at source is paid from taxed pay, so the salary
      // stays fully taxable and the relief arrives another way.
      const method = person.pensionReliefMethod
      const memberContribution = salary * (contributionPctFor(person, age) / 100)
      const sacrificed = method === 'salarySacrifice' ? memberContribution : 0
      const personalContribution = method === 'salarySacrifice' ? 0 : memberContribution
      const state: PensionYearState = {
        taxableSalary: method === 'reliefAtSource' ? salary : salary - memberContribution,
        sacrificed,
        rasGross: method === 'reliefAtSource' ? memberContribution : 0,
        // Relief on personal contributions stops at earnings (or £3,600).
        // Sacrificed pay is not earnings, and the workplace contribution
        // uses up its share of the limit before any SIPP does.
        reliefRoom: Math.max(0, reliefLimit(salary - sacrificed) - personalContribution),
        input: 0,
        employerInput: 0,
      }
      pensionYear.set(person.id, state)

      const statePension =
        alive && age >= person.statePensionAge ? Math.max(0, person.statePensionAnnual) : 0
      statePensionTotal += statePension

      // Defined contribution: grow the pot and add contributions.
      let pensionContribution = 0
      if (person.pensionType === 'dc') {
        const realGrowth = Math.max(
          -1,
          realRate(person.pensionGrowthRate, a.inflationRate) + (returnShocks?.[t] ?? 0),
        )
        pensionContribution = retired ? 0 : annualPensionContribution(person, salary, age)
        state.input += pensionContribution
        state.employerInput += retired ? 0 : salary * (pensionPctAt(person, age).employerPct / 100)
        pensionPots.set(
          person.id,
          (pensionPots.get(person.id) ?? 0) * (1 + realGrowth) + pensionContribution,
        )
      }

      // Defined benefit: each tranche accrues and pays on its own rules.
      let dbIncome = 0
      const schemeYears: PersonYear['dbSchemes'] = []
      if (person.pensionType === 'db') {
        let newPension = 0
        for (const scheme of person.dbSchemes) {
          const key = `${person.id}:${scheme.id}`
          if (scheme.accruing && !retired) {
            const accrual = salary * (Math.max(0, scheme.accrualRatePct) / 100)
            newPension += accrual
            dbAccrued.set(key, (dbAccrued.get(key) ?? 0) + accrual)
          }
          const accrued = dbAccrued.get(key) ?? 0
          let income = 0
          // A pension in payment stops at death; what the partner gets instead
          // is added to their own record below. A lump sum not yet paid out
          // is not paid at all — death grants are outside the model.
          if (alive && age >= schemePensionAge(scheme, person)) {
            income = accrued
            if (!lumpSumPaid.has(key) && scheme.lumpSum > 0) {
              lumpSumPaid.add(key)
              const target = balances.findIndex((_b, i) => potOpen[i])
              if (target >= 0) {
                balances[target] += scheme.lumpSum
                if (a.pots[target].kind === 'taxable') bases[target] += scheme.lumpSum
              }
            }
          }
          dbIncome += income
          schemeYears.push({ id: scheme.id, name: scheme.name, accrued, income })
        }
        // Saving in a salary-based scheme is the value of the extra pension
        // promised. Whatever of that the member did not pay for themselves is
        // the employer's contribution, which is what adjusted income adds.
        const dbInput = newPension * DB_INPUT_FACTOR
        state.input += dbInput
        state.employerInput += Math.max(0, dbInput - memberContribution)
      }
      dbIncomeTotal += dbIncome

      peopleYears.push({
        id: person.id,
        name: person.name,
        age,
        alive,
        retired,
        salary,
        takeHome,
        pensionContribution,
        pensionPot: pensionPots.get(person.id) ?? 0,
        pensionWithdrawal: 0,
        dbSchemes: schemeYears,
        dbIncome,
        survivorPension: 0,
        statePension,
        inheritedStatePension: 0,
        taxPaid: 0,
        taxablePensionWithdrawal: 0,
        pensionInput: 0,
        annualAllowance: 0,
        annualAllowanceCharge: 0,
        pensionReliefReclaimed: 0,
      })
    }

    /*
     * --- Survivors' pensions ---
     * Each salary-based scheme pays its survivor's share of what the member
     * had built up, from the year after the death for the rest of the
     * survivor's life — whether or not the member had started drawing it,
     * which is how Nuvos and alpha treat a preserved pension. Any inherited
     * state pension waits for the survivor's own State Pension Age.
     */
    for (const person of a.people) {
      const survivor = survivorship.survivorOf(person.id)
      if (!survivor) continue
      const py = peopleYears.find((x) => x.id === survivor.id)
      if (!py) continue
      if (person.pensionType === 'db') {
        const pension = person.dbSchemes.reduce(
          (sum, scheme) =>
            sum +
            (dbAccrued.get(`${person.id}:${scheme.id}`) ?? 0) *
              (Math.min(100, Math.max(0, scheme.survivorPensionPct)) / 100),
          0,
        )
        py.survivorPension += pension
        py.dbIncome += pension
        dbIncomeTotal += pension
      }
      if (py.age >= survivor.statePensionAge) {
        const inherited = Math.max(0, person.statePensionInherited)
        py.inheritedStatePension += inherited
        py.statePension += inherited
        statePensionTotal += inherited
      }
    }

    // --- Pot contributions ---
    // What the household pays in, and what lands once any bonus or relief is
    // added. Only the first leaves the budget.
    const potPayments = a.pots.map((pot, i) => {
      const owner = potOwner(a, pot)
      const retireAt = retirementAges.get(owner.id) ?? owner.retirementAge
      const stopped = dead.has(owner.id) || potOwnerAges[i] >= retireAt
      return potPaymentAt(pot, potOwnerAges[i], stopped, retireAt)
    })
    const potContributions = a.pots.map((pot, i) => {
      const owner = potOwner(a, pot)
      const retireAt = retirementAges.get(owner.id) ?? owner.retirementAge
      // Contributions stop at retirement, and at death.
      const stopped = dead.has(owner.id) || potOwnerAges[i] >= retireAt
      const state = pensionYear.get(owner.id)
      if (pot.kind !== 'pension' || !state) {
        return potContributionAt(pot, potOwnerAges[i], stopped, retireAt)
      }
      // A SIPP is relief at source: what is relieved is grossed up, uses up
      // the owner's relief limit, and widens their basic-rate band.
      const landed = potContributionAt(
        pot,
        potOwnerAges[i],
        stopped,
        retireAt,
        state.reliefRoom,
      )
      const relief = landed - potPayments[i]
      const rate = Math.max(0, pot.bonusRatePct) / 100
      const relievedGross = rate > 0 ? relief + relief / rate : 0
      state.reliefRoom = Math.max(0, state.reliefRoom - relievedGross)
      state.rasGross += relievedGross
      state.input += landed
      return landed
    })
    // Snapshot before growth so the table can reconcile:
    // start + interest + contributions - withdrawals = end.
    const shock = returnShocks?.[t] ?? 0
    const potStartBalances = [...balances]
    // A pot can lose value in a bad year, but never goes negative from returns.
    const potInterest = balances.map((b, i) => b * Math.max(-1, potGrowth[i] + shock))
    balances = balances.map((b, i) => b + potInterest[i] + potContributions[i])
    // Money paid in has already been paid for, so it adds to the base cost.
    // Growth does not — the gap it opens up is exactly the unrealised gain.
    bases = bases.map((c, i) => (a.pots[i].kind === 'taxable' ? c + potContributions[i] : c))

    // One-off lump sums land after growth, so a windfall doesn't earn a full
    // year's return in the year it arrives — the same treatment contributions
    // get. Money in is spendable straight away, subject to the pot's own
    // access rules; money out can never take a pot below zero.
    const potOneOffs = new Array<number>(balances.length).fill(0)

    // Gains realised this year, per person. CGT has an annual exempt amount
    // and bands that fill up, so every disposal has to know what came before
    // it rather than being charged in isolation.
    const realisedGains = new Map<string, number>()

    /**
     * Takes `gross` out of a pot, and for a taxable one works out the gain
     * that realises. Base cost falls by the same share of itself that the
     * balance falls by — the pooling rule, where every unit sold carries the
     * pot's average cost rather than the cost of any particular purchase.
     *
     * The gain is recorded rather than charged, because what it costs depends
     * on the owner's income for the year, which is not known at every call
     * site. `chargeGains` settles up once it is.
     */
    const disposeFrom = (i: number, gross: number): number => {
      const take = Math.min(gross, balances[i])
      if (take <= 0) return 0
      const pot = a.pots[i]
      if (pot.kind !== 'taxable') {
        balances[i] -= take
        return 0
      }
      const gain = gainOnDisposal(take, balances[i], bases[i])
      bases[i] -= bases[i] * (take / balances[i])
      balances[i] -= take
      const ownerId = taxpayerFor(potOwner(a, pot).id)
      realisedGains.set(ownerId, (realisedGains.get(ownerId) ?? 0) + gain)
      return gain
    }

    /**
     * Moves money into or out of a named destination — a savings pot, or a
     * person's DC pension. Money out can never take the destination below
     * zero. Shared by one-off events and by the proceeds of a property sale,
     * which both have to land somewhere the plan already knows about.
     */
    const depositTo = (targetId: string, amount: number): void => {
      // A pension destination is locked until that person's access age, like
      // the rest of their pot. Salary-based schemes hold no pot at all, so
      // there is nowhere for the money to go.
      const pensionPersonId = personIdFromSource(targetId)
      if (pensionPersonId !== null) {
        if (!dcPersonIds.has(pensionPersonId)) return
        // Money paid into a pension counts against the annual allowance
        // however it arrives.
        const state = pensionYear.get(pensionPersonId)
        if (state && amount > 0) state.input += amount
        const current = pensionPots.get(pensionPersonId) ?? 0
        pensionPots.set(
          pensionPersonId,
          current + (amount < 0 ? -Math.min(current, -amount) : amount),
        )
        return
      }
      const i = potIndexById.get(targetId)
      if (i === undefined) return
      if (amount < 0) {
        // Taking money out is a disposal like any other, gain and all.
        const taken = Math.min(balances[i], -amount)
        disposeFrom(i, taken)
        potOneOffs[i] -= taken
        return
      }
      potOneOffs[i] += amount
      balances[i] += amount
      if (a.pots[i].kind === 'taxable') bases[i] += amount
      if (a.pots[i].kind === 'pension') {
        const state = pensionYear.get(potOwner(a, a.pots[i]).id)
        if (state) state.input += amount
      }
    }

    for (const event of a.oneOffEvents) {
      if (event.atAge !== anchorAge) continue
      depositTo(event.targetId, event.amount)
    }

    /*
     * Property: grow it, then sell it if this is the year. Selling is the only
     * way a house becomes spendable — it is never a drawdown source, because
     * you cannot take a year's income out of one. Buying something smaller in
     * its place releases the difference and keeps the rest growing.
     *
     * Note the deliberate omission: `returnShocks` is not applied here. The
     * Monte Carlo run exists to show sequence risk on a pot being drawn down,
     * and a house is neither drawn down nor sold at a random time.
     */
    let propertyReleased = 0
    a.properties.forEach((pr, i) => {
      if (propertiesSold.has(pr.id)) return
      propertyValues[i] *= 1 + propertyGrowth[i]

      if (pr.sellAtAge === null) return
      const owner = findPerson(a, pr.ownerId) ?? a.people[0]
      if (owner.currentAge + t < pr.sellAtAge) return

      propertiesSold.add(pr.id)
      const afterCosts = propertyValues[i] * (1 - clampPct(pr.sellingCostsPct) / 100)
      const replacement = Math.max(0, pr.replacementValue)
      const released = Math.max(0, afterCosts - propertyMortgages[i] - replacement)
      propertyValues[i] = replacement
      propertyMortgages[i] = 0
      propertyReleased += released
      if (released > 0) depositTo(pr.proceedsTargetId, released)
    })

    // --- Spending, tax, and the gap to fill ---
    // Salaries are entered as take-home, so only pension income is taxed here.
    // ISA and savings withdrawals are returns of capital and stay untaxed.
    const spending =
      (householdRetired ? spendingAtAge(a, anchorAge) : workingCostsAnnual(a)) *
      survivorSpendingFactor(a, survivorship)
    // Paying into a savings pot is a call on income exactly like spending it:
    // the money is no longer available to live on. Leaving it out let the plan
    // fund its own saving out of nothing. Only what the household pays counts:
    // a LISA bonus or SIPP relief is added by the government, not bought.
    // Workplace pension contributions are already deducted before take-home
    // pay, so only pot payments are added here.
    const potContributionsTotal = potPayments.reduce((s, c) => s + c, 0)
    const outgoings = spending + mortgagePayment + potContributionsTotal

    /*
     * Pension saving against the annual allowance, and relief at source
     * claimed back above the basic rate. Both are settled on income before any
     * drawdown — saving and drawing in the same year is rare, and drawdown
     * after 55 would usually bring the money purchase allowance into play
     * instead, which is not modelled.
     */
    let allowanceChargeTotal = 0
    let reliefReclaimedTotal = 0
    const allowanceCharge = new Map<string, number>()
    for (const py of peopleYears) {
      const state = pensionYear.get(py.id)
      if (!state) continue
      const income = state.taxableSalary + py.statePension + py.dbIncome
      // Threshold income takes relief-at-source saving off and puts salary
      // sacrificed back; adjusted income is everything, employer money too.
      const thresholdIncome = income - state.rasGross + state.sacrificed
      const adjustedIncome = py.salary + py.statePension + py.dbIncome + state.employerInput
      const allowance = taperedAnnualAllowance(thresholdIncome, adjustedIncome, a.tax)
      const outcome = applyAnnualAllowance(
        state.input,
        allowance,
        carryForward.get(py.id) ?? [0, 0, 0],
      )
      carryForward.set(py.id, outcome.carryForward)
      const charge = annualAllowanceCharge(outcome.excess, income, a.tax)
      const reclaimed = rasHigherRateRelief(income, state.rasGross, a.tax)
      py.pensionInput = state.input
      py.annualAllowance = allowance
      py.annualAllowanceCharge = charge
      py.pensionReliefReclaimed = reclaimed
      allowanceCharge.set(py.id, charge)
      allowanceChargeTotal += charge
      reliefReclaimedTotal += reclaimed
    }

    const guaranteedIncome =
      salaryTotal + statePensionTotal + dbIncomeTotal + reliefReclaimedTotal

    // Running taxable total per person, so each further withdrawal is charged
    // at the right band rather than a flat average rate.
    const taxBase = new Map<string, number>()
    const personTax = new Map<string, number>()
    const taxableDrawn = new Map<string, number>()
    let taxTotal = 0

    for (const py of peopleYears) {
      // Salary sits under pension income in the bands, less whatever went
      // into a pension before tax.
      const taxableSalary = pensionYear.get(py.id)?.taxableSalary ?? py.salary
      const pensionIncome = py.statePension + py.dbIncome
      const tax =
        marginalTax(taxableSalary, pensionIncome, a.tax) + (allowanceCharge.get(py.id) ?? 0)
      taxBase.set(py.id, taxableSalary + pensionIncome)
      personTax.set(py.id, tax)
      taxableDrawn.set(py.id, 0)
      taxTotal += tax
    }

    let cgtTotal = 0
    const cgtCharged = new Map<string, number>()
    /**
     * Brings a person's capital gains bill up to date with the gains they
     * have realised so far this year, and returns what doing so cost.
     *
     * Charging the difference, rather than each gain on its own, keeps the
     * exempt amount and the basic-rate band split right however many
     * disposals a year ends up holding.
     */
    const chargeGains = (personId: string): number => {
      const due = capitalGainsTax(
        realisedGains.get(personId) ?? 0,
        taxBase.get(personId) ?? 0,
        a.tax,
      )
      const extra = due - (cgtCharged.get(personId) ?? 0)
      if (extra === 0) return 0
      cgtCharged.set(personId, due)
      personTax.set(personId, (personTax.get(personId) ?? 0) + extra)
      taxTotal += extra
      cgtTotal += extra
      return extra
    }
    // One-off withdrawals land before income is known, so whatever they
    // realised is charged now that it is.
    for (const person of a.people) chargeGains(person.id)

    // What the household can actually spend before touching any pot.
    const netGuaranteed = guaranteedIncome - taxTotal
    const netNeed = outgoings - netGuaranteed

    const potTaken = new Array<number>(balances.length).fill(0)
    const pensionTaken = new Map<string, number>()
    let withdrawal = 0
    let netDelivered = 0
    let shortfall = 0
    let blockedByLock = false

    /**
     * Pension tax for a pension that belonged to `ownerId`: whose bands it
     * fills, and how much of it may come out tax-free.
     *
     * A living owner draws on their own bands with their own lifetime
     * tax-free allowance. A pension left by someone who has died is the
     * survivor's to draw: entirely tax-free if the death came before 75, and
     * otherwise taxed in full as the survivor's income with no tax-free
     * share, because that allowance belonged to the person who died.
     */
    const pensionTaxFor = (
      ownerId: string,
    ): { taxpayer: string; freeRemaining: number; taxFree: boolean } => {
      const owner = findPerson(a, ownerId)
      if (owner && dead.has(ownerId)) {
        return {
          taxpayer: taxpayerFor(ownerId),
          freeRemaining: 0,
          taxFree: inheritedPensionTax(owner) === 'tax-free',
        }
      }
      return {
        taxpayer: ownerId,
        freeRemaining: Math.max(
          0,
          a.tax.taxFreeLumpSumAllowance - (taxFreeUsed.get(ownerId) ?? 0),
        ),
        taxFree: false,
      }
    }

    /** The gross to take from `ownerId`'s pension for `net` to reach the household. */
    const pensionGrossFor = (ownerId: string, net: number): number => {
      const rule = pensionTaxFor(ownerId)
      if (rule.taxFree) return Math.max(0, net)
      return grossUpPension(net, taxBase.get(rule.taxpayer) ?? 0, a.tax, rule.freeRemaining)
    }

    /**
     * Settles the income tax on `gross` taken from a pension that belonged to
     * `ownerId`, against whoever is liable for it, and returns the tax.
     */
    const taxPensionDraw = (ownerId: string, gross: number): number => {
      const rule = pensionTaxFor(ownerId)
      if (rule.taxFree) return 0
      const free = taxFreePart(gross, a.tax, rule.freeRemaining)
      const taxable = gross - free
      if (free > 0) taxFreeUsed.set(ownerId, (taxFreeUsed.get(ownerId) ?? 0) + free)
      const base = taxBase.get(rule.taxpayer) ?? 0
      const extraTax = marginalTax(base, taxable, a.tax)
      taxableDrawn.set(rule.taxpayer, (taxableDrawn.get(rule.taxpayer) ?? 0) + taxable)
      taxBase.set(rule.taxpayer, base + taxable)
      personTax.set(rule.taxpayer, (personTax.get(rule.taxpayer) ?? 0) + extraTax)
      taxTotal += extraTax
      return extraTax
    }

    /** Draws gross from a DC pot, returning the spendable amount after tax. */
    const drawPension = (personId: string, grossWanted: number): number => {
      const available = pensionPots.get(personId) ?? 0
      const gross = Math.min(available, grossWanted)
      if (gross <= 0) return 0
      const extraTax = taxPensionDraw(personId, gross)
      pensionPots.set(personId, available - gross)
      pensionTaken.set(personId, (pensionTaken.get(personId) ?? 0) + gross)
      withdrawal += gross
      const net = gross - extraTax
      netDelivered += net
      return net
    }

    /**
     * Draws a *net* amount from a pot, returning what the household actually
     * gets to spend.
     *
     * A savings pot was funded from taxed money, so net and gross are the
     * same. A pension pot — a SIPP — was not, so the amount has to be grossed
     * up and taxed on the way out exactly as a workplace DC pot is, sharing
     * the owner's tax bands and their lifetime tax-free allowance. Grossing up
     * happens here rather than at the call sites, so callers can keep asking
     * for the net amount they need whatever kind of pot answers.
     */
    const drawPot = (i: number, netWanted: number): number => {
      const want = Math.max(0, netWanted)
      if (want <= 0 || balances[i] <= 0) return 0
      const pot = a.pots[i]

      if (pot.kind !== 'pension') {
        const ownerId = taxpayerFor(potOwner(a, pot).id)
        // An unwrapped pot has to sell more than is wanted, because the gain
        // on what it sells is taxed. An ISA sells exactly what is wanted.
        const gross =
          pot.kind === 'taxable'
            ? Math.min(
                balances[i],
                grossUpTaxable(
                  want,
                  balances[i],
                  bases[i],
                  realisedGains.get(ownerId) ?? 0,
                  taxBase.get(ownerId) ?? 0,
                  a.tax,
                ),
              )
            : Math.min(balances[i], want)
        if (gross <= 0) return 0
        disposeFrom(i, gross)
        potTaken[i] += gross
        withdrawal += gross
        const net = gross - chargeGains(ownerId)
        netDelivered += net
        return net
      }

      const ownerId = potOwner(a, pot).id
      const gross = Math.min(balances[i], pensionGrossFor(ownerId, want))
      if (gross <= 0) return 0
      const extraTax = taxPensionDraw(ownerId, gross)
      balances[i] -= gross
      potTaken[i] += gross
      withdrawal += gross
      const net = gross - extraTax
      netDelivered += net
      return net
    }

    if (netNeed > 0) {
      const openPots = a.pots.map((_p, i) => (potOpen[i] ? i : -1)).filter((i) => i >= 0)
      const openPensions = a.people.filter((p) => p.pensionType === 'dc' && pensionOpen(p))

      if (a.drawdownStrategy === 'priority') {
        let remaining = netNeed
        for (const id of order) {
          if (remaining <= 0.01) break
          const personId = personIdFromSource(id)
          if (personId) {
            const person = findPerson(a, personId)
            if (!person || person.pensionType !== 'dc') continue
            if (!pensionOpen(person)) continue
            remaining -= drawPension(personId, pensionGrossFor(personId, remaining))
            continue
          }
          const i = potIndexById.get(id)
          if (i === undefined || !potOpen[i]) continue
          remaining -= drawPot(i, remaining)
        }
      } else {
        // Split the net need across sources by balance share. A pension share
        // needs grossing up, and a capped source leaves a remainder, so repeat
        // over whatever still has a balance.
        let remaining = netNeed
        for (let pass = 0; pass < 4 && remaining > 0.01; pass++) {
          const potShare = openPots.map((i) => balances[i])
          const pensionShare = openPensions.map((p) => pensionPots.get(p.id) ?? 0)
          const total =
            potShare.reduce((sm, v) => sm + v, 0) + pensionShare.reduce((sm, v) => sm + v, 0)
          if (total <= 0.01) break
          const want = remaining
          let got = 0
          openPots.forEach((i, k) => {
            got += drawPot(i, want * (potShare[k] / total))
          })
          openPensions.forEach((p, k) => {
            const netWanted = want * (pensionShare[k] / total)
            got += drawPension(p.id, pensionGrossFor(p.id, netWanted))
          })
          if (got <= 0.01) break
          remaining -= got
        }
      }

      if (netNeed - netDelivered > 0.01) {
        shortfall = netNeed - netDelivered
        const lockedNow =
          balances.reduce((sm, b, i) => (potOpen[i] ? sm : sm + b), 0) +
          a.people.reduce(
            (sm, p) =>
              p.pensionType === 'dc' && !pensionOpen(p) ? sm + (pensionPots.get(p.id) ?? 0) : sm,
            0,
          )
        blockedByLock = lockedNow > 0.01
      }
    }

    balances = balances.map((b) => Math.max(0, b))
    bases = bases.map((c) => Math.max(0, c))

    // A pot that funds its own contribution is churn, not activity: paying
    // £30k in and taking £28k straight back out to afford it is really a £2k
    // contribution. Cancelling the two off leaves every balance untouched —
    // both sides move by the same amount — but stops the charts reporting a
    // drawdown that never happened. Contributions funded from a *different*
    // pot are real transfers and survive this.
    let contributionChurn = 0
    potPayments.forEach((paid, i) => {
      const offset = Math.min(paid, potTaken[i])
      if (offset <= 0) return
      potContributions[i] -= offset
      potTaken[i] -= offset
      contributionChurn += offset
    })
    const reportedContributions = potContributionsTotal - contributionChurn
    const reportedWithdrawal = withdrawal - contributionChurn
    const reportedOutgoings = outgoings - contributionChurn

    // Fold the final pot/pension state back into this year's person records.
    for (const py of peopleYears) {
      py.pensionPot = Math.max(0, pensionPots.get(py.id) ?? 0)
      py.pensionWithdrawal = pensionTaken.get(py.id) ?? 0
      py.taxPaid = personTax.get(py.id) ?? 0
      py.taxablePensionWithdrawal = taxableDrawn.get(py.id) ?? 0
    }

    const propertyEquityTotal = propertyValues.reduce(
      (sum, v, i) => sum + Math.max(0, v - propertyMortgages[i]),
      0,
    )
    const potsTotal = balances.reduce((s, b) => s + b, 0)
    const pensionsTotal = peopleYears.reduce((s, p) => s + p.pensionPot, 0)
    const lockedBalance =
      balances.reduce((s, b, i) => (potOpen[i] ? s : s + b), 0) +
      peopleYears.reduce((s, py) => {
        const person = findPerson(a, py.id)
        if (!person || person.pensionType !== 'dc') return s
        return pensionOpen(person) ? s : s + py.pensionPot
      }, 0)

    rows.push({
      year: currentYear + t,
      t,
      age: anchorAge,
      people: peopleYears,
      potStartBalances,
      potInterest,
      potBalances: [...balances],
      potWithdrawals: potTaken,
      potContributions,
      potOneOffs,
      potsTotal,
      propertyValues: [...propertyValues],
      propertyMortgages: [...propertyMortgages],
      propertyEquityTotal,
      propertyReleased,
      pensionsTotal,
      totalPot: potsTotal + pensionsTotal,
      netWorth: potsTotal + pensionsTotal + propertyEquityTotal,
      lockedBalance,
      salaryTotal,
      grossSalaryTotal,
      statePensionTotal,
      dbIncomeTotal,
      guaranteedIncome,
      taxPaid: taxTotal,
      capitalGainsTax: cgtTotal,
      annualAllowanceCharge: allowanceChargeTotal,
      pensionReliefReclaimed: reliefReclaimedTotal,
      realisedGains: [...realisedGains.values()].reduce((s, g) => s + g, 0),
      netIncome: guaranteedIncome + reportedWithdrawal - taxTotal,
      mortgagePayment,
      mortgageActive,
      potContributionsTotal: reportedContributions,
      outgoings: reportedOutgoings,
      householdRetired,
      withdrawal: reportedWithdrawal,
      shortfall,
      depleted: shortfall > 0.01,
      blockedByLock,
    })
  }

  return rows
}

/** One person's pension tax position as a year is worked out. */
interface PensionYearState {
  /** Salary less anything paid into a pension before tax. */
  taxableSalary: number
  /** Pay given up for employer contributions, added back for the taper test. */
  sacrificed: number
  /** Gross relief-at-source contributions: widen the bands, cut threshold income. */
  rasGross: number
  /** Personal contributions that can still attract relief this year. */
  reliefRoom: number
  /** Saving counted against the annual allowance. */
  input: number
  /** The employer's part of `input`, which adjusted income adds. */
  employerInput: number
}

export interface RetirementSearchResult {
  earliestAge: number | null
  searchedUpTo: number
}

/**
 * Earliest retirement age for one person — everyone else keeps their own
 * planned retirement age — at which the household never falls short.
 */
export interface MaxIncomeResult {
  /** The highest flat yearly retirement spend the plan still sustains. */
  annual: number
  /** True when even spending nothing still falls short, so spending is not the lever. */
  impossible: boolean
}

/** The same plan with retirement spending held flat at a given yearly figure. */
function withFlatRetirementSpend(a: Assumptions, annual: number): Assumptions {
  return {
    ...a,
    retirementMonthly: annual / 12,
    retirementAnnualExtras: 0,
    // A flat ceiling: later step-changes would override the figure being tested.
    spendingChanges: [],
  }
}

/**
 * The most that can be spent every year of retirement with the plan still
 * holding to the end — pots and pensions run down to nothing, but never run
 * out early. A year that falls short is the failure, and emptying the last
 * pot in the final year is not one, so this is the level that uses everything.
 *
 * Spending is flat while searching, so the answer is a ceiling on a level
 * income rather than a reshaping of a plan that steps up or down with age.
 * More spending can only ever make a plan fail sooner, so the test is
 * monotonic and a bisection finds the edge.
 */
export function maxRetirementIncome(a: Assumptions): MaxIncomeResult {
  const run = (annual: number) => simulate(withFlatRetirementSpend(a, annual))
  const survives = (rows: YearRow[]) => !rows.some((r) => r.depleted)

  if (!survives(run(0))) return { annual: 0, impossible: true }

  // Climb until it breaks, so the bracket fits any size of pot.
  let low = 0
  let high = Math.max(10000, retirementBaselineAnnual(a))
  while (high < 1e9 && survives(run(high))) {
    low = high
    high *= 2
  }

  // 30 halvings take any bracket below a penny.
  for (let i = 0; i < 30; i++) {
    const mid = (low + high) / 2
    if (survives(run(mid))) low = mid
    else high = mid
  }
  return { annual: low, impossible: false }
}

export function findEarliestRetirementAge(
  a: Assumptions,
  personId: string,
  maxAge = 85,
): RetirementSearchResult {
  const person = findPerson(a, personId)
  if (!person) return { earliestAge: null, searchedUpTo: maxAge }

  const minAge = person.currentAge + 1
  const cappedMax = Math.max(minAge, maxAge)

  for (let candidate = minAge; candidate <= cappedMax; candidate++) {
    const rows = simulate(a, { personId, retirementAge: candidate })
    if (!rows.some((r) => r.depleted)) return { earliestAge: candidate, searchedUpTo: cappedMax }
  }
  return { earliestAge: null, searchedUpTo: cappedMax }
}

export function firstShortfallRow(rows: YearRow[]): YearRow | null {
  return rows.find((r) => r.depleted) ?? null
}

/**
 * The first year every drawable pot is empty — savings and DC pensions all
 * spent. Guaranteed income (state and salary-based pensions) carries on, so
 * this is not necessarily the year the plan fails.
 */
export function potsExhaustedRow(rows: YearRow[]): YearRow | null {
  return rows.find((r) => r.t > 0 && r.totalPot < 1) ?? null
}

/**
 * The year every locked source has become reachable — the latest pot access
 * age or DC pension access age. Shortfalls before this are a bridging problem
 * (the money exists but can't be touched); after it they mean the money has
 * genuinely run out.
 */
export function fullAccessOffset(a: Assumptions): number {
  const offsets: number[] = [0]
  a.pots.forEach((pot) => {
    const owner = potOwner(a, pot)
    offsets.push(effectiveAccessAge(pot, owner.retirementAge) - owner.currentAge)
  })
  a.people.forEach((p) => {
    if (p.pensionType === 'dc') offsets.push(p.pensionAccessAge - p.currentAge)
  })
  return Math.max(...offsets, 0)
}

export interface ShortfallSummary {
  total: number
  beforeUnlock: number
  afterUnlock: number
  unlockAge: number | null
  unlockYear: number | null
  yearsShort: number
}

/** Total shortfall across the plan, split either side of everything unlocking. */
export function shortfallSummary(a: Assumptions, rows: YearRow[]): ShortfallSummary {
  const offset = fullAccessOffset(a)
  let beforeUnlock = 0
  let afterUnlock = 0
  let yearsShort = 0
  for (const r of rows) {
    if (r.shortfall <= 0.01) continue
    yearsShort++
    if (r.t < offset) beforeUnlock += r.shortfall
    else afterUnlock += r.shortfall
  }
  const anchor = a.people[0]
  return {
    total: beforeUnlock + afterUnlock,
    beforeUnlock,
    afterUnlock,
    unlockAge: anchor ? anchor.currentAge + offset : null,
    unlockYear: rows.length > 0 ? rows[0].year + offset : null,
    yearsShort,
  }
}

/** The largest annual shortfall across the plan. */
export function worstShortfallRow(rows: YearRow[]): YearRow | null {
  let worst: YearRow | null = null
  for (const r of rows) {
    if (r.shortfall > 0.01 && (!worst || r.shortfall > worst.shortfall)) worst = r
  }
  return worst
}

/** The first year money is actually drawn from pots or DC pensions. */
export function drawdownStartRow(rows: YearRow[]): YearRow | null {
  return rows.find((r) => r.withdrawal > 0.01) ?? null
}

/** Points where a pot or a pension becomes reachable, labelled for the charts. */
export function unlockEvents(a: Assumptions): { t: number; label: string }[] {
  const events: { t: number; label: string }[] = []

  a.pots.forEach((pot) => {
    const owner = potOwner(a, pot)
    const access = effectiveAccessAge(pot, owner.retirementAge)
    const t = access - owner.currentAge
    if (t > 0) events.push({ t, label: pot.name })
  })

  const household = a.people.length
  a.people.forEach((person) => {
    if (person.pensionType === 'dc') {
      const t = person.pensionAccessAge - person.currentAge
      if (t > 0) events.push({ t, label: ownedLabel('pension', person.name, household) })
    } else {
      person.dbSchemes.forEach((scheme) => {
        const t = schemePensionAge(scheme, person) - person.currentAge
        if (t > 0) events.push({ t, label: household > 1 ? `${person.name}: ${scheme.name}` : scheme.name })
      })
    }
  })

  return events.sort((x, y) => x.t - y.t)
}
