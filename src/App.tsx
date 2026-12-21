import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react'
import { ActionMenu, HeaderButton } from './components/ActionMenu'
import { AssumptionBar } from './components/AssumptionBar'
import { BalancesTable } from './components/BalancesTable'
import { ContributionsChart } from './components/ContributionsChart'
import { DrawdownOrder } from './components/DrawdownOrder'
import { HeroStat } from './components/HeroStat'
import { IncomeChart } from './components/IncomeChart'
import { IncomeTable } from './components/IncomeTable'
import { InputSection } from './components/InputSection'
import { NumberField } from './components/NumberField'
import { OneOffEvents } from './components/OneOffEvents'
import { Panel } from './components/Panel'
import { PeopleEditor } from './components/PeopleEditor'
import { PotsEditor } from './components/PotsEditor'
import { PrintHeader } from './components/PrintHeader'
import { PropertyEditor } from './components/PropertyEditor'
import { ResultTabs } from './components/ResultTabs'
import { RetirementAgeBar } from './components/RetirementAgeBar'
import { ScenarioBar } from './components/ScenarioBar'
import { SegmentedToggle } from './components/SegmentedToggle'
import { moneyDelta, runsDryDelta, yearsDelta } from './components/statDelta'
import { SliderField } from './components/SliderField'
import { SpendingSchedule } from './components/SpendingSchedule'
import { SpendingSummary } from './components/SpendingSummary'
import { MonteCarloChart } from './components/MonteCarloChart'
import { SensitivityChart } from './components/SensitivityChart'
import { SummaryCard } from './components/SummaryCard'
import { TaxHeadroomChart } from './components/TaxHeadroomChart'
import { TradeoffChart } from './components/TradeoffChart'
import { WealthChart, type WealthChartMode } from './components/WealthChart'
import { formatCurrency, formatMonthly, personAge } from './lib/format'
import {
  drawdownStartRow,
  findEarliestRetirementAge,
  maxRetirementIncome,
  mortgageYearsRemaining,
  propertyEquity,
  totalMortgageBalance,
  firstShortfallRow,
  potsExhaustedRow,
  realRate,
  retirementBaselineAnnual,
  shortfallSummary,
  simulate,
  unlockEvents,
  workingCostsAnnual,
  worstShortfallRow,
} from './lib/projection'
import {
  MAX_SCENARIOS,
  clearStore,
  defaultScenarioStore,
  exportStore,
  importStore,
  type ScenarioStore,
} from './lib/scenarios'
import type { Assumptions } from './lib/types'
import { useScenarioStore } from './useScenarioStore'

const verdictPill = {
  good: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  warn: 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
  bad: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900',
}

/** Tab id, label, and how many panels it holds. */
const RESULT_TABS = [
  ['overview', 'Overview', 4],
  ['risk', 'Risk & trade-offs', 4],
  ['years', 'Year by year', 2],
] as const

type TabId = (typeof RESULT_TABS)[number][0]

