import { allowanceFor, incomeTax, marginalTax, taxOnBands } from './tax'
import type { TaxSettings } from './tax'

/**
 * Tax relief on the way into a pension, and the annual allowance that limits
 * how much of it a year can carry.
 *
 * Everything here is per person per tax year, in today's money like the rest
 * of the model.
 */

/**
 * Relief is only given on personal contributions up to a person's UK earnings
 * for the year, or £3,600 gross if that is more — which is why someone with
 * no salary can still put £2,880 into a SIPP and see £3,600 land.
 */
export const RELIEF_EARNINGS_FLOOR = 3600

/**
 * The most personal contribution, gross, that can attract relief this year.
 * Employer contributions — salary sacrifice included — are not personal and
 * are not limited by this.
 */
export function reliefLimit(relevantEarnings: number): number {
  return Math.max(RELIEF_EARNINGS_FLOOR, Math.max(0, relevantEarnings))
}

/**
 * Defined benefit savings are measured by the growth in the pension promised,
 * not by money paid in: HMRC values each extra £1 a year of pension at £16.
 *
 * The opening pension is revalued by CPI before the growth is measured, so in
 * a model that runs in today's money the growth is just the year's new
 * accrual.
 */
export const DB_INPUT_FACTOR = 16

/**
 * Extra relief a relief-at-source contributor claims back through self
 * assessment.
 *
 * The provider already added the basic rate. Anyone paying more than that
 * gets the rest by having their basic-rate band (and so the higher-rate
 * limit) widened by the gross contribution, and the contribution also comes
 * off the income that tapers the personal allowance. The difference between
 * the tax with and without those two changes is the refund.
 */
export function rasHigherRateRelief(income: number, grossRas: number, t: TaxSettings): number {
  if (!t.enabled || grossRas <= 0 || income <= 0) return 0
  const widened: TaxSettings = { ...t, basicBandWidth: t.basicBandWidth + grossRas }
  const allowance = allowanceFor(income - grossRas, t)
  const withRelief = taxOnBands(Math.max(0, income - allowance), widened)
  return Math.max(0, incomeTax(income, t) - withRelief)
}

/**
 * The year's annual allowance after the taper for high incomes.
 *
 * Both tests have to be failed for the taper to bite: threshold income over
 * £200,000 *and* adjusted income over £260,000. It then takes £1 off for every
 * £2 of adjusted income over the limit, down to a £10,000 floor.
 */
export function taperedAnnualAllowance(
  thresholdIncome: number,
  adjustedIncome: number,
  t: TaxSettings,
): number {
  const full = Math.max(0, t.annualAllowance)
  if (thresholdIncome <= t.aaTaperThresholdIncome) return full
  const over = adjustedIncome - t.aaTaperAdjustedIncome
  if (over <= 0) return full
  return Math.max(Math.min(full, t.aaMinimumAllowance), full - over / 2)
}

/**
 * Unused allowance from the three previous tax years, oldest first. A year's
 * leftover can be carried forward for three years and then it is gone.
 */
export type CarryForward = [number, number, number]

export interface AllowanceOutcome {
  /** Saving over this year's allowance and everything carried forward. */
  excess: number
  /** Carried forward from earlier years and used up this year. */
  carryForwardUsed: number
  /** What the next year inherits. */
  carryForward: CarryForward
}

/**
 * Tests a year's pension saving against its allowance.
 *
 * This year's allowance is used first, then unused allowance from the oldest
 * of the previous three years onwards, as HMRC requires. Whatever is left
 * over becomes the newest entry in the carry-forward list, and the oldest
 * drops off.
 */
export function applyAnnualAllowance(
  input: number,
  allowance: number,
  carried: CarryForward,
): AllowanceOutcome {
  const saving = Math.max(0, input)
  const thisYear = Math.max(0, allowance)
  if (saving <= thisYear) {
    return {
      excess: 0,
      carryForwardUsed: 0,
      carryForward: [carried[1], carried[2], thisYear - saving],
    }
  }
  let over = saving - thisYear
  const left = carried.map((c) => Math.max(0, c)) as CarryForward
  let used = 0
  for (let i = 0; i < left.length && over > 0; i++) {
    const take = Math.min(left[i], over)
    left[i] -= take
    over -= take
    used += take
  }
  return { excess: over, carryForwardUsed: used, carryForward: [left[1], left[2], 0] }
}

/**
 * The annual allowance charge: the excess is added to the person's income and
 * taxed at whatever rates it lands in, which claws back the relief it got.
 */
export function annualAllowanceCharge(
  excess: number,
  taxableIncome: number,
  t: TaxSettings,
): number {
  if (!t.enabled || excess <= 0) return 0
  return marginalTax(taxableIncome, excess, t)
}

/**
 * Civil Service alpha member contribution rates for 2026/27. The rate is set
 * by which band the whole salary falls in — it is not charged band by band.
 */
const ALPHA_TIERS: { below: number; pct: number }[] = [
  { below: 36200, pct: 4.6 }, // £0 to £36,199
  { below: 56001, pct: 5.45 }, // £36,200 to £56,000
  { below: 150001, pct: 7.35 }, // £56,001 to £150,000
  { below: Number.POSITIVE_INFINITY, pct: 8.05 },
]

/** What an alpha member on this salary pays in, as a share of it. */
export function alphaMemberContributionPct(salary: number): number {
  const s = Math.max(0, salary)
  return (ALPHA_TIERS.find((tier) => s < tier.below) ?? ALPHA_TIERS[ALPHA_TIERS.length - 1]).pct
}
