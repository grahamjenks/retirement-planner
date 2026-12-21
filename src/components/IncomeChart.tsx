import { memo, useMemo } from 'react'
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { formatCurrency, formatCurrencyCompact, ownedLabel, personAge } from '../lib/format'
import type { Assumptions, YearRow } from '../lib/types'
import { LABEL_ROW_HEIGHT, labelRows } from './referenceLabels'
import {
  ALERT_COLOR,
  DB_PENSION_COLOR,
  PENSION_COLORS,
  POT_COLORS,
  STATE_PENSION_COLOR,
} from './chartColors'
import { CompareNote } from './CompareNote'
import { COMPARE_INK, ghostLine, rowsByYear, type ChartCompare } from './chartCompare'
import { IncomeTooltip } from './IncomeTooltip'
import { YearAgeTick } from './YearAxisTick'
import { agesByYearFrom, yearAxisLabel } from './yearAxis'
import { ChartFigure } from './ChartFigure'
import { condense, describeMoneySeries } from './chartSummary'

interface IncomeChartProps {
  assumptions: Assumptions
  rows: YearRow[]
  drawdownYear: number | null
  compare?: ChartCompare | null
}

function IncomeChartBase({ assumptions: a, rows, drawdownYear, compare }: IncomeChartProps) {
  const lastYear = rows.length > 0 ? rows[rows.length - 1].year : 0
  const baseYear = rows.length > 0 ? rows[0].year : 0
  const retireRows = labelRows(a.people.map((p) => p.retirementAge - p.currentAge))
  const hasDb = a.people.some((p) => p.pensionType === 'db')
  const dcPeople = a.people.filter((p) => p.pensionType === 'dc')
  const tickAges = useMemo(() => agesByYearFrom(rows), [rows])

  const compareByYear = rowsByYear(compare)

  const data = rows.map((r) => {
    const point: Record<string, number> = {
      year: r.year,
      dbPension: r.dbIncomeTotal,
      statePension: r.statePensionTotal,
      shortfall: r.shortfall,
      outgoings: r.outgoings,
    }
    a.people.forEach((person) => {
      const py = r.people.find((x) => x.id === person.id)
      // Relief claimed back after the tax year is pay in all but timing.
      point[`salary_${person.id}`] = (py?.takeHome ?? 0) + (py?.pensionReliefReclaimed ?? 0)
      if (person.pensionType === 'dc') {
        point[`draw_pension_${person.id}`] = py?.pensionWithdrawal ?? 0
      }
    })
    a.pots.forEach((_pot, i) => {
      point[`draw_pot_${i}`] = r.potWithdrawals[i] ?? 0
    })
    // Income is a stack, so the comparison can only be drawn as its total —
    // the top of the bar. Outgoings is already a line, so that one shadows
    // directly, and the gap between the two dashed lines is the other plan's
    // shortfall at a glance.
    const other = compareByYear.get(r.year)
    if (other) {
      point.c_outgoings = other.outgoings
      point.c_income =
        other.dbIncomeTotal +
        other.statePensionTotal +
        other.shortfall +
        other.people.reduce((sum, py) => sum + py.takeHome + py.pensionReliefReclaimed + py.pensionWithdrawal, 0) +
        other.potWithdrawals.reduce((sum, w) => sum + w, 0)
    }
    return point
  })

  // Distinct shades so each person's salary is legible in the stack.
  const salaryShades = ['#94a3b8', '#cbd5e1']

  return (
    <ChartFigure
      title="Income and spending each year"
      summary={describeMoneySeries(
        rows.map((r) => ({ label: String(r.year), value: r.netIncome })),
        'Net income',
      )}
      rows={condense(rows)}
      columns={[
        { label: 'Year', value: (r) => String(r.year) },
        {
          label: a.people.length > 1 ? 'Ages' : 'Age',
          value: (r) => r.people.map((x) => personAge(x.name, x.age, a.people.length)).join(', '),
        },
        { label: 'Guaranteed income', value: (r) => formatCurrency(r.guaranteedIncome) },
        { label: 'Drawn from pots', value: (r) => formatCurrency(r.withdrawal) },
        { label: 'Tax', value: (r) => formatCurrency(r.taxPaid) },
        { label: 'Spending', value: (r) => formatCurrency(r.outgoings) },
        {
          label: 'Shortfall',
          value: (r) => (r.shortfall > 0 ? formatCurrency(r.shortfall) : 'None'),
        },
      ]}
    >
    <div className="w-full">
      <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 34, right: 16, left: 0, bottom: 18 }}>
          <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200 dark:stroke-slate-700" />
          {drawdownYear !== null && (
            <ReferenceArea
              x1={drawdownYear}
              x2={lastYear}
              fill={ALERT_COLOR}
              fillOpacity={0.06}
              label={{
                value: 'Drawdown phase',
                position: 'insideTopRight',
                fontSize: 11,
                fill: ALERT_COLOR,
              }}
            />
          )}
          <XAxis
            dataKey="year"
            tick={<YearAgeTick agesByYear={tickAges} />}
            height={58}
            interval="preserveStartEnd"
            minTickGap={24}
            label={{
              value: yearAxisLabel(rows),
              position: 'insideBottom',
              offset: 2,
              fontSize: 11,
            }}
          />
          <YAxis tickFormatter={(v) => formatCurrencyCompact(v)} tick={{ fontSize: 12 }} width={64} />
          <Tooltip content={<IncomeTooltip assumptions={a} rows={rows} />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {a.people.map((person, i) => (
            <Bar
              key={person.id}
              dataKey={`salary_${person.id}`}
              name={ownedLabel('take-home', person.name, a.people.length)}
              stackId="income"
              fill={salaryShades[i % salaryShades.length]}
            />
          ))}
          {hasDb && (
            <Bar
              dataKey="dbPension"
              name="Salary-based pension"
              stackId="income"
              fill={DB_PENSION_COLOR}
            />
          )}
          <Bar
            dataKey="statePension"
            name="State pension"
            stackId="income"
            fill={STATE_PENSION_COLOR}
          />
          {dcPeople.map((person, i) => (
            <Bar
              key={`draw-${person.id}`}
              dataKey={`draw_pension_${person.id}`}
              name={
                a.people.length > 1 ? `From ${person.name}: pension` : 'From pension'
              }
              stackId="income"
              fill={PENSION_COLORS[i % PENSION_COLORS.length]}
            />
          ))}
          {a.pots.map((pot, i) => (
            <Bar
              key={`draw-pot-${pot.id}`}
              dataKey={`draw_pot_${i}`}
              name={`From ${pot.name}`}
              stackId="income"
              fill={POT_COLORS[i % POT_COLORS.length]}
            />
          ))}
          <Bar dataKey="shortfall" name="Shortfall" stackId="income" fill={ALERT_COLOR} />
          <Line
            type="monotone"
            dataKey="outgoings"
            name="Outgoings"
            stroke={ALERT_COLOR}
            strokeWidth={2}
            dot={false}
          />
          {compare && <Line {...ghostLine} dataKey="c_income" stroke={COMPARE_INK} />}
          {compare && <Line {...ghostLine} dataKey="c_outgoings" stroke={ALERT_COLOR} />}

          {a.people.map((person, i) => (
            <ReferenceLine
              key={person.id}
              x={baseYear + (person.retirementAge - person.currentAge)}
              stroke="#64748b"
              strokeDasharray="4 4"
              label={{
                value: a.people.length > 1 ? `${person.name} retires` : 'Retirement',
                position: 'top',
                dy: retireRows[i] * LABEL_ROW_HEIGHT,
                fontSize: 11,
                fill: '#64748b',
              }}
            />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
      </div>
      {compare && (
        <CompareNote name={compare.name} of="its total income and its outgoings" />
      )}
    </div>
    </ChartFigure>
  )
}

/**
 * Memoised: the page re-renders for things these charts do not care about —
 * a toggle elsewhere, a panel opening — and redrawing every series for that
 * is the bulk of the work. Props are the deferred assumptions and the rows
 * built from them, both stable between unrelated renders.
 */
export const IncomeChart = memo(IncomeChartBase)
