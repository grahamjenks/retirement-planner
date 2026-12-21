/**
 * UK income tax, applied to pension income only.
 *
 * Salaries are entered as take-home, so their tax is already accounted for.
 * What still needs taxing in this model is pension income: the state pension,
 * defined-benefit pensions, and the taxable share of DC drawdown. ISA and cash
 * savings withdrawals are returns of capital and are not taxed.
 *
 * A pot held outside a tax wrapper — a general investment account — is taxed
 * too, but under capital gains rather than income: selling realises the gain
 * on what is sold, and that gain is charged above an annual exempt amount at
 * rates that depend on how much basic-rate band the owner's income has left.
 */
export interface TaxSettings {
  enabled: boolean
  /** Tax-free personal allowance. */
  personalAllowance: number
  /** Taxable income taxed at the basic rate (£37,700 in 2024/25). */
  basicBandWidth: number
  basicRatePct: number
  /**
   * Taxable income taxed at the higher rate. The additional rate starts at
   * £125,140 of taxable income, so this band is £125,140 − £37,700 wide.
   */
  higherBandWidth: number
  higherRatePct: number
  additionalRatePct: number
  /** Income above which the personal allowance tapers away. */
  taperThreshold: number
  /** Share of each DC pension withdrawal taken tax-free (25% in the UK). */
  pensionTaxFreePct: number
  /**
   * Lifetime cap on tax-free pension cash — the UK Lump Sum Allowance,
   * £268,275. Once used up, every further withdrawal is fully taxable.
   */
  taxFreeLumpSumAllowance: number
  /** Gains each person can realise per year before CGT is due (£3,000). */
  cgtAnnualExempt: number
  /** CGT rate on gains falling in the basic-rate band (18% from Oct 2024). */
  cgtBasicRatePct: number
  /** CGT rate on gains above it (24%). */
  cgtHigherRatePct: number
  /**
   * Pension saving each person can make in a year before a charge claws the
   * tax relief back — the UK annual allowance, £60,000 since April 2023.
   */
  annualAllowance: number
  /**
   * The taper only applies to someone whose threshold income (roughly, taxable
   * income after their own relief-at-source contributions) is over this.
   */
  aaTaperThresholdIncome: number
  /**
   * Above this adjusted income (income plus employer pension contributions),
   * the allowance falls by £1 for every £2.
   */
  aaTaperAdjustedIncome: number
  /** The floor the taper stops at. */
  aaMinimumAllowance: number
}

export const defaultTaxSettings: TaxSettings = {
  enabled: true,
  personalAllowance: 12570,
  basicBandWidth: 37700,
  basicRatePct: 20,
  higherBandWidth: 87440,
  higherRatePct: 40,
  additionalRatePct: 45,
  taperThreshold: 100000,
  pensionTaxFreePct: 25,
  taxFreeLumpSumAllowance: 268275,
  cgtAnnualExempt: 3000,
  cgtBasicRatePct: 18,
  cgtHigherRatePct: 24,
  annualAllowance: 60000,
  aaTaperThresholdIncome: 200000,
  aaTaperAdjustedIncome: 260000,
  aaMinimumAllowance: 10000,
}

/** Personal allowance after the £1-for-every-£2 taper above the threshold. */
export function allowanceFor(income: number, t: TaxSettings): number {
  const over = Math.max(0, income - t.taperThreshold)
  return Math.max(0, t.personalAllowance - over / 2)
}

/** Income tax due on a total income, in today's money. */
export function incomeTax(income: number, t: TaxSettings): number {
  if (!t.enabled || income <= 0) return 0
  return taxOnBands(Math.max(0, income - allowanceFor(income, t)), t)
}

/** Tax on income that is already past the personal allowance. */
export function taxOnBands(taxable: number, t: TaxSettings): number {
  let tax = 0
  const basic = Math.min(taxable, t.basicBandWidth)
  tax += basic * (t.basicRatePct / 100)
  const higher = Math.min(Math.max(0, taxable - t.basicBandWidth), t.higherBandWidth)
  tax += higher * (t.higherRatePct / 100)
  const additional = Math.max(0, taxable - t.basicBandWidth - t.higherBandWidth)
  tax += additional * (t.additionalRatePct / 100)
  return tax
}

