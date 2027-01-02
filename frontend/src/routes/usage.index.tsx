import { Link, createFileRoute } from '@tanstack/react-router'
import { useMemo, useState } from 'react'

import { ArrowRightIcon, ChevronLeftIcon, ChevronRightIcon } from '@/components/icons'
import {
  AreaChart,
  Card,
  CardHead,
  PageHeader,
  Pill,
  Progress,
  type Tone,
} from '@/components/ui'
import { dayKey, formatCompact, formatMoney } from '@/lib'
import { useStore } from '@/store'
import { useTheme, type ThemeColors } from '@/theme'

export const Route = createFileRoute('/usage/')({ component: Usage })

const dayLabel = (daysAgo: number) => {
  const date = new Date()
  date.setDate(date.getDate() - daysAgo)
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

const chartLabels = [dayLabel(29), dayLabel(22), dayLabel(15), dayLabel(8), 'Today']

function ActivityCalendar() {
  const { calendar } = useStore()
  const { colors } = useTheme()
  const calSwatches = ['var(--fill-subtle)', ...colors.heat.levels]
  const [cursor, setCursor] = useState(() => {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), 1)
  })

  const counts = useMemo(
    () => new Map(calendar.map((day) => [day.date, day.requests])),
    [calendar],
  )
  const busiestCount = useMemo(
    () => Math.max(1, ...calendar.map((day) => day.requests)),
    [calendar],
  )
  const countFor = (date: Date) => counts.get(dayKey(date)) ?? 0
  const levelFor = (count: number) =>
    count <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((count / busiestCount) * 4)))

  const now = new Date()
  const year = cursor.getFullYear()
  const month = cursor.getMonth()
  const startOffset = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()

  const cells: (Date | null)[] = Array.from({ length: startOffset }, () => null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(new Date(year, month, day))
  }

  let total = 0
  let elapsed = 0
  let busiest = { count: 0, label: '—' }

  for (const date of cells) {
    if (!date || date > now) continue
    const count = countFor(date)
    total += count
    elapsed += 1
    if (count > busiest.count) {
      busiest = {
        count,
        label: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      }
    }
  }

  const average = elapsed > 0 ? Math.round(total / elapsed) : 0
  const monthLabel = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  const atCurrentMonth = year === now.getFullYear() && month === now.getMonth()

  return (
    <Card>
      <CardHead
        title="Activity"
        sub={`${total.toLocaleString()} requests · ${monthLabel}`}
        action={
          <div className="cal-nav">
            <button
              type="button"
              className="icon-btn"
              aria-label="Previous month"
              onClick={() => setCursor(new Date(year, month - 1, 1))}
            >
              <ChevronLeftIcon size={16} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Next month"
              disabled={atCurrentMonth}
              onClick={() => setCursor(new Date(year, month + 1, 1))}
            >
              <ChevronRightIcon size={16} />
            </button>
          </div>
        }
      />

      <div className="cal-body">
        <div className="cal-left">
          <div className="cal-grid">
            {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((day) => (
              <div className="cal-dow" key={day}>
                {day}
              </div>
            ))}
            {cells.map((date, index) => {
              if (!date) return <div key={`blank-${index}`} className="cal-day is-blank" />
              const future = date > now
              const isToday = date.toDateString() === now.toDateString()
              const count = countFor(date)
              return (
                <div
                  key={date.toISOString()}
                  className={`cal-day${isToday ? ' is-today' : ''}${future ? ' is-future' : ''}`}
                  data-level={future ? undefined : levelFor(count)}
                  title={
                    future
                      ? date.toLocaleDateString()
                      : `${count.toLocaleString()} requests · ${date.toLocaleDateString()}`
                  }
                >
                  {date.getDate()}
                </div>
              )
            })}
          </div>

          <div className="cal-legend">
            <span>Less</span>
            {calSwatches.map((color, index) => (
              <span className="cal-swatch" key={index} style={{ background: color }} />
            ))}
            <span>More</span>
          </div>
        </div>

        <div className="cal-summary">
          <div className="cal-total">
            <span>Requests this month</span>
            <strong>{total.toLocaleString()}</strong>
          </div>
          <div className="cal-stat">
            <span>Busiest day</span>
            <strong>{busiest.count.toLocaleString()}</strong>
            <small>{busiest.label}</small>
          </div>
          <div className="cal-stat">
            <span>Daily average</span>
            <strong>{average.toLocaleString()}</strong>
            <small>across {elapsed} days</small>
          </div>
        </div>
      </div>
    </Card>
  )
}

