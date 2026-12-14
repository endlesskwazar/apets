import { Link, createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { ArrowRightIcon, PlusIcon } from '@/components/icons'
import {
  AreaChart,
  Card,
  CardHead,
  PageHeader,
  Pill,
  WorkspaceSwitcher,
  healthLabel,
  healthTone,
  statusTone,
} from '@/components/ui'
import { workspacesWithProvider } from '@/access'
import { formatCompact, formatMoney, formatWhen } from '@/lib'
import { useStore } from '@/store'
import { useTheme } from '@/theme'

export const Route = createFileRoute('/')({ component: Overview })

function Overview() {
  const { providers, requests, scope, workspaces, usage } = useStore()
  const { colors } = useTheme()
  const [budgetPeriod, setBudgetPeriod] = useState<'monthly' | 'weekly'>('monthly')

  const currentWorkspace = scope === 'all' ? null : workspaces.find((w) => w.id === scope)
  const scopeLabel = currentWorkspace ? currentWorkspace.name : 'All workspaces'
  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const recent = (scope === 'all' ? requests : requests.filter((r) => r.workspaceId === scope)).slice(
    0,
    6,
  )
  const scopedProviders = currentWorkspace
    ? providers.filter((provider) => currentWorkspace.enabledProviders.includes(provider.id))
    : providers
  const scopedProviderCount = currentWorkspace
    ? scopedProviders.length
    : providers.filter((provider) => workspacesWithProvider(workspaces, provider.id).length > 0)
        .length

  const summary = usage?.summary
  const requestSeries = usage?.series.requests ?? []
  const spendSeries = usage?.series.spend ?? []

  const scopedSpend = currentWorkspace
    ? currentWorkspace.spendMonth
    : workspaces.reduce((total, workspace) => total + workspace.spendMonth, 0)
  const scopedBudget = currentWorkspace
    ? currentWorkspace.budget
    : workspaces.reduce((total, workspace) => total + workspace.budget, 0)
  const spendPct = scopedBudget > 0 ? Math.min(100, (scopedSpend / scopedBudget) * 100) : 0

  const now = new Date()
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const elapsedDays = now.getDate()
  const projectedSpend = elapsedDays > 0 ? (scopedSpend / elapsedDays) * daysInMonth : 0

  const summaryItems: {
    label: string
    value: string
    sub: string
    metric: 'requests' | 'tokens' | 'spend' | 'latency' | 'firstToken' | 'tokensPerSec'
  }[] = [
    {
      label: 'Requests',
      value: summary ? summary.requests.toLocaleString() : '—',
      sub: 'last 30 days',
      metric: 'requests',
    },
    {
      label: 'Tokens',
      value: summary ? formatCompact(summary.tokens) : '—',
      sub: 'last 30 days',
      metric: 'tokens',
    },
    {
      label: 'Spend',
      value: summary ? formatMoney(summary.spend) : '—',
      sub: 'last 30 days',
      metric: 'spend',
    },
    {
      label: 'Avg latency',
      value: summary ? `${summary.avgLatencyMs.toLocaleString()} ms` : '—',
      sub: 'mean · 30 days',
      metric: 'latency',
    },
    {
      label: 'Time to first token',
      value:
        summary && summary.avgFirstTokenMs > 0
          ? `${summary.avgFirstTokenMs.toLocaleString()} ms`
          : '—',
      sub: 'streaming · 30 days',
      metric: 'firstToken',
    },
    {
      label: 'Throughput',
      value:
        summary && summary.avgTokensPerSec > 0
          ? `${summary.avgTokensPerSec.toFixed(1)} tok/s`
          : '—',
      sub: 'generation · 30 days',
      metric: 'tokensPerSec',
    },
  ]

  return (
    <>
      <PageHeader
        eyebrow="Welcome!"
        title="Overview"
        sub={`${scopeLabel} · last 30 days`}
      >
        <WorkspaceSwitcher />
        <Link to="/providers" className="btn btn-primary">
          <PlusIcon size={15} />
          Add provider
        </Link>
      </PageHeader>

      <div className="grid-overview">
        <Card className="usage-card">
          <CardHead
            title="Usage"
            sub="Gateway totals · last 30 days"
            action={
              <Pill tone={summary && summary.requests > 0 ? 'green' : 'neutral'} dot>
                {summary && summary.requests > 0 ? 'Live' : 'No traffic'}
              </Pill>
            }
          />
          <div className="usage-body usage-body-summary">
            <div className="summary-grid">
              {summaryItems.map((item) => (
                <div className="summary-item" key={item.label}>
                  <span className="summary-label">{item.label}</span>
                  <strong className="summary-value">{item.value}</strong>
                  <span className="summary-sub">
                    <i
                      className="summary-dot"
                      style={{ background: colors.chart[item.metric] }}
                    />
                    {item.sub}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="usage-footer">
            <div className="usage-footer-top">
              <span className="card-title">Traffic</span>
              <span className="usage-footer-value">
                {(summary?.requests ?? 0).toLocaleString()} requests
              </span>
            </div>
            <AreaChart
              data={requestSeries.length > 1 ? requestSeries : [0, 0]}
              height={50}
              color={colors.chart.requests}
              zero
            />
          </div>
        </Card>

        <div className="stack">
          <div className="card budget">
            <div className="budget-top">
              <div>
                <div className="budget-eyebrow">Monthly budget</div>
                <div className="budget-period">
                  {currentWorkspace ? currentWorkspace.name : 'All workspaces'}
                </div>
              </div>
              <select
                className="select-mini"
                value={budgetPeriod}
                onChange={(event) =>
                  setBudgetPeriod(event.target.value === 'weekly' ? 'weekly' : 'monthly')
                }
                aria-label="Budget period"
              >
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
              </select>
            </div>
            <div className="budget-value">
              {formatMoney(budgetPeriod === 'weekly' ? scopedSpend / 4.3 : scopedSpend)}
            </div>
            <div>
              <div className="budget-bar">
                <span style={{ width: `${spendPct}%` }} />
              </div>
              <div className="budget-foot">
                <span>
                  {spendPct.toFixed(0)}% of{' '}
                  {formatMoney(budgetPeriod === 'weekly' ? scopedBudget / 4.3 : scopedBudget)}
                </span>
                <span>{budgetPeriod === 'weekly' ? 'this week' : 'this month'}</span>
              </div>
            </div>
          </div>

          <Card className="projection">
            <CardHead title="Projection" sub="End of month" />
            <AreaChart
              data={spendSeries.length > 1 ? spendSeries : [0, 0]}
              height={92}
              color={colors.chart.requests}
            />
            <div className="projection-foot">
              <div>
                <div className="projection-value">{formatMoney(projectedSpend)}</div>
                <div className="projection-note">At the current pace</div>
              </div>
              <Pill tone={projectedSpend <= scopedBudget ? 'green' : 'red'}>
                {projectedSpend <= scopedBudget ? 'Within budget' : 'Over budget'}
              </Pill>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid-main">
        <Card className="table-card">
          <CardHead
            title="Recent requests"
            sub="Live traffic across the gateway"
            action={
              <Link to="/usage" className="link">
                View usage
                <ArrowRightIcon size={13} />
              </Link>
            }
          />
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Model</th>
                  <th>Provider</th>
                  <th>Status</th>
                  <th className="num">Latency</th>
                  <th className="num hide-sm">TTFT</th>
                  <th className="num hide-sm">Tok/s</th>
                  <th className="num hide-sm">Tokens</th>
                </tr>
              </thead>
              <tbody>
                {recent.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="empty-row">
                      No requests in this workspace yet.
                    </td>
                  </tr>
                ) : (
                  recent.map((request) => {
                    const provider = providerById.get(request.providerId)
                    return (
                      <tr key={request.id}>
                        <td>
                          <span className="mono faint">{formatWhen(request.time)}</span>
                        </td>
                        <td>{request.model}</td>
                        <td>
                          <span className="provider-inline">
                            <i style={{ background: provider?.color ?? colors.providerFallback }} />
                            {provider?.name ?? request.providerId}
                          </span>
                        </td>
                        <td>
                          <Pill tone={statusTone(request.status)} dot>
                            {request.status}
                          </Pill>
                        </td>
                        <td className="num">{request.latencyMs ? `${request.latencyMs} ms` : '—'}</td>
                        <td className="num hide-sm">
                          {request.firstTokenMs ? `${request.firstTokenMs} ms` : '—'}
                        </td>
                        <td className="num hide-sm">
                          {request.tokensPerSec ? request.tokensPerSec.toFixed(1) : '—'}
                        </td>
                        <td className="num hide-sm">
                          {request.tokens ? request.tokens.toLocaleString() : '—'}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <Card>
          <CardHead
            title="Providers"
            sub={`${scopedProviderCount} of ${providers.length} enabled ${
              currentWorkspace ? `in ${currentWorkspace.name}` : 'in any workspace'
            }`}
            action={
              <Link to="/workspaces" className="link">
                Manage
                <ArrowRightIcon size={13} />
              </Link>
            }
          />
          <div className="provider-list">
            {scopedProviders.length === 0 ? (
              <div className="empty-row">
                No providers enabled in this workspace yet. Enable them under Workspaces →
                Manage access.
              </div>
            ) : null}
            {scopedProviders.slice(0, 5).map((provider) => {
              const enabledIn = workspacesWithProvider(workspaces, provider.id).length
              return (
                <div className="provider-row" key={provider.id}>
                  <span
                    className="avatar"
                    style={{ background: `${provider.color}1f`, color: provider.color }}
                    aria-hidden="true"
                  >
                    {provider.name.slice(0, 1)}
                  </span>
                  <div className="provider-meta">
                    <div className="provider-name">{provider.name}</div>
                    <div className="provider-sub">
                      {provider.requests24h.toLocaleString()} req · 24h
                    </div>
                  </div>
                  <Pill tone={healthTone(provider.health)} dot>
                    {healthLabel(provider.health)}
                  </Pill>
                  <span className="faint provider-scope">
                    {enabledIn} workspace{enabledIn === 1 ? '' : 's'}
                  </span>
                </div>
              )
            })}
          </div>
        </Card>
      </div>
    </>
  )
}