/**
 * Extra tax caused by adding `addition` on top of income already being taxed —
 * the marginal cost, so each source is charged at the right band.
 */
export function marginalTax(base: number, addition: number, t: TaxSettings): number {
  if (!t.enabled || addition <= 0) return 0
  return incomeTax(base + addition, t) - incomeTax(base, t)
}

/** Tax-free slice of a withdrawal, limited by what's left of the allowance. */
export function taxFreePart(gross: number, t: TaxSettings, freeRemaining: number): number {
  if (!t.enabled) return gross
  return Math.min(gross * (t.pensionTaxFreePct / 100), Math.max(0, freeRemaining))
}

/** Spendable amount left from a gross DC pension withdrawal. */
export function netFromPensionGross(
  gross: number,
  base: number,
  t: TaxSettings,
  freeRemaining = Number.POSITIVE_INFINITY,
): number {
  if (gross <= 0) return 0
  if (!t.enabled) return gross
  const taxable = gross - taxFreePart(gross, t, freeRemaining)
  return gross - marginalTax(base, taxable, t)
}

/**
 * Gross DC withdrawal needed to leave `net` in hand. Tax is piecewise linear
 * and monotonic, so a bisection converges quickly and copes with band changes
 * mid-withdrawal without any algebra per band.
 */
export function grossUpPension(
  net: number,
  base: number,
  t: TaxSettings,
  freeRemaining = Number.POSITIVE_INFINITY,
): number {
  if (net <= 0) return 0
  if (!t.enabled) return net
  let low = net
  let high = net * 2 + 1000
  // Expand until the bracket definitely covers the answer.
  while (netFromPensionGross(high, base, t, freeRemaining) < net && high < 1e9) high *= 2
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (netFromPensionGross(mid, base, t, freeRemaining) < net) low = mid
    else high = mid
  }
  return high
}

/** Taxable income after the personal allowance — what fills the tax bands. */
function taxableIncome(income: number, t: TaxSettings): number {
  return Math.max(0, income - allowanceFor(income, t))
}

/**
 * Capital gains tax on a year's realised gains for one person.
 *
 * Gains sit on top of income: whatever basic-rate band the person's income
 * leaves unused is charged at the lower rate, and the rest at the higher one.
 * So the same gain costs more to someone already earning well.
 */
export function capitalGainsTax(gain: number, income: number, t: TaxSettings): number {
  if (!t.enabled || gain <= 0) return 0
  const taxable = Math.max(0, gain - Math.max(0, t.cgtAnnualExempt))
  if (taxable <= 0) return 0
  const headroom = Math.max(0, t.basicBandWidth - taxableIncome(income, t))
  const atBasic = Math.min(taxable, headroom)
  const atHigher = taxable - atBasic
  return atBasic * (t.cgtBasicRatePct / 100) + atHigher * (t.cgtHigherRatePct / 100)
}

/**
 * The gain realised by selling `gross` out of a pot, under the pooling rule:
 * every unit sold carries the same average cost, so the gain is the whole
 * pot's unrealised gain scaled by the share being sold.
 *
 * A pot worth less than it cost realises nothing rather than a loss — losses
 * can be carried against other gains in reality, which this does not model.
 */
export function gainOnDisposal(gross: number, balance: number, basis: number): number {
  if (gross <= 0 || balance <= 0) return 0
  const unrealised = balance - Math.max(0, basis)
  if (unrealised <= 0) return 0
  return (Math.min(gross, balance) / balance) * unrealised
}

/** Spendable amount left from selling `gross` out of a taxable pot. */
export function netFromTaxableGross(
  gross: number,
  balance: number,
  basis: number,
  gainsSoFar: number,
  income: number,
  t: TaxSettings,
): number {
  if (gross <= 0) return 0
  if (!t.enabled) return gross
  const gain = gainOnDisposal(gross, balance, basis)
  const extra =
    capitalGainsTax(gainsSoFar + gain, income, t) - capitalGainsTax(gainsSoFar, income, t)
  return gross - extra
}

/**
 * Gross disposal needed to leave `net` in hand from a taxable pot. Bisected
 * for the same reason as the pension gross-up: the charge is piecewise linear
 * and monotonic, so no algebra per band is needed and the annual exempt
 * amount running out part-way through is handled for free.
 */
