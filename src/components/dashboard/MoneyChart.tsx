'use client'

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AXIS_TICK, CHART_COLORS, GRID_STROKE, TOOLTIP_CURSOR, TOOLTIP_ITEM_STYLE, TOOLTIP_LABEL_STYLE, TOOLTIP_STYLE } from '@/lib/chart-theme'
import { formatCurrency, formatRupeesCompact } from '@/lib/format'

export interface MoneyMonth { /** "Dec" */ short: string; /** "December 2026" */ name: string; fellDue: number; received: number }

const SERIES = [
  { key: 'fellDue', label: 'Fell due', color: CHART_COLORS[0] },
  { key: 'received', label: 'Received', color: CHART_COLORS[1] },
] as const

/** Month by month: what fell due beside what came in. The same figures are in a table for a screen reader. */
export default function MoneyChart({ months }: { months: MoneyMonth[] }) {
  return (
    <figure className="m-0">
      <ul className="chart-legend" aria-hidden="true">
        {SERIES.map((s) => <li key={s.key}><span className="split-swatch" style={{ background: s.color }} />{s.label}</li>)}
      </ul>
      <div aria-hidden="true">
        <ResponsiveContainer width="100%" height={210}>
          <BarChart data={months} margin={{ top: 8, right: 0, left: 0, bottom: 0 }} barGap={2} barCategoryGap="28%" accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="short" tick={AXIS_TICK} axisLine={false} tickLine={false} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} tickFormatter={formatRupeesCompact} width={64} tickCount={4} />
            <Tooltip
              formatter={(value) => formatCurrency(Number(value))}
              labelFormatter={(_, points) => points?.[0]?.payload?.name}
              cursor={TOOLTIP_CURSOR}
              contentStyle={TOOLTIP_STYLE}
              labelStyle={TOOLTIP_LABEL_STYLE}
              itemStyle={TOOLTIP_ITEM_STYLE}
            />
            {SERIES.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="sr-only">
        <table>
          <caption>Money that fell due and money received, month by month</caption>
          <thead><tr><th>Month</th>{SERIES.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
          <tbody>
            {months.map((m) => <tr key={m.name}><td>{m.name}</td>{SERIES.map((s) => <td key={s.key}>{formatCurrency(m[s.key])}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
    </figure>
  )
}
