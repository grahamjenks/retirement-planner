import { formatCurrency } from '../lib/format'
import { useState, type ReactNode } from 'react'
import { realRate, takeHomeEstimateFor } from '../lib/projection'
import { dbSchemePresets, makeNuvosPartner } from '../lib/storage'
import type { DbScheme, Person } from '../lib/types'
import type { ReliefMethod, TaxSettings } from '../lib/tax'
import { alphaMemberContributionPct } from '../lib/pensionTax'
import { NumberField } from './NumberField'
import { SliderField } from './SliderField'
import { ContributionSchedule } from './ContributionSchedule'
import { scheduleYears } from '../lib/contributionSchedule'

interface PeopleEditorProps {
  people: Person[]
  inflationRate: number
  tax: TaxSettings
  onChange: (people: Person[]) => void
}

export function PeopleEditor({ people, inflationRate, tax, onChange }: PeopleEditorProps) {
  function update(id: string, patch: Partial<Person>) {
    onChange(people.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  function addPartner() {
    onChange([...people, makeNuvosPartner()])
  }

  function remove(id: string) {
    if (people.length <= 1) return
    onChange(people.filter((p) => p.id !== id))
  }

  return (
    <div className="space-y-4">
      {people.map((person, i) => (
        <PersonCard
          key={person.id}
          person={person}
          soleOwner={people.length <= 1}
          inflationRate={inflationRate}
          tax={tax}
          canRemove={people.length > 1 && i > 0}
          hasPartner={people.length > 1}
          defaultOpen={i === 0}
          onChange={(patch) => update(person.id, patch)}
          onRemove={() => remove(person.id)}
        />
      ))}

      {people.length < 2 && (
        <button
          type="button"
          onClick={addPartner}
          className="w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-ink-400 hover:text-ink-600 dark:border-slate-600 dark:text-slate-300 dark:hover:border-ink-500 dark:hover:text-ink-400"
        >
          + Add a partner
        </button>
      )}
    </div>
  )
}

interface PersonCardProps {
  person: Person
  /** True when this is the only person, so a name adds nothing to a label. */
  soleOwner: boolean
  inflationRate: number
  tax: TaxSettings
  canRemove: boolean
  /** Survivor benefits only mean something when someone is left to get them. */
  hasPartner: boolean
  defaultOpen: boolean
  onChange: (patch: Partial<Person>) => void
  onRemove: () => void
}

function PersonCard({
  person,
  soleOwner,
  inflationRate,
  tax,
  canRemove,
  hasPartner,
  defaultOpen,
  onChange,
  onRemove,
}: PersonCardProps) {
  const isDb = person.pensionType === 'db'
  const estimate = takeHomeEstimateFor(person, tax)
  const [open, setOpen] = useState(defaultOpen)
  const [pensionOpen, setPensionOpen] = useState(false)
  const [scheduleOpen, setScheduleOpen] = useState(false)

  // Contributions can only happen while this person is working, so the grid
  // runs from today to the year they retire.
  const headlinePct = person.employeePensionPct + person.employerPensionPct
  const pensionYears = scheduleYears(
    headlinePct,
    person.pensionSchedule,
    person.currentAge,
    person.retirementAge,
    person.retirementAge,
  )
  const livePensionSteps = person.pensionSchedule.filter(
    (step) => step.fromAge < person.retirementAge,
  )

  // A closed section still has to say what is inside it, or collapsing just
  // hides the numbers you came to check.
  const personSummary = `${person.currentAge} now · retires ${person.retirementAge} · ${formatCurrency(person.currentAnnualIncome)}`
  const pensionSummary = isDb
    ? person.dbSchemes.length === 0
      ? 'No schemes added'
      : `${person.dbSchemes.map((sc) => sc.name).join(' + ')} · ${formatCurrency(
          person.dbSchemes.reduce((sum, sc) => sum + sc.accruedAnnualPension, 0),
        )}/yr so far`
    : `${formatCurrency(person.currentPensionPot)} pot · ${
        person.employeePensionPct + person.employerPensionPct
      }% of salary`

  function updateScheme(id: string, patch: Partial<DbScheme>) {
    onChange({
      dbSchemes: person.dbSchemes.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    })
  }

  return (
    <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-600">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${person.name}`}
          className={`shrink-0 rounded px-1 text-slate-400 transition-transform hover:text-slate-700 dark:hover:text-slate-200 ${
            open ? 'rotate-180' : ''
          }`}
        >
          ▾
        </button>
        <input
          type="text"
          value={person.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className="min-w-0 flex-1 border-b border-transparent bg-transparent text-sm font-semibold text-slate-800 hover:border-slate-300 focus:border-ink-500 focus:outline-none dark:text-slate-100"
          aria-label="Name"
        />
        {canRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
            aria-label={`Remove ${person.name}`}
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </button>
        )}
      </div>

      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-1 block w-full truncate text-left text-[11px] text-slate-400 hover:text-ink-600 dark:hover:text-ink-400"
        >
          {personSummary} · {pensionSummary}
        </button>
      )}

      {open && (
      <>
      <div className="mt-3 grid grid-cols-2 @xl:grid-cols-3 @4xl:grid-cols-4 gap-3">
        <NumberField
          label="Current age"
          value={person.currentAge}
          onChange={(v) => onChange({ currentAge: v })}
          min={16}
          max={100}
        />
        <NumberField
          label="Retirement age"
          value={person.retirementAge}
          onChange={(v) => onChange({ retirementAge: v })}
          min={person.currentAge}
          max={85}
        />
        <NumberField
          label="Gross salary"
          value={person.currentAnnualIncome}
          onChange={(v) => onChange({ currentAnnualIncome: v })}
          prefix="£"
          step={500}
          hint="Drives pension accrual."
        />
        <NumberField
          label="Life expectancy"
          value={person.lifeExpectancy}
          onChange={(v) => onChange({ lifeExpectancy: v })}
          min={person.retirementAge}
          max={110}
        />
      </div>

      <div className="mt-3">
        <NumberField
          label="Take-home pay"
          value={person.takeHomePay}
          onChange={(v) => onChange({ takeHomePay: v })}
          prefix="£"
          step={500}
          hint={
            person.takeHomePay > 0
              ? 'Your own figure — annual pay after tax, NI and pension contributions.'
              : 'Leave at 0 to use the estimate below, or enter the figure from your payslip.'
          }
        />
        {person.takeHomePay === 0 && (
          <div className="mt-1 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
            Estimated <strong>{formatCurrency(estimate.takeHome)}</strong> a year ·{' '}
            {formatCurrency(estimate.gross)} gross
            {estimate.pensionContribution > 0 && (
              <> − {formatCurrency(estimate.pensionContribution)} pension</>
            )}
            {tax.enabled ? (
              <>
                {' '}
                − {formatCurrency(estimate.incomeTax)} tax −{' '}
                {formatCurrency(estimate.nationalInsurance)} NI
              </>
            ) : (
              <> · income tax is switched off, so none is deducted</>
            )}
            .
            {person.pensionReliefMethod === 'reliefAtSource' && estimate.pensionContribution > 0 && (
              <>
                {' '}
                The pension costs {formatCurrency(estimate.pensionContribution)} and{' '}
                {formatCurrency(estimate.pensionContributionGross)} lands; any higher-rate relief
                comes back through self assessment and is added separately.
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-3">
        <SliderField
          label="Salary growth"
          value={person.salaryGrowthRate}
          onChange={(v) => onChange({ salaryGrowthRate: v })}
          min={0}
          max={10}
          step={0.1}
          hint={`Nominal. Above ${inflationRate}% inflation means real-terms pay rises.`}
        />
      </div>

      <Disclosure
        title="Pension"
        summary={pensionSummary}
        open={pensionOpen}
        onToggle={() => setPensionOpen((v) => !v)}
      >
      <div>
        <span className="text-sm font-medium text-slate-700 dark:text-slate-300">Pension type</span>
        <div className="mt-1.5 flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
          {(
            [
              ['dc', 'Pot (workplace / SIPP)'],
              ['db', 'Salary-based (DB)'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => onChange({ pensionType: value })}
              className={`flex-1 px-2 py-1.5 text-xs font-medium ${
                person.pensionType === value
                  ? 'bg-ink-600 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isDb ? (
        <div className="mt-3 space-y-3">
          <p className="rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
            Defined-benefit schemes pay a guaranteed income for life — there is no pot, so nothing
            can be drawn early or run out. Add one entry per scheme: a civil servant who moved to
            alpha in 2015 holds preserved Nuvos <em>and</em> alpha, payable at different ages.
          </p>

          {person.dbSchemes.map((scheme) => (
            <SchemeCard
              key={scheme.id}
              scheme={scheme}
              person={person}
              hasPartner={hasPartner}
              onChange={(patch) => updateScheme(scheme.id, patch)}
              onRemove={() =>
                onChange({ dbSchemes: person.dbSchemes.filter((s) => s.id !== scheme.id) })
              }
            />
          ))}

          <AddSchemeButton
            onAdd={(scheme) => onChange({ dbSchemes: [...person.dbSchemes, scheme] })}
          />

          <NumberField
            label="Member contribution"
            value={person.dbMemberContributionPct}
            onChange={(v) => onChange({ dbMemberContributionPct: v })}
            suffix="%"
            step={0.05}
            max={100}
            hint={`Comes out of pay while a scheme is building up. alpha charges ${alphaMemberContributionPct(
              person.currentAnnualIncome,
            )}% on ${formatCurrency(person.currentAnnualIncome)} in 2026/27.`}
          />
          <ReliefMethodPicker
            value={person.pensionReliefMethod}
            onChange={(v) => onChange({ pensionReliefMethod: v })}
          />
          <UnusedAllowanceField person={person} onChange={onChange} />
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <NumberField
            label="Current pension pot"
            value={person.currentPensionPot}
            onChange={(v) => onChange({ currentPensionPot: v })}
            prefix="£"
            step={1000}
          />
          <div className="grid grid-cols-2 @xl:grid-cols-3 @4xl:grid-cols-4 gap-3">
            <NumberField
              label="Own contribution"
              value={person.employeePensionPct}
              onChange={(v) => onChange({ employeePensionPct: v })}
              suffix="%"
              step={0.5}
              max={100}
            />
            <NumberField
              label="Employer"
              value={person.employerPensionPct}
              onChange={(v) => onChange({ employerPensionPct: v })}
              suffix="%"
              step={0.5}
              max={100}
            />
          </div>
          <p className="rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
            {headlinePct}% of {formatCurrency(person.currentAnnualIncome)} ={' '}
            <strong>
              {formatCurrency(person.currentAnnualIncome * (headlinePct / 100))}
            </strong>{' '}
            a year, rising with salary.
            {livePensionSteps.length > 0 && (
              <> Changes at {livePensionSteps.map((s) => s.fromAge).sort((x, y) => x - y).join(', ')}.</>
            )}
          </p>

          {/*
            The same control a savings pot has, in the same place relative to
            the amount it changes: a pension is the one contribution most
            people pause — a career break, a drop to part-time — and until now
            it was the one contribution that could not be.
          */}
          <button
            type="button"
            onClick={() => setScheduleOpen((v) => !v)}
            aria-expanded={scheduleOpen}
            className={`flex w-full items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
              scheduleOpen || livePensionSteps.length > 0
                ? 'border-ink-300 bg-ink-50 text-ink-700 hover:bg-ink-100 dark:border-ink-700 dark:bg-ink-950 dark:text-ink-300'
                : 'border-slate-300 text-slate-600 hover:border-ink-400 hover:text-ink-600 dark:border-slate-600 dark:text-slate-300 dark:hover:border-ink-500 dark:hover:text-ink-400'
            }`}
          >
            {scheduleOpen ? 'Done' : 'Vary by year'}
            <svg
              className={`h-3 w-3 transition-transform ${scheduleOpen ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          {scheduleOpen && (
            <div className="rounded-lg border border-ink-200 bg-ink-50/40 p-2.5 dark:border-ink-800 dark:bg-ink-950/30">
              <ContributionSchedule
                years={pensionYears}
                baseAmount={headlinePct}
                formatAmount={(pct) => `${Math.round(pct * 10) / 10}% of salary`}
                amountLabel="Pay in"
                // Empty, not undefined: a default parameter would put the
                // pound sign back and the field would read "£ 0 %".
                amountPrefix=""
                amountSuffix="%"
                amountStep={0.5}
                // formatAmount already says "of salary"; saying it twice gave
                // "10% of salary of salary".
                perYearNoun=""
                ownerName={person.name}
                soleOwner={soleOwner}
                currentAge={person.currentAge}
                endAge={person.retirementAge}
                retirementAge={person.retirementAge}
                steps={person.pensionSchedule}
                onChange={(steps) => onChange({ pensionSchedule: steps })}
              />
              <p className="mt-2 text-xs text-slate-400">
                Employee and employer together. The split between them keeps the ratio above, so
                a year at half the rate halves both.
              </p>
            </div>
          )}
          <ReliefMethodPicker
            value={person.pensionReliefMethod}
            onChange={(v) => onChange({ pensionReliefMethod: v })}
          />
          <SliderField
            label="Expected growth"
            value={person.pensionGrowthRate}
            onChange={(v) => onChange({ pensionGrowthRate: v })}
            min={0}
            max={12}
            step={0.1}
            hint={`${(realRate(person.pensionGrowthRate, inflationRate) * 100).toFixed(2)}% a year after ${inflationRate}% inflation — the rate actually used.`}
          />
          <NumberField
            label="Pension access age"
            value={person.pensionAccessAge}
            onChange={(v) => onChange({ pensionAccessAge: v })}
            min={40}
            max={80}
            hint="Currently 55 in the UK, rising to 57 in 2028."
          />
          <UnusedAllowanceField person={person} onChange={onChange} />
        </div>
      )}

      </Disclosure>

      <div className="mt-4 grid grid-cols-2 @xl:grid-cols-3 @4xl:grid-cols-4 gap-3 border-t border-slate-200 pt-3 dark:border-slate-600">
        <NumberField
          label="State pension age"
          value={person.statePensionAge}
          onChange={(v) => onChange({ statePensionAge: v })}
          min={person.currentAge}
          max={80}
        />
        <NumberField
          label="State pension"
          value={person.statePensionAnnual}
          onChange={(v) => onChange({ statePensionAnnual: v })}
          prefix="£"
          step={100}
        />
        {hasPartner && (
          <div className="col-span-2">
            <NumberField
              label="State pension a partner would inherit"
              value={person.statePensionInherited}
              onChange={(v) => onChange({ statePensionInherited: v })}
              prefix="£"
              step={100}
              hint="Per year, on top of their own. The new State Pension mostly stops at death, so leave this at 0 unless the Pension Service has confirmed an inherited amount."
            />
          </div>
        )}
      </div>
      </>
      )}
    </div>
  )
}

const RELIEF_METHODS: { value: ReliefMethod; label: string; hint: string }[] = [
  {
    value: 'netPay',
    label: 'Net pay',
    hint: 'Taken before income tax, so relief is immediate. NI is still due on it. Usual for public sector schemes.',
  },
  {
    value: 'salarySacrifice',
    label: 'Salary sacrifice',
    hint: 'Pay is cut and the employer pays it in, so no income tax or NI is due on it.',
  },
  {
    value: 'reliefAtSource',
    label: 'Relief at source',
    hint: 'Paid from taxed pay: you pay 80% and the provider adds 20%. Higher-rate relief is claimed back through self assessment.',
  },
]

function ReliefMethodPicker({
  value,
  onChange,
}: {
  value: ReliefMethod
  onChange: (v: ReliefMethod) => void
}) {
  const current = RELIEF_METHODS.find((m) => m.value === value) ?? RELIEF_METHODS[0]
  return (
    <div>
      <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
        How your contribution is taken
      </span>
      <div className="mt-1.5 flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
        {RELIEF_METHODS.map((m) => (
          <button
            key={m.value}
            type="button"
            onClick={() => onChange(m.value)}
            aria-pressed={value === m.value}
            className={`flex-1 px-2 py-1.5 text-xs font-medium ${
              value === m.value
                ? 'bg-ink-600 text-white'
                : 'bg-white text-slate-600 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{current.hint}</p>
    </div>
  )
}

function UnusedAllowanceField({
  person,
  onChange,
}: {
  person: Person
  onChange: (patch: Partial<Person>) => void
}) {
  return (
    <NumberField
      label="Unused annual allowance"
      value={person.unusedAnnualAllowance}
      onChange={(v) => onChange({ unusedAnnualAllowance: Math.max(0, v) })}
      prefix="£"
      step={1000}
      hint="Left over from the last three tax years, if you know it. Only matters for a year that pays in more than the allowance."
    />
  )
}

interface SchemeCardProps {
  scheme: DbScheme
  person: Person
  hasPartner: boolean
  onChange: (patch: Partial<DbScheme>) => void
  onRemove: () => void
}

function SchemeCard({ scheme, person, hasPartner, onChange, onRemove }: SchemeCardProps) {
  const payAge = scheme.followsStatePensionAge ? person.statePensionAge : scheme.normalPensionAge
  const accrualThisYear = scheme.accruing
    ? person.currentAnnualIncome * (scheme.accrualRatePct / 100)
    : 0

  return (
    <div className="rounded-lg border border-violet-200 bg-violet-50/40 p-2.5 dark:border-violet-900 dark:bg-violet-950/20">
      <div className="mb-2 flex items-center gap-2">
        <input
          type="text"
          value={scheme.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className="min-w-0 flex-1 border-b border-transparent bg-transparent text-sm font-semibold text-slate-800 hover:border-slate-300 focus:border-ink-500 focus:outline-none dark:text-slate-100"
          aria-label="Scheme name"
        />
        <button
          type="button"
          onClick={onRemove}
          className="shrink-0 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950"
          aria-label={`Remove ${scheme.name}`}
        >
          <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <NumberField
        label="Pension built up so far (per year)"
        value={scheme.accruedAnnualPension}
        onChange={(v) => onChange({ accruedAnnualPension: v })}
        prefix="£"
        step={250}
        hint={
          scheme.accruedAnnualPension > 0
            ? "From the annual benefit statement, in today's money."
            : 'Still zero, so this scheme shows nothing in the tables or charts. Copy the figure from your annual benefit statement.'
        }
      />

      <div className="mt-2 grid grid-cols-2 @xl:grid-cols-3 @4xl:grid-cols-4 gap-2">
        <NumberField
          label="Accrual rate"
          value={scheme.accrualRatePct}
          onChange={(v) => onChange({ accrualRatePct: v })}
          suffix="%"
          step={0.01}
          max={10}
          disabled={!scheme.accruing}
        />
        <NumberField
          label="Paid from age"
          value={payAge}
          onChange={(v) => onChange({ normalPensionAge: v })}
          min={50}
          max={75}
          disabled={scheme.followsStatePensionAge}
        />
      </div>

      <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        <input
          type="checkbox"
          checked={scheme.accruing}
          onChange={(e) => onChange({ accruing: e.target.checked })}
          className="h-3.5 w-3.5 rounded accent-ink-600"
        />
        Still building up (untick for a preserved scheme like Nuvos)
      </label>

      <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
        <input
          type="checkbox"
          checked={scheme.followsStatePensionAge}
          onChange={(e) => onChange({ followsStatePensionAge: e.target.checked })}
          className="h-3.5 w-3.5 rounded accent-ink-600"
        />
        Pension age follows State Pension Age ({person.statePensionAge}) — alpha
      </label>

      <p className="mt-2 rounded-md bg-white/70 px-2 py-1.5 text-[11px] text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
        {scheme.accruing ? (
          <>
            Adds {scheme.accrualRatePct}% of salary ={' '}
            <strong>{formatCurrency(accrualThisYear)}</strong>/yr for each year worked.
          </>
        ) : (
          <>Preserved — no longer building up.</>
        )}{' '}
        Paid from age <strong>{payAge}</strong>.
      </p>

      <div className="mt-2">
        <NumberField
          label="Tax-free lump sum"
          value={scheme.lumpSum}
          onChange={(v) => onChange({ lumpSum: v })}
          prefix="£"
          step={1000}
          hint="Leave at 0 if none is taken."
        />
      </div>

      {hasPartner && (
        <div className="mt-2">
          <NumberField
            label="Survivor's pension"
            value={scheme.survivorPensionPct}
            onChange={(v) => onChange({ survivorPensionPct: v })}
            suffix="%"
            step={0.5}
            max={100}
            hint={`Share paid to a surviving partner for life: ${formatCurrency(
              (scheme.accruedAnnualPension * scheme.survivorPensionPct) / 100,
            )}/yr on what is built up so far. 37.5% for Nuvos and alpha.`}
          />
        </div>
      )}
    </div>
  )
}

function AddSchemeButton({ onAdd }: { onAdd: (scheme: DbScheme) => void }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:border-ink-400 hover:text-ink-600 dark:border-slate-600 dark:text-slate-300 dark:hover:border-ink-500 dark:hover:text-ink-400"
      >
        + Add a pension scheme
      </button>
    )
  }
  return (
    <div className="space-y-1 rounded-lg border border-slate-200 p-2 dark:border-slate-600">
      {dbSchemePresets.map((preset) => (
        <button
          key={preset.label}
          type="button"
          onClick={() => {
            onAdd(preset.build())
            setOpen(false)
          }}
          className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700"
        >
          <span className="block text-sm font-medium text-slate-800 dark:text-slate-100">
            {preset.label}
          </span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">
            {preset.description}
          </span>
        </button>
      ))}
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="mt-1 w-full rounded-md px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700"
      >
        Cancel
      </button>
    </div>
  )
}

interface DisclosureProps {
  title: string
  summary?: string
  open: boolean
  onToggle: () => void
  children: ReactNode
}

/**
 * A labelled expand/collapse. Each person's card carries a lot of fields, and
 * with two people the sidebar became unscrollable — so everything but the
 * headline collapses, with a summary line so a closed section still says what
 * is inside it.
 */
function Disclosure({ title, summary, open, onToggle, children }: DisclosureProps) {
  return (
    <div className="mt-3 rounded-lg border border-slate-200 dark:border-slate-600">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
            {title}
          </span>
          {!open && summary && (
            <span className="block truncate text-[11px] text-slate-400">{summary}</span>
          )}
        </span>
        <span className={`shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}>
          ▾
        </span>
      </button>
      {open && <div className="space-y-3 px-2.5 pb-3">{children}</div>}
    </div>
  )
}