export function grossUpTaxable(
  net: number,
  balance: number,
  basis: number,
  gainsSoFar: number,
  income: number,
  t: TaxSettings,
): number {
  if (net <= 0) return 0
  if (!t.enabled) return net
  let low = net
  let high = net * 2 + 1000
  while (
    netFromTaxableGross(high, balance, basis, gainsSoFar, income, t) < net &&
    high < 1e9
  ) {
    high *= 2
  }
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2
    if (netFromTaxableGross(mid, balance, basis, gainsSoFar, income, t) < net) low = mid
    else high = mid
  }
  return high
}

/**
 * Employee National Insurance, 2024/25 thresholds and rates. Deliberately not
 * user-configurable: these exist only to estimate take-home pay from gross,
 * and anyone needing an exact figure can type their own payslip number.
 */
const NI_PRIMARY_THRESHOLD = 12570
const NI_UPPER_LIMIT = 50270
const NI_MAIN_RATE = 8
const NI_UPPER_RATE = 2

/** Employee National Insurance due on a salary, in today's money. */
export function nationalInsurance(gross: number): number {
  if (gross <= NI_PRIMARY_THRESHOLD) return 0
  const main = Math.min(gross, NI_UPPER_LIMIT) - NI_PRIMARY_THRESHOLD
  const upper = Math.max(0, gross - NI_UPPER_LIMIT)
  return main * (NI_MAIN_RATE / 100) + upper * (NI_UPPER_RATE / 100)
}

/**
 * How a workplace pension takes its contributions, which decides where the
 * tax relief turns up.
 *
 * - `netPay`: taken from pay before income tax, so relief is immediate at the
 *   member's top rate. NI is still charged on the full salary. Most public
 *   sector schemes (alpha, NHS, teachers') and many workplace pots run this way.
 * - `salarySacrifice`: pay is cut and the employer pays in instead, so neither
 *   income tax nor NI is charged on it.
 * - `reliefAtSource`: taken from pay *after* tax. The member pays 80% and the
 *   provider claims the basic-rate 20% back from HMRC; a higher-rate taxpayer
 *   claims the rest through self assessment, by widening their basic-rate band.
 */
export type ReliefMethod = 'netPay' | 'salarySacrifice' | 'reliefAtSource'

export interface TakeHomeEstimate {
  gross: number
  /** What the contribution costs out of pay: the whole of it, or 80% at source. */
  pensionContribution: number
  /** What lands in the pension, relief included. */
  pensionContributionGross: number
  incomeTax: number
  nationalInsurance: number
  takeHome: number
}

/**
 * Estimated pay reaching the bank, the way a payslip shows it.
 *
 * `pensionContributionPct` is always the gross share of salary going into the
 * pension, so the pot fills the same whichever way it is paid; what changes is
 * what it costs and which deductions it escapes. Relief at source beyond the
 * basic rate is claimed back after the tax year, so it is not on the payslip
 * and not in this figure — see `rasHigherRateRelief`.
 *
 * With tax modelling switched off, the whole contribution is deducted and
 * nothing else, so the one switch keeps one meaning: model UK deductions, or
 * don't.
 */
export function estimateTakeHome(
  gross: number,
  pensionContributionPct: number,
  t: TaxSettings,
  method: ReliefMethod = 'salarySacrifice',
): TakeHomeEstimate {
  const g = Math.max(0, gross)
  const contributionGross = g * (Math.max(0, pensionContributionPct) / 100)
  if (!t.enabled) {
    return {
      gross: g,
      pensionContribution: contributionGross,
      pensionContributionGross: contributionGross,
      incomeTax: 0,
      nationalInsurance: 0,
      takeHome: Math.max(0, g - contributionGross),
    }
  }
  const beforeTax = method === 'reliefAtSource' ? 0 : contributionGross
  const beforeNi = method === 'salarySacrifice' ? contributionGross : 0
  const paidFromNet =
    method === 'reliefAtSource' ? contributionGross * (1 - t.basicRatePct / 100) : 0
  const tax = incomeTax(g - beforeTax, t)
  const ni = nationalInsurance(g - beforeNi)
  return {
    gross: g,
    pensionContribution: beforeTax + paidFromNet,
    pensionContributionGross: contributionGross,
    incomeTax: tax,
    nationalInsurance: ni,
    takeHome: Math.max(0, g - beforeTax - paidFromNet - tax - ni),
  }
}