function StrategyBadge({ strategy }: { strategy: Assumptions['drawdownStrategy'] }) {
  const priority = strategy === 'priority'
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
        priority
          ? 'bg-ink-100 text-ink-700 dark:bg-ink-950 dark:text-ink-300'
          : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
      }`}
      title="Set this under 'Drawdown order' in the sidebar"
    >
      {priority ? 'Drawn in your set order' : 'Drawn from all pots at once'}
    </span>
  )
}

function App() {
  const plans = useScenarioStore()
  const { update, replaceAssumptions: replaceAll } = plans
  const a = plans.active.assumptions
  const [importError, setImportError] = useState<string | null>(null)
  const [undoReset, setUndoReset] = useState<ScenarioStore | null>(null)
  const [chartMode, setChartMode] = useState<WealthChartMode>('stacked')
  const [showInputs, setShowInputs] = useState(true)
  const [stacked] = useState(
    () => typeof window !== 'undefined' && !window.matchMedia('(min-width: 1280px)').matches,
  )
  const [tab, setTab] = useState<TabId>('overview')
  // Set only for the moment it takes to print; see handlePrint.
  const [printAll, setPrintAll] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Every derived figure below is expensive: a full projection, plus a
  // retirement search per person, plus sixteen charts. Deferring them keeps
  // typing and slider drags responsive — the inputs update immediately and the
  // results catch up a beat later.
  const deferred = useDeferredValue(a)
  const stale = deferred !== a

  const rows = useMemo(() => simulate(deferred), [deferred])
  const shortfall = useMemo(() => firstShortfallRow(rows), [rows])
  const drawdownRow = useMemo(() => drawdownStartRow(rows), [rows])
  const exhausted = useMemo(() => potsExhaustedRow(rows), [rows])
  const finalRow = rows.length > 0 ? rows[rows.length - 1] : null
  const worstShortfall = useMemo(() => worstShortfallRow(rows), [rows])
  const shortfallTotals = useMemo(() => shortfallSummary(deferred, rows), [deferred, rows])
  const unlocks = useMemo(() => unlockEvents(deferred), [deferred])
  const maxIncome = useMemo(() => maxRetirementIncome(deferred), [deferred])
  // What the plan actually spends in retirement, to compare the ceiling against.
  const plannedRetirementSpend = retirementBaselineAnnual(deferred)
  const primary = a.people[0]
  // Each person's earliest retirement is searched with everyone else's plan
  // held fixed, so the ages are not necessarily achievable all at once.
  const earliestByPerson = useMemo(
    () =>
      deferred.people.map((person) => ({
        person,
        ...findEarliestRetirementAge(deferred, person.id),
      })),
    [deferred],
  )
  const earliest = earliestByPerson[0]

  const mortgagePaidOffYear = new Date().getFullYear() + mortgageYearsRemaining(a)
  const retirementRow = rows.find((r) => r.householdRetired) ?? null
  const firstDeathRow = rows.find((r) => r.people.some((p) => !p.alive)) ?? null
  const potAtRetirement = retirementRow?.totalPot ?? 0
  const lockedAtRetirement = retirementRow?.lockedBalance ?? 0

  /*
   * The scenario being compared against gets its own projection. It costs
   * another simulate plus a retirement search per person, so it rides the
   * same deferred value as everything else and only runs when one is picked.
   */
  const comparePlan = plans.compare
  const deferredCompare = useDeferredValue(comparePlan?.assumptions ?? null)
  const compareView = useMemo(() => {
    if (!deferredCompare) return null
    const compareRows = simulate(deferredCompare)
    const compareShortfall = firstShortfallRow(compareRows)
    const compareExhausted = potsExhaustedRow(compareRows)
    const earliest = deferredCompare.people.map(
      (person) => [person, findEarliestRetirementAge(deferredCompare, person.id).earliestAge] as const,
    )
    return {
      rows: compareRows,
      shortfallTotal: compareShortfall ? shortfallSummary(deferredCompare, compareRows).total : 0,
      exhaustedAge: compareExhausted ? compareExhausted.people[0].age : null,
      earliestById: new Map(earliest.map(([person, age]) => [person.id, age])),
      earliestByName: new Map(earliest.map(([person, age]) => [person.name, age])),
    }
  }, [deferredCompare])

  /*
   * Duplicating a plan keeps the person ids, so that is the reliable match.
   * An unrelated plan imported from a backup will not share them, so fall
   * back to the name before giving up — `undefined` means "no counterpart",
   * which is different from "counterpart that can never retire".
   */
  function comparePersonAge(person: { id: string; name: string }): number | null | undefined {
    if (!compareView) return undefined
    if (compareView.earliestById.has(person.id)) {
      return compareView.earliestById.get(person.id) ?? null
    }
    if (compareView.earliestByName.has(person.name)) {
      return compareView.earliestByName.get(person.name) ?? null
    }
    return undefined
  }

  /*
   * One line per sidebar section, for when it is shut.
   *
   * Every section but People now starts closed — the sidebar was 4,159px of
   * open form before anyone had decided anything — so each needs to say what
   * it holds, or the panel becomes nine unlabelled drawers.
   */
  const sectionSummary = {
    people: a.people
      .map((person) => `${person.name} ${person.currentAge}, retires ${person.retirementAge}`)
      .join(' · '),
    spending: `${formatMonthly(workingCostsAnnual(a))} a month now · ${formatMonthly(
      retirementBaselineAnnual(a),
    )} retired`,
    spendingChanges:
      a.spendingChanges.length === 0
        ? 'None — spending holds at the retirement figure'
        : [...a.spendingChanges]
            .sort((x, y) => x.fromAge - y.fromAge)
            .map((band) => `${formatCurrency(band.amount)} from ${band.fromAge}`)
            .join(' · '),
    oneOffs:
      a.oneOffEvents.length === 0
        ? 'None'
        : a.oneOffEvents
            .map((event) => `${event.name} ${formatCurrency(event.amount)} at ${event.atAge}`)
            .join(' · '),
    pots:
      a.pots.length === 0
        ? 'None yet'
        : `${formatCurrency(a.pots.reduce((sum, pot) => sum + pot.balance, 0))} across ${a.pots
            .map((pot) => pot.name)
            .join(', ')}`,
    drawdown:
      a.drawdownStrategy === 'proportional'
        ? 'All pots drawn on together'
        : 'Pots drawn one at a time, in a set order',
    tax: a.tax.enabled
      ? `Applied — ${a.tax.basicRatePct}% then ${a.tax.higherRatePct}%`
      : 'Not applied to pension income',
    property:
      a.properties.length === 0
        ? 'None'
        : `${formatCurrency(propertyEquity(a))} of equity${
            totalMortgageBalance(a) > 0
              ? `, ${formatCurrency(totalMortgageBalance(a))} still owed`
              : ''
          }`,
    inflation: `${a.inflationRate}% a year, everything in today's money`,
  }

  // Deleting the last property while looking at it would otherwise leave the
  // chart in a mode its own toggle no longer offers.
  const wealthMode: WealthChartMode =
    chartMode === 'property' && a.properties.length === 0 ? 'stacked' : chartMode

  const shortfallTotal = shortfall ? shortfallTotals.total : 0
  // Property only ever reaches the plan through a sale, so this is the whole
  // of what the houses contribute to funding retirement.
  const releasedTotal = useMemo(
    () => rows.reduce((sum, r) => sum + r.propertyReleased, 0),
    [rows],
  )
  const exhaustedAge = exhausted ? exhausted.people[0].age : null

  /** Switches to the tab holding a panel and scrolls to it. */
  function showEvidence(target: TabId, panelId: string) {
    setTab(target)
    // The panel is not in the document until the tab change has committed.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.getElementById(panelId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      ),
    )
  }

  const guaranteedInRetirement = useMemo(() => {
    // Guaranteed income once every pension is in payment.
    const last = rows[rows.length - 1]
    return last ? last.statePensionTotal + last.dbIncomeTotal : 0
  }, [rows])


  /*
   * The hero holds one stat per person plus two household ones, so its column
   * count has to follow the household rather than being fixed — three across
   * for one person, four for two.
   */
  const heroGrid =
    earliestByPerson.length + 2 >= 4 ? 'sm:grid-cols-2 xl:grid-cols-4' : 'sm:grid-cols-3'

  // One line in words, so the hero figures arrive with a frame around them.
  const verdict = shortfall
    ? ({
        tone: 'bad',
        headline: 'Short of the plan',
        detail: `First shortfall ${shortfall.year} — ${formatCurrency(shortfallTotals.total)} missing across ${shortfallTotals.yearsShort} ${shortfallTotals.yearsShort === 1 ? 'year' : 'years'}.`,
      } as const)
    : exhausted
      ? ({
          tone: 'warn',
          headline: 'Funded, with nothing spare',
          detail: `Income needs are met every year, but the pots are empty by ${exhausted.year}.`,
        } as const)
      : ({
          tone: 'good',
          headline: 'Funded for life',
          detail: 'Income needs met every year, with money still in the pots at the end.',
        } as const)

  /*
   * What the charts overlay. `rows` for the ones handed prepared projections,
   * `assumptions` for the two that re-run the plan themselves. Null whenever
   * nothing is being compared, which is what keeps the extra work off the
   * page for everyone not using the feature.
   */
  const chartCompare = useMemo(
    () =>
      comparePlan && compareView && deferredCompare
        ? {
            byRows: { name: comparePlan.name, rows: compareView.rows },
            byAssumptions: { name: comparePlan.name, assumptions: deferredCompare },
          }
        : null,
    [comparePlan, compareView, deferredCompare],
  )

  /*
   * Element trees, not rendered output — only the panels the active tab (or a
   * print) actually mounts cost anything. Grouping them this way is what keeps
   * the page from being ten charts deep before you reach the one you wanted.
   */
  const panels: Record<TabId, ReactNode> = {
    overview: (
      <>
        <SpendingSummary assumptions={deferred} rows={rows} />

        <Panel
          id="evidence-wealth"
          title="Wealth over time"
          action={
            <SegmentedToggle
              value={wealthMode}
              onChange={setChartMode}
              ariaLabel="Wealth chart mode"
              options={
                a.properties.length > 0
                  ? ([
                      ['stacked', 'Stacked total'],
                      ['lines', 'Compare pots'],
                      [
                        'property',
                        'With property',
                        'Add property equity on top — wealth, not something the plan can spend',
                      ],
                    ] as const)
                  : ([
                      ['stacked', 'Stacked total'],
                      ['lines', 'Compare pots'],
                    ] as const)
              }
            />
          }
          description={
            wealthMode === 'property'
              ? 'Property equity sits in brown at the top of the stack. It is wealth, not income: the bands below it are what the plan can draw on, and the only way the brown becomes spendable is selling. Salary-based pensions pay an income and hold no balance, so they are not here.'
              : 'Pots and DC pensions only — salary-based pensions pay an income and hold no balance.'
          }
        >
          <WealthChart
            assumptions={deferred}
            rows={rows}
            shortfallYear={shortfall?.year ?? null}
            drawdownYear={drawdownRow?.year ?? null}
            unlocks={unlocks}
            mode={wealthMode}
            compare={chartCompare?.byRows}
          />
        </Panel>

        <Panel
          id="evidence-income"
          title="Income vs outgoings"
          description={
            <>
              Where household income comes from each year — drawdown bars are coloured by the pot
              funding them. Bars show <strong>gross</strong> amounts, so in retirement they sit above
              the outgoings line by the income tax due; hover for the tax and after-tax figures.
              Mortgage ends {mortgagePaidOffYear}.
            </>
          }
        >
          <IncomeChart
            assumptions={deferred}
            rows={rows}
            drawdownYear={drawdownRow?.year ?? null}
            compare={chartCompare?.byRows}
          />
        </Panel>

        <Panel
          title="Contributions by pot"
          description="What goes into savings each year, split by destination. Pot colours match the other charts, and the stack steps down as each person stops working. LISA figures include the government bonus."
        >
          <ContributionsChart assumptions={deferred} rows={rows} compare={chartCompare?.byRows} />
        </Panel>
      </>
    ),
    risk: (
      <>
        <Panel id="evidence-tradeoff">
          <TradeoffChart assumptions={deferred} compare={chartCompare?.byAssumptions} />
        </Panel>

        <Panel>
          <MonteCarloChart assumptions={deferred} compare={chartCompare?.byAssumptions} />
        </Panel>

        <Panel title="What the plan hangs on">
          <SensitivityChart assumptions={deferred} />
        </Panel>

        <Panel
          title="Tax band headroom"
          description={
            <>
              Each person's taxable income against the bands. The gap to the {a.tax.higherRatePct}%
              line is how much more could be drawn that year before the marginal rate jumps — the
              room to shift drawdown between you, or between years.
            </>
          }
        >
          <TaxHeadroomChart assumptions={deferred} rows={rows} compare={chartCompare?.byRows} />
        </Panel>
      </>
    ),
    years: (
      <>
        <Panel>
          <IncomeTable
            assumptions={deferred}
            rows={rows}
            title="Income by source"
            badge={<StrategyBadge strategy={a.drawdownStrategy} />}
          />
        </Panel>

        <Panel>
          <BalancesTable
            assumptions={deferred}
            rows={rows}
            title="Pot balances by year"
            badge={<StrategyBadge strategy={a.drawdownStrategy} />}
          />
        </Panel>
      </>
    ),
  }

  async function handlePrint() {
    // The tabs keep eight of the ten result panels unmounted, and the browser
    // takes its print snapshot synchronously — so everything has to be on the
    // page, laid out and measured, before the dialog opens. Recharts sizes
    // itself from a ResizeObserver, which lands a frame or two after mount,
    // hence the wait rather than a single animation frame.
    setPrintAll(true)
    try {
      await new Promise((resolve) => setTimeout(resolve, 500))
      window.print()
    } finally {
      setPrintAll(false)
    }
  }

  function handleReset() {
    if (
      !confirm(
        'Reset to the default example and erase every saved plan on this device?',
      )
    )
      return
    // Reset wipes this device's only copy, so keep the previous plan in memory
    // and offer it back — the mistake is easy to make and was unrecoverable.
    const previous = plans.store
    clearStore()
    plans.replaceStore(defaultScenarioStore())
    setUndoReset(() => previous)
  }

  function undoLastReset() {
    if (!undoReset) return
    plans.replaceStore(undoReset)
    setUndoReset(null)
  }

  async function handleImportFile(file: File) {
    setImportError(null)
    try {
      plans.replaceStore(await importStore(file))
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Could not read that file.')
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
      <header className="no-print border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-2 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold">Retirement Planner</h1>
            {/*
              Dropped on a phone, where the header stacks and every line of it
              pushes the first real figure further down. The same fact is on
              the Inflation section's own summary line.
            */}
            <p className="hidden text-xs text-slate-500 sm:block dark:text-slate-400">
              Household plan — all figures in today's money, after {a.inflationRate}% inflation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex overflow-hidden rounded-lg border border-slate-300 dark:border-slate-600">
              <button
                type="button"
                onClick={plans.undo}
                disabled={!plans.canUndo}
                title="Undo the last change (Ctrl/Cmd + Z)"
                className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                ↶ Undo
              </button>
              <button
                type="button"
                onClick={plans.redo}
                disabled={!plans.canRedo}
                title="Redo (Ctrl/Cmd + Shift + Z)"
                className="border-l border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                ↷ Redo
              </button>
            </span>
            <HeaderButton onClick={() => setShowInputs((v) => !v)}>
              {showInputs ? '◀ Hide inputs' : '▶ Show inputs'}
            </HeaderButton>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void handleImportFile(file)
                e.target.value = ''
              }}
            />
            <ActionMenu
              label="More"
              actions={[
                {
                  label: 'Export PDF',
                  title: "Opens your browser's print dialog — choose Save as PDF",
                  onSelect: () => void handlePrint(),
                },
                { label: 'Export backup', onSelect: () => exportStore(plans.store) },
                { label: 'Import backup', onSelect: () => fileInputRef.current?.click() },
                { label: 'Reset everything', onSelect: handleReset, destructive: true },
              ]}
            />
          </div>
        </div>
        <div className="mx-auto max-w-[1600px]">
          <ScenarioBar
            scenarios={plans.store.scenarios}
            activeId={plans.store.activeId}
            compareId={plans.store.compareId}
            canAdd={plans.store.scenarios.length < MAX_SCENARIOS}
            onSwitch={plans.switchTo}
            onCompare={plans.compareWith}
            onRename={plans.rename}
            onDuplicate={plans.duplicate}
            onDelete={() => {
              if (confirm(`Delete "${plans.active.name}"? Undo will bring it back.`)) plans.remove()
            }}
          />
        </div>
        {importError && (
          <div className="mx-auto max-w-[1600px] px-4 pb-3">
            <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:bg-rose-950 dark:text-rose-400">
              {importError}
            </p>
          </div>
        )}
        {undoReset && (
          <div className="mx-auto max-w-[1600px] px-4 pb-3">
            <div className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              <span>Reset to the default example. Your previous plan is still recoverable.</span>
              <button
                type="button"
                onClick={undoLastReset}
                className="rounded border border-amber-400 px-2 py-0.5 font-medium hover:bg-amber-100 dark:border-amber-700 dark:hover:bg-amber-900"
              >
                Undo reset
              </button>
              <button
                type="button"
                onClick={() => setUndoReset(null)}
                className="font-medium underline underline-offset-2"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </header>

      {/*
        Side by side only from xl. At lg the sidebar's fixed 384px left the
        results column 660px at a 1100px window — charts shrank to 618px and
        the year-by-year tables started scrolling sideways. Below xl both
        columns get the full width instead, one after the other.
      */}
      <main className="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6 xl:flex-row">
        {/*
          The plan leads when the layout stacks.
          
          Results used to come first here, because the inputs were 4,159px of
          open form and leading with them buried the answer. Collapsed, the
          whole sidebar is a few hundred pixels of headers, so it reads as a
          contents list — and every section starts shut on a stacked layout,
          including People, so you land on the plan in summary and then the
          answer, rather than scrolling 2,445px of results to change a figure.
        */}
        <aside
          // @container: the field grids below size themselves against this
          // sidebar's own width, which is the full page when stacked and a fixed
          // column at xl. Viewport breakpoints cannot tell those two apart.
          className={`@container no-print w-full shrink-0 rounded-2xl border border-slate-200 bg-white xl:w-96 dark:border-slate-700 dark:bg-slate-800 ${
            showInputs ? '' : 'hidden'
          }`}
        >
          <InputSection
            title={`People (${a.people.length})`}
            summary={sectionSummary.people}
            defaultOpen={!stacked}
          >
            <PeopleEditor
              people={a.people}
              inflationRate={a.inflationRate}
              tax={a.tax}
              onChange={(people) => update('people', people)}
            />
          </InputSection>

          <InputSection
            title="Household spending"
            summary={sectionSummary.spending}
            defaultOpen={false}
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter regular costs monthly, then add yearly one-offs like holidays and renovations on
              top.
            </p>

            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-600">
              <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                While anyone is still working
                {retirementRow && (
                  <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                    — until {retirementRow.year}
                  </span>
                )}
              </p>
              <div className="space-y-3">
                <NumberField
                  label="Regular monthly costs"
                  value={a.livingCostsMonthly}
                  onChange={(v) => update('livingCostsMonthly', v)}
                  prefix="£"
                  step={50}
                  hint="Food, utilities, transport, subscriptions."
                />
                <NumberField
                  label="Yearly extras"
                  value={a.livingCostsAnnualExtras}
                  onChange={(v) => update('livingCostsAnnualExtras', v)}
                  prefix="£"
                  step={250}
                  hint="Holidays, renovations, one-off costs."
                />
              </div>
              <p className="mt-2 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                Total <strong>{formatCurrency(workingCostsAnnual(a))}</strong> a year ·{' '}
                {formatMonthly(workingCostsAnnual(a))} a month
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-600">
              <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                Once everyone has retired
                {retirementRow && (
                  <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                    — from {retirementRow.year}
                  </span>
                )}
              </p>
              <div className="space-y-3">
                <NumberField
                  label="Regular monthly costs"
                  value={a.retirementMonthly}
                  onChange={(v) => update('retirementMonthly', v)}
                  prefix="£"
                  step={50}
                />
                <NumberField
                  label="Yearly extras"
                  value={a.retirementAnnualExtras}
                  onChange={(v) => update('retirementAnnualExtras', v)}
                  prefix="£"
                  step={250}
                  hint="Holidays, replacing the car, and so on."
                />
              </div>
              <p className="mt-2 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                Total <strong>{formatCurrency(retirementBaselineAnnual(a))}</strong> a year ·{' '}
                {formatMonthly(retirementBaselineAnnual(a))} a month.{' '}
                {retirementRow ? (
                  <>
                    Starts <strong>{retirementRow.year}</strong>, when{' '}
                    {a.people.length > 1 ? 'the last of you stops work' : 'you stop work'} (
                    {retirementRow.people.map((p) => personAge(p.name, p.age, a.people.length)).join(', ')}). Until then
                    the working figure applies, even if one of you has already retired.
                  </>
                ) : (
                  <>Nobody retires within the plan, so this never applies.</>
                )}
              </p>
            </div>

            {a.people.length > 1 && (
              <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-600">
                <p className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  After the first death
                  {firstDeathRow && (
                    <span className="ml-1 font-normal text-slate-500 dark:text-slate-400">
                      — from {firstDeathRow.year}
                    </span>
                  )}
                </p>
                <NumberField
                  label="Spending for one, as a share of two"
                  value={a.survivorSpendingPct}
                  onChange={(v) => update('survivorSpendingPct', v)}
                  suffix="%"
                  step={5}
                  max={200}
                  hint="Applies to whichever figure is in force, and to spending changes. The mortgage carries on in full. The PLSA's Retirement Living Standards put one person at about 70% of a couple."
                />
                <p className="mt-2 rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  {firstDeathRow ? (
                    <>
                      Each of you is modelled to die after the age you entered as life
                      expectancy. From <strong>{firstDeathRow.year}</strong>, their salary and
                      state pension stop, their pots pass to the survivor, and any
                      salary-based scheme pays its survivor&apos;s pension.
                    </>
                  ) : (
                    <>You share the same final year, so the plan never has one of you alone.</>
                  )}
                </p>
              </div>
            )}
          </InputSection>

          <InputSection
            title={`Spending changes (${a.spendingChanges.length})`}
            summary={sectionSummary.spendingChanges}
            defaultOpen={false}
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Step spending up or down at set ages of {primary.name}.
            </p>
            <SpendingSchedule
              baseAmount={retirementBaselineAnnual(a)}
              retirementAge={primary.retirementAge}
              lifeExpectancy={primary.lifeExpectancy}
              changes={a.spendingChanges}
              onChange={(changes) => update('spendingChanges', changes)}
            />
          </InputSection>

          <InputSection
            title={`One-off events (${a.oneOffEvents.length})`}
            summary={sectionSummary.oneOffs}
            defaultOpen={false}
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Lump sums that happen once — an inheritance or windfall coming in, a gift or a
              big one-time cost going out. Each one lands in the pot you choose.
            </p>
            <OneOffEvents
              events={a.oneOffEvents}
              pots={a.pots}
              people={a.people}
              primaryName={primary.name}
              currentAge={primary.currentAge}
              retirementAge={primary.retirementAge}
              onChange={(events) => update('oneOffEvents', events)}
            />
          </InputSection>

          <InputSection
            title={`Savings pots (${a.pots.length})`}
            summary={sectionSummary.pots}
            defaultOpen={false}
          >
            <PotsEditor assumptions={a} onChange={(pots) => update('pots', pots)} />
          </InputSection>

          <InputSection
            title="Drawdown order"
            summary={sectionSummary.drawdown}
            defaultOpen={false}
          >
            <DrawdownOrder
              assumptions={a}
              onStrategyChange={(strategy) => update('drawdownStrategy', strategy)}
              onOrderChange={(order) => update('drawdownOrder', order)}
              onApply={(strategy, order) =>
                replaceAll({
                  ...a,
                  drawdownStrategy: strategy,
                  // Proportional drawdown ignores the order, so leave the one
                  // that is set alone rather than blanking it.
                  drawdownOrder: order.length > 0 ? order : a.drawdownOrder,
                })
              }
            />
          </InputSection>

          <InputSection title="Income tax" summary={sectionSummary.tax} defaultOpen={false}>
            <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={a.tax.enabled}
                onChange={(e) => update('tax', { ...a.tax, enabled: e.target.checked })}
                className="h-4 w-4 rounded accent-ink-600"
              />
              Apply income tax to pension income
            </label>
            <p className="rounded-md bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
              State pensions, salary-based pensions and pension drawdown are taxable, so drawdown is
              grossed up to leave enough after tax. <strong>ISA and savings withdrawals aren't
              taxed.</strong> Salaries aren't taxed here either — you enter those as take-home.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="Personal allowance"
                value={a.tax.personalAllowance}
                onChange={(v) => update('tax', { ...a.tax, personalAllowance: v })}
                prefix="£"
                step={100}
              />
              <NumberField
                label="Tax-free from pot"
                value={a.tax.pensionTaxFreePct}
                onChange={(v) => update('tax', { ...a.tax, pensionTaxFreePct: v })}
                suffix="%"
                max={100}
                hint="25% in the UK."
              />
              <NumberField
                label="Basic rate"
                value={a.tax.basicRatePct}
                onChange={(v) => update('tax', { ...a.tax, basicRatePct: v })}
                suffix="%"
                max={100}
              />
              <NumberField
                label="Higher rate"
                value={a.tax.higherRatePct}
                onChange={(v) => update('tax', { ...a.tax, higherRatePct: v })}
                suffix="%"
                max={100}
              />
            </div>
            <NumberField
              label="Lifetime cap on tax-free cash"
              value={a.tax.taxFreeLumpSumAllowance}
              onChange={(v) => update('tax', { ...a.tax, taxFreeLumpSumAllowance: v })}
              prefix="£"
              step={1000}
              hint="UK Lump Sum Allowance is £268,275. Beyond it, drawdown is fully taxable."
            />
            <div className="grid grid-cols-2 gap-3">
              <NumberField
                label="Pension annual allowance"
                value={a.tax.annualAllowance}
                onChange={(v) => update('tax', { ...a.tax, annualAllowance: v })}
                prefix="£"
                step={1000}
                hint="£60,000. Saving above it is charged at your top rate."
              />
              <NumberField
                label="Tapered allowance floor"
                value={a.tax.aaMinimumAllowance}
                onChange={(v) => update('tax', { ...a.tax, aaMinimumAllowance: v })}
                prefix="£"
                step={1000}
                hint="£10,000."
              />
              <NumberField
                label="Taper: threshold income"
                value={a.tax.aaTaperThresholdIncome}
                onChange={(v) => update('tax', { ...a.tax, aaTaperThresholdIncome: v })}
                prefix="£"
                step={1000}
                hint="£200,000."
              />
              <NumberField
                label="Taper: adjusted income"
                value={a.tax.aaTaperAdjustedIncome}
                onChange={(v) => update('tax', { ...a.tax, aaTaperAdjustedIncome: v })}
                prefix="£"
                step={1000}
                hint="£260,000. £1 off the allowance for every £2 over."
              />
            </div>
            <p className="text-xs text-slate-400">
              Rates are England, Wales and Northern Ireland. Scottish rates differ. The tax-free
              share is modelled as {a.tax.pensionTaxFreePct}% of each withdrawal, not a single
              lump sum taken up front.
            </p>
          </InputSection>

          <InputSection
            title={`Property (${a.properties.length})`}
            summary={sectionSummary.property}
            defaultOpen={false}
          >
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Homes and other property, with the mortgage on each. Property is wealth, not
              income — the only way it becomes spendable is selling, so a sale or a downsize
              is where the money comes from.
            </p>
            <PropertyEditor
              properties={a.properties}
              pots={a.pots}
              people={a.people}
              inflationRate={a.inflationRate}
              onChange={(properties) => update('properties', properties)}
            />
          </InputSection>

          <InputSection
            title="Inflation &amp; today's money"
            summary={sectionSummary.inflation}
            defaultOpen={false}
          >
            <SliderField
              label="Inflation"
              value={a.inflationRate}
              onChange={(v) => update('inflationRate', v)}
              min={0}
              max={8}
              step={0.1}
            />
            <div className="space-y-2 rounded-lg bg-slate-100 px-3 py-2.5 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
              <p>
                <strong>Every figure is in today's money.</strong> A pound in 2050 buys what a pound
                buys now, so you can judge whether an income is enough without mentally discounting
                it.
              </p>
              <p>
                Growth rates are entered as you'd see them quoted (nominal), then reduced by
                inflation. At {a.inflationRate}% inflation a{' '}
                <strong>5% return grows a pot by {(realRate(5, a.inflationRate) * 100).toFixed(2)}%
                </strong>{' '}
                a year in real terms — which is why the Interest column looks smaller than the rate
                you typed.
              </p>
              <p>
                Salaries have their own growth rate, so pay can outpace inflation. Everything else —
                living costs, target income, state and salary-based pensions, mortgage payments — is
                assumed to rise with inflation, so it holds its value here.
              </p>
            </div>
          </InputSection>

          <div className="px-4 py-4">
            <p className="rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-700 dark:bg-ink-950 dark:text-ink-300">
              🔒 Your numbers stay on this device — everything is stored only in this browser's local
              storage. Nothing is sent to a server.
            </p>
          </div>
        </aside>

        <section className="min-w-0 flex-1 space-y-5">
          <PrintHeader assumptions={a} />

          <div className="no-print">
            <RetirementAgeBar people={a.people} onChange={(people) => update('people', people)} />
          </div>

          <div className={`space-y-5 transition-opacity duration-150 ${stale ? 'opacity-60' : ''}`}>
            {/*
              The hero answers the only question the page exists to answer, so
              it gets a verdict in words and the three or four figures that
              decide it. Everything else is support, below.
            */}
            <div className="print-block overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-slate-200 px-5 py-3 dark:border-slate-700">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${verdictPill[verdict.tone]}`}
                >
                  {verdict.headline}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">{verdict.detail}</span>
              </div>
              <div className={`grid grid-cols-1 gap-x-6 gap-y-7 px-5 py-6 ${heroGrid}`}>
                {earliestByPerson.map(({ person, earliestAge, searchedUpTo }) => {
                  // With more than one person, say what the others are doing —
                  // otherwise the ages read as if they could all happen together.
                  const others = a.people
                    .filter((p) => p.id !== person.id)
                    .map((p) => `${p.name} at ${p.retirementAge}`)
                    .join(' and ')
                  const theirs = comparePersonAge(person)
                  return (
                    <HeroStat
                      key={person.id}
                      label={
                        a.people.length > 1
                          ? `Earliest retirement — ${person.name}`
                          : 'Earliest retirement'
                      }
                      value={earliestAge ?? `${searchedUpTo}+`}
                      tone={earliestAge ? 'good' : 'bad'}
                      track={earliestAge}
                      describeChange={(from, to) => yearsDelta(from, to, 'lower')}
                      compare={
                        comparePlan && theirs !== undefined
                          ? {
                              name: comparePlan.name,
                              value: theirs ?? `${searchedUpTo}+`,
                              delta: yearsDelta(theirs, earliestAge, 'lower'),
                            }
                          : undefined
                      }
                      onClick={() => showEvidence('risk', 'evidence-tradeoff')}
                      linkTitle="Show what retiring earlier costs"
                      sub={
                        earliestAge
                          ? others
                            ? `Household income needs met for life, with ${others}.`
                            : 'Household income needs met for life.'
                          : `Still falls short retiring at ${searchedUpTo}.`
                      }
                    />
                  )
                })}
                <HeroStat
                  label="Total shortfall"
                  value={shortfall ? formatCurrency(shortfallTotals.total) : 'None'}
                  tone={shortfall ? 'bad' : 'good'}
                  track={shortfallTotal}
                  describeChange={(from, to) => moneyDelta(from ?? 0, to ?? 0, 'lower')}
                  compare={
                    comparePlan && compareView
                      ? {
                          name: comparePlan.name,
                          value:
                            compareView.shortfallTotal > 0
                              ? formatCurrency(compareView.shortfallTotal)
                              : 'None',
                          delta: moneyDelta(compareView.shortfallTotal, shortfallTotal, 'lower'),
                        }
                      : undefined
                  }
                  onClick={() => showEvidence('overview', 'evidence-income')}
                  linkTitle="Show the years income falls short"
                  sub={
                    shortfall ? (
                      <>
                        Before {shortfallTotals.unlockAge}:{' '}
                        <strong>{formatCurrency(shortfallTotals.beforeUnlock)}</strong> · from{' '}
                        {shortfallTotals.unlockAge}:{' '}
                        <strong>{formatCurrency(shortfallTotals.afterUnlock)}</strong>
                        <br />
                        Worst year {formatCurrency(worstShortfall?.shortfall ?? 0)} in{' '}
                        {shortfall.year}
                      </>
                    ) : (
                      'Income needs met every year.'
                    )
                  }
                />
                <HeroStat
                  label="Pots run dry"
                  value={exhausted ? exhausted.people[0].age : 'Never'}
                  unit={exhausted ? 'years old' : undefined}
                  tone={exhausted ? 'warn' : 'good'}
                  track={exhaustedAge}
                  describeChange={runsDryDelta}
                  compare={
                    comparePlan && compareView
                      ? {
                          name: comparePlan.name,
                          value: compareView.exhaustedAge ?? 'Never',
                          delta: runsDryDelta(compareView.exhaustedAge, exhaustedAge),
                        }
                      : undefined
                  }
                  onClick={() => showEvidence('overview', 'evidence-wealth')}
                  linkTitle="Show the pots draining over time"
                  sub={
                    exhausted
                      ? `${exhausted.year} — ${exhausted.people
                          .map((p) => personAge(p.name, p.age, a.people.length))
                          .join(', ')}`
                      : 'Savings and pensions outlast the plan.'
                  }
                />
              </div>
            </div>

            {shortfall && (
              <div className="print-block rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
                {shortfall.blockedByLock ? (
                  <>
                    In <strong>{shortfall.year}</strong> the household is short{' '}
                    <strong>{formatCurrency(shortfall.shortfall)}</strong>. There is still{' '}
                    {formatCurrency(shortfall.lockedBalance)} saved, but it's locked at that point.
                  </>
                ) : (
                  <>
                    In <strong>{shortfall.year}</strong> the money runs out — short{' '}
                    <strong>{formatCurrency(shortfall.shortfall)}</strong> that year.
                  </>
                )}{' '}
                {earliest.earliestAge && (
                  <>
                    {a.people.length > 1 ? `${primary.name} retiring` : 'Retiring'} at{' '}
                    <strong>{earliest.earliestAge}</strong> would clear it on these assumptions.
                  </>
                )}
              </div>
            )}

            {/* Everything the hero leaves out, deliberately quiet. */}
            <div className="print-block rounded-2xl border border-slate-200 bg-white py-4 shadow-sm dark:border-slate-700 dark:bg-slate-800">
              <div
                className={`grid grid-cols-1 gap-y-5 sm:grid-cols-2 md:grid-cols-3 xl:gap-y-0 xl:divide-x xl:divide-slate-200 xl:dark:divide-slate-700 ${
                  deferred.properties.length > 0 ? 'xl:grid-cols-6' : 'xl:grid-cols-5'
                }`}
              >
                <SummaryCard
                  label="Pot at retirement"
                  value={formatCurrency(potAtRetirement)}
                  sub={
                    lockedAtRetirement > 0
                      ? `${formatCurrency(lockedAtRetirement)} still locked then`
                      : 'Pensions + all savings pots'
                  }
                />
                <SummaryCard
                  label="Pension at the end"
                  value={formatCurrency(finalRow?.pensionsTotal ?? 0)}
                  tone={(finalRow?.pensionsTotal ?? 0) > 0 ? 'good' : 'warn'}
                  sub={
                    finalRow
                      ? `At ${finalRow.year} (${finalRow.people
                          .map((p) => personAge(p.name, p.age, a.people.length))
                          .join(', ')})`
                      : undefined
                  }
                />
                <SummaryCard
                  label="Savings at the end"
                  value={formatCurrency(finalRow?.potsTotal ?? 0)}
                  tone={(finalRow?.potsTotal ?? 0) > 0 ? 'good' : 'warn'}
                  sub={
                    finalRow && deferred.pots.length > 0
                      ? deferred.pots
                          .map((pot, i) => `${pot.name} ${formatCurrency(finalRow.potBalances[i] ?? 0)}`)
                          .join(' · ')
                      : 'No savings pots'
                  }
                />
                <SummaryCard
                  label="Guaranteed for life"
                  value={formatCurrency(guaranteedInRetirement)}
                  sub="State + salary-based pensions, a year"
                />
                {deferred.properties.length > 0 && (
                  <SummaryCard
                    label="Property equity"
                    value={formatCurrency(finalRow?.propertyEquityTotal ?? 0)}
                    sub={
                      releasedTotal > 0
                        ? `${formatCurrency(releasedTotal)} released into the plan by selling`
                        : 'Never sold, so none of it reaches the plan'
                    }
                  />
                )}
                <SummaryCard
                  label="Most you could spend"
                  value={maxIncome.impossible ? 'Nothing works' : formatCurrency(maxIncome.annual)}
                  tone={
                    maxIncome.impossible
                      ? 'bad'
                      : maxIncome.annual >= plannedRetirementSpend
                        ? 'good'
                        : 'warn'
                  }
                  sub={
                    maxIncome.impossible
                      ? 'Short even spending nothing — the gap is income, not spending.'
                      : `A year, flat, emptying everything by the end. You plan ${formatCurrency(plannedRetirementSpend)}${maxIncome.annual >= plannedRetirementSpend ? ` — ${formatCurrency(maxIncome.annual - plannedRetirementSpend)} of room` : ` — ${formatCurrency(plannedRetirementSpend - maxIncome.annual)} too much`}.`
                  }
                />
              </div>
            </div>

            <div className="no-print">
              <AssumptionBar assumptions={a} onChange={replaceAll} />
            </div>

            <ResultTabs tabs={RESULT_TABS} value={tab} onChange={setTab} />

            {RESULT_TABS.map(
              ([id]) =>
                (printAll || tab === id) && (
                  <div
                    key={id}
                    role="tabpanel"
                    id={`panel-${id}`}
                    aria-labelledby={`tab-${id}`}
                    className="space-y-5"
                  >
                    {panels[id]}
                  </div>
                ),
            )}
          </div>
        </section>
      </main>

      <footer className="mx-auto max-w-[1600px] px-4 pb-8 text-center text-xs text-slate-400">
        A planning estimate, not financial advice. Salary-based (defined benefit) pensions are
        modelled as a guaranteed income from their pension age; career-average schemes accrue a share
        of salary each year worked. Income tax is applied to pension income, and take-home pay is
        estimated from gross where you haven't entered your own. Survivor benefits and any reduction
        in spending after a first death are not modelled.
      </footer>
    </div>
  )
}

export default App
