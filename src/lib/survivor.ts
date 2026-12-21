import type { Assumptions, Person } from './types'

/**
 * Who has died, and who survives them, in a given year of the projection.
 *
 * A person is alive up to and including the year they reach their life
 * expectancy, and gone from the year after. That matches the projection's
 * horizon, which runs to the last year the longest-lived person is alive.
 *
 * Death is only ever modelled for someone who leaves a survivor. A one-person
 * plan, or a year in which everyone would otherwise be gone (only possible
 * when a retirement age is set past a life expectancy, which stretches the
 * horizon), keeps the longest-lived person alive. The plan never has to
 * describe a household with nobody in it.
 */
export interface Survivorship {
  /** Ids of everyone who has died by this year. */
  dead: Set<string>
  /** The partner who inherits from a given person who has died. */
  survivorOf: (deceasedId: string) => Person | undefined
}

/** True while `person` is alive in year `t`, before the survivor rule above. */
export function aliveAt(person: Person, t: number): boolean {
  return person.currentAge + t <= person.lifeExpectancy
}

/** The person whose life runs furthest into the projection; ties go to the first. */
function longestLived(people: Person[]): Person | undefined {
  let best: Person | undefined
  for (const p of people) {
    if (!best || p.lifeExpectancy - p.currentAge > best.lifeExpectancy - best.currentAge) best = p
  }
  return best
}

export function survivorshipAt(a: Assumptions, t: number): Survivorship {
  const dead = new Set(a.people.filter((p) => !aliveAt(p, t)).map((p) => p.id))
  if (dead.size === a.people.length) {
    const last = longestLived(a.people)
    if (last) dead.delete(last.id)
  }
  const living = a.people.filter((p) => !dead.has(p.id))
  return {
    dead,
    // With two people this is simply the other one. A larger household has no
    // obvious heir, so the first person still alive takes it.
    survivorOf: (deceasedId) =>
      dead.has(deceasedId) ? living.find((p) => p.id !== deceasedId) : undefined,
  }
}

/** The share of normal spending the household needs in a year, as a factor. */
export function survivorSpendingFactor(a: Assumptions, s: Survivorship): number {
  if (s.dead.size === 0) return 1
  return Math.max(0, a.survivorSpendingPct) / 100
}

/**
 * How a pension inherited from someone who has died is taxed when drawn.
 *
 * UK rules: a pension inherited from someone who died before 75 can be drawn
 * free of income tax. From someone who died at 75 or over, every pound drawn
 * is taxed as the beneficiary's income, with no tax-free share. A spouse or
 * civil partner is exempt from inheritance tax, so the April 2027 change that
 * brings pensions into the estate does not touch a pot passing between them.
 *
 * The age that counts is the age at death. This model has a person die in the
 * year after their life expectancy, so someone with a life expectancy of 74
 * died at 74, and one of 75 died at 75. It assumes the survivor takes the pot
 * as drawdown or claims a lump sum within two years of the death, as almost
 * everyone does. Source:
 * https://www.gov.uk/tax-on-pension-death-benefits/defined-contribution-personal-or-stakeholder-pensions
 */
export type InheritedPensionTax = 'tax-free' | 'taxable'

export const INHERITED_PENSION_TAX_FREE_BEFORE = 75

export function inheritedPensionTax(deceased: Person): InheritedPensionTax {
  return deceased.lifeExpectancy < INHERITED_PENSION_TAX_FREE_BEFORE ? 'tax-free' : 'taxable'
}

/**
 * Default share of a couple's spending one survivor needs: see
 * `survivorSpendingPct`. The PLSA's 2025 Retirement Living Standards put one
 * person at £31,700 against a couple's £43,900 (moderate, 72%) and £43,900
 * against £60,600 (comfortable, 72%), rounded down to 70.
 * https://retirementlivingstandards.org.uk/news/2025-rls-update
 */
export const DEFAULT_SURVIVOR_SPENDING_PCT = 70

/**
 * Adult survivor's pension as a share of the member's: 37.5% in Nuvos and
 * alpha, and the usual figure across the public-sector career-average schemes.
 * https://www.civilservicepensionscheme.org.uk/knowledge-centre/pension-schemes/nuvos-scheme-guide/benefits-for-your-dependants
 */
export const DEFAULT_DB_SURVIVOR_PCT = 37.5