function TopModels() {
  const { usage, providers } = useStore()
  const { colors } = useTheme()
  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const top = (usage?.topModels ?? []).slice(0, 5)
  const max = top[0]?.requests24h || 1

  return (
    <Card>
      <CardHead
        title="Top models"
        sub="By requests · last 30 days"
        action={
          <Link to="/models" className="link">
            All models
            <ArrowRightIcon size={13} />
          </Link>
        }
      />
      <div className="bar-list">
        {top.length === 0 ? (
          <div className="empty-row">No model traffic yet.</div>
        ) : null}
        {top.map((model) => {
          const provider = providerById.get(model.providerId)
          return (
            <div className="bar-item" key={model.model}>
              <div className="bar-top">
                <span className="bar-label">{model.name}</span>
                <span className="bar-value">{model.requests24h.toLocaleString()}</span>
              </div>
              <Progress
                value={(model.requests24h / max) * 100}
                color={provider?.color ?? colors.providerFallback}
              />
              <div className="bar-sub">
                {provider?.name ?? model.providerId}
                {model.routedRequests24h > 0 ? (
                  <>
                    {' · '}
                    <span
                      className="bar-via"
                      title={`${model.routedRequests24h.toLocaleString()} of these requests were served as a target of a smart route`}
                    >
                      {model.routedRequests24h.toLocaleString()} via smart routing
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function Usage() {
  const { usage, notify } = useStore()
  const { colors } = useTheme()

  const summary = usage?.summary
  const series = usage?.series
  const latencyTone: Tone = (summary?.avgLatencyMs ?? 0) > 1000 ? 'red' : 'green'

  const stats: {
    label: string
    value: string
    delta: string
    tone: Tone
    data: number[]
    metric: keyof ThemeColors['chart']
  }[] = [
    {
      label: 'Requests',
      value: (summary?.requests ?? 0).toLocaleString(),
      delta: '30 days',
      tone: 'green',
      data: series?.requests ?? [],
      metric: 'requests',
    },
    {
      label: 'Tokens',
      value: formatCompact(summary?.tokens ?? 0),
      delta: '30 days',
      tone: 'green',
      data: series?.tokens ?? [],
      metric: 'tokens',
    },
    {
      label: 'Spend',
      value: formatMoney(summary?.spend ?? 0),
      delta: '30 days',
      tone: 'green',
      data: series?.spend ?? [],
      metric: 'spend',
    },
    {
      label: 'Avg latency',
      value: `${(summary?.avgLatencyMs ?? 0).toLocaleString()} ms`,
      delta: '30 days',
      tone: latencyTone,
      data: series?.latency ?? [],
      metric: 'latency',
    },
    {
      label: 'Time to first token',
      value:
        summary && summary.avgFirstTokenMs > 0
          ? `${summary.avgFirstTokenMs.toLocaleString()} ms`
          : '—',
      delta: '30 days',
      tone: (summary?.avgFirstTokenMs ?? 0) > 1000 ? 'red' : 'green',
      data: series?.firstToken ?? [],
      metric: 'firstToken',
    },
    {
      label: 'Throughput',
      value:
        summary && summary.avgTokensPerSec > 0
          ? `${summary.avgTokensPerSec.toFixed(1)} tok/s`
          : '—',
      delta: '30 days',
      tone: 'green',
      data: series?.tokensPerSec ?? [],
      metric: 'tokensPerSec',
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Analytics"
        title="Usage"
        sub="Requests, tokens and spend across all workspaces."
      >
        <Pill tone="neutral">Last 30 days</Pill>
        <Link to="/usage/requests" className="btn btn-ghost">
          View all requests
        </Link>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => notify('Usage report exported')}
        >
          Export
        </button>
      </PageHeader>

      <div className="stat-grid">
        {stats.map((stat) => (
          <Card className="stat-card" key={stat.label}>
            <div className="stat-top">
              <span>{stat.label}</span>
              <Pill tone={stat.tone}>{stat.delta}</Pill>
            </div>
            <div className="stat-value">{stat.value}</div>
            <AreaChart
              data={stat.data.length > 1 ? stat.data : [0, 0]}
              height={44}
              color={colors.chart[stat.metric]}
            />
          </Card>
        ))}
      </div>

      <Card className="chart-card">
        <CardHead
          title="Requests over time"
          sub="Daily volume · last 30 days"
          action={
            <div className="legend">
              <span>
                <i style={{ background: colors.chart.requests }} />
                Requests
              </span>
            </div>
          }
        />
        <AreaChart
          data={series && series.requests.length > 1 ? series.requests : [0, 0]}
          height={188}
          color={colors.chart.requests}
          grid
          zero
        />
        <div className="chart-labels">
          {chartLabels.map((label) => (
            <span key={label}>{label}</span>
          ))}
        </div>
      </Card>

      <div className="grid-main">
        <ActivityCalendar />
        <TopModels />
      </div>
    </>
  )
}
