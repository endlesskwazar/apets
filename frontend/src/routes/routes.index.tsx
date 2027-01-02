import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Fragment, useState } from 'react'

import {
  ArrowRightIcon,
  ChevronRightIcon,
  CopyIcon,
  TrashIcon,
} from '@/components/icons'
import {
  Card,
  CardHead,
  PageHeader,
  Toggle,
} from '@/components/ui'
import { capabilityLabel } from '@/capabilities'
import { formatContext, strategyLabel } from '@/lib'
import {
  CooldownBadge,
  LiveClockProvider,
  RoundRobinBadge,
  TrafficBadge,
  targetTraffic,
} from '@/routing'
import { useStore } from '@/store'
import { useTheme } from '@/theme'

export const Route = createFileRoute('/routes/')({ component: SmartRouting })

const snippetText = `POST /v1/chat/completions
{
  "model": "fast",
  "messages": [...]
}
# fast -> gpt-4o-mini, then claude-sonnet-4-6`

function SmartRouting() {
  const { colors } = useTheme()
  const {
    routes,
    models,
    providers,
    workspaces,
    routeLive,
    scope,
    setScope,
    toggleRoute,
    removeRoute,
    notify,
  } = useStore()
  const navigate = useNavigate()
  const [showAll, setShowAll] = useState(false)
  const modelById = new Map(models.map((model) => [model.id, model]))
  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const workspaceById = new Map(workspaces.map((workspace) => [workspace.id, workspace]))

  const visible = scope === 'all' ? routes : routes.filter((route) => route.workspaceId === scope)
  const visibleRoutes = showAll ? visible : visible.slice(0, 10)

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(snippetText)
      notify('Example copied to clipboard')
    } catch {
      notify('Could not copy the example')
    }
  }

  return (
    <LiveClockProvider>
      <PageHeader title="Smart routing">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void navigate({ to: '/routes/new' })}
        >
          New route
        </button>
      </PageHeader>

      <Card className="route-howto">
        <div className="howto-text">
          <div className="card-title">How smart routing works</div>
          <p>
            Clients send the route name as <code>model</code>. The gateway walks the chain in
            order, skipping targets that fail the rules (capabilities, context) or are cooling
            down, and rewrites <code>model</code> to whichever target it picked. The same name
            can mean different chains in different workspaces.
          </p>
        </div>
        <div className="snippet-wrap">
          <pre className="snippet">
            <span className="tok-method">POST</span> /v1/chat/completions{'\n'}
            {'{'}
            {'\n  '}&quot;model&quot;: <span className="tok-str">&quot;fast&quot;</span>,{'  '}
            <span className="tok-com">// → gpt-4o-mini, then claude-sonnet-4-6</span>
            {'\n  '}&quot;messages&quot;: [...]{'\n'}
            {'}'}
          </pre>
          <button
            type="button"
            className="icon-btn"
            onClick={copySnippet}
            aria-label="Copy example"
          >
            <CopyIcon size={15} />
          </button>
        </div>
      </Card>

      <div className="toolbar">
        <div className="chips">
          <button
            type="button"
            className={`chip${scope === 'all' ? ' is-active' : ''}`}
            onClick={() => setScope('all')}
          >
            All workspaces
          </button>
          {workspaces.map((workspace) => (
            <button
              key={workspace.id}
              type="button"
              className={`chip${scope === workspace.id ? ' is-active' : ''}`}
              onClick={() => setScope(workspace.id)}
            >
              {workspace.name}
            </button>
          ))}
        </div>
      </div>

      <Card>
        <CardHead title="Routes" />
        <div className="route-list">
          {visible.length === 0 ? (
            <div className="empty-row">
              No routes in this workspace yet. Create a route or switch the workspace filter.
            </div>
          ) : null}
          {visibleRoutes.map((route) => {
            const workspace = workspaceById.get(route.workspaceId)
            const rules = route.rules
            const live = routeLive[route.id]
            const roundRobinNext =
              route.strategy === 'round_robin' ? (live?.roundRobinNext ?? null) : null
            const hasRules =
              rules.requireCapabilities.length > 0 ||
              rules.minContext > 0 ||
              Object.keys(rules.targetContext ?? {}).length > 0 ||
              Object.keys(rules.targetCooldown ?? {}).length > 0
            return (
              <div className={`route-row${route.enabled ? '' : ' is-disabled'}`} key={route.id}>
                <div className="route-head">
                  <button
                    type="button"
                    className="route-name route-open"
                    aria-label={`Edit route ${route.name}`}
                    onClick={() =>
                      void navigate({ to: '/routes/$routeId', params: { routeId: route.id } })
                    }
                  >
                    {route.name}
                  </button>
                  <span className="route-workspace">
                    {workspace?.isDefault ? 'Default' : workspace?.name}
                  </span>
                  <span className="route-strategy">{strategyLabel(route.strategy)}</span>
                  {roundRobinNext ? (
                    <RoundRobinBadge
                      next={roundRobinNext}
                      label={modelById.get(roundRobinNext)?.name ?? roundRobinNext}
                    />
                  ) : null}
                  <span className="route-req">
                    {route.requests24h.toLocaleString()} requests in 24h
                  </span>
                  <Toggle
                    checked={route.enabled}
                    onChange={() => void toggleRoute(route.id)}
                    label={`Toggle route ${route.name}`}
                  />
                  <button
                    type="button"
                    className="icon-btn route-edit"
                    aria-label={`Edit route ${route.name}`}
                    onClick={() =>
                      void navigate({ to: '/routes/$routeId', params: { routeId: route.id } })
                    }
                  >
                    <ChevronRightIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn is-danger route-delete"
                    aria-label={`Delete route ${route.name}`}
                    onClick={async () => {
                      if (await removeRoute(route.id)) {
                        notify(`Route “${route.name}” removed`)
                      }
                    }}
                  >
                    <TrashIcon size={15} />
                  </button>
                </div>

                <div className="route-chain">
                  {route.targets.length === 0 ? (
                    <span className="faint">No targets</span>
                  ) : null}
                  {route.targets.map((modelId, index) => {
                    const model = modelById.get(modelId)
                    const provider = model ? providerById.get(model.providerId) : undefined
                    const exposedHere =
                      model && workspace
                        ? workspace.enabledModels.includes(model.id) &&
                          workspace.enabledProviders.includes(model.providerId)
                        : false
                    const traffic = live ? targetTraffic(live, modelId) : undefined
                    return (
                      <Fragment key={modelId}>
                        {index > 0 ? <ArrowRightIcon size={12} className="route-arrow" /> : null}
                        <span className="route-step">
                          <i
                            className="dot"
                            style={{ background: provider?.color ?? colors.providerFallback }}
                          />
                          <span className="route-step-name">{model?.name ?? modelId}</span>
                          {rules.targetContext?.[modelId] > 0 ? (
                            <span className="route-note">
                              ≤ {formatContext(rules.targetContext[modelId])}
                            </span>
                          ) : null}
                          {rules.targetCooldown?.[modelId] !== undefined ? (
                            <span className="route-note">
                              {rules.targetCooldown[modelId] === 0
                                ? 'no cooldown'
                                : `${rules.targetCooldown[modelId]}s cooldown`}
                            </span>
                          ) : null}
                          {model && !exposedHere ? (
                            <span className="route-note">route-only</span>
                          ) : null}
                          {live?.cooldowns?.[modelId] ? (
                            <CooldownBadge expiresAt={live.cooldowns[modelId]} />
                          ) : null}
                          {traffic ? (
                            <TrafficBadge
                              served={traffic.served}
                              errors={traffic.errors}
                              compact
                            />
                          ) : null}
                        </span>
                      </Fragment>
                    )
                  })}
                </div>

                <div className="route-rules">
                  {hasRules ? (
                    <>
                      {rules.requireCapabilities.length > 0 ? (
                        <span>
                          requires{' '}
                          {rules.requireCapabilities.map((cap) => capabilityLabel(cap)).join(', ')}
                        </span>
                      ) : null}
                      {rules.minContext > 0 ? (
                        <span>≥ {formatContext(rules.minContext)} context</span>
                      ) : null}
                    </>
                  ) : (
                    <span>no rules</span>
                  )}
                  {route.cooldownSeconds > 0 ? (
                    <span>{route.cooldownSeconds}s cooldown</span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
        {visible.length > 10 ? (
          <div className="show-more-row">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? 'Show fewer' : `Show ${visible.length - 10} more`}
            </button>
          </div>
        ) : null}
      </Card>
    </LiveClockProvider>
  )
}
