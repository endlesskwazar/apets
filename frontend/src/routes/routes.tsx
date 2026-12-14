import { createFileRoute } from '@tanstack/react-router'
import { Fragment, useEffect, useState, type FormEvent } from 'react'

import { ArrowRightIcon, CopyIcon, PencilIcon, PlusIcon, TrashIcon } from '@/components/icons'
import {
  Card,
  CardHead,
  Field,
  Modal,
  PageHeader,
  Pill,
  Toggle,
} from '@/components/ui'
import { CAPABILITIES, capabilityLabel } from '@/capabilities'
import type { RouteStrategy, SmartRoute } from '@/mock'
import { useStore } from '@/store'
import { useTheme } from '@/theme'

export const Route = createFileRoute('/routes')({ component: SmartRouting })

const snippetText = `POST /v1/chat/completions
{
  "model": "fast",
  "messages": [...]
}
# fast -> gpt-4o-mini, then claude-sonnet-4-6`

const strategyLabel = (strategy: RouteStrategy) =>
  strategy === 'round_robin' ? 'Round robin' : 'Failover'

const formatContext = (value: number) =>
  value <= 0
    ? '—'
    : value >= 1_000_000
      ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
      : `${Math.round(value / 1000)}K`

const CONTEXT_RE = /^(\d+(?:\.\d+)?)\s*([km])?$/i

// parseContext accepts "7k", "131K", "1m", "8192" or blank. Blank is 0 and
// invalid text is NaN, so the form can refuse to save it.
function parseContext(value: string): number {
  const text = value.trim().replace(/[_,]/g, '')
  if (text === '') return 0
  const match = CONTEXT_RE.exec(text)
  if (!match) return Number.NaN
  const unit = match[2]?.toLowerCase()
  const scale = unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1

  return Math.round(Number(match[1]) * scale)
}

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/

function RouteModal({
  route,
  initialWorkspaceId,
  onClose,
}: {
  route: SmartRoute | 'new' | null
  initialWorkspaceId: string
  onClose: () => void
}) {
  const {
    models,
    providers,
    workspaces,
    routes,
    addRoute,
    updateRoute,
    notify,
  } = useStore()
  const editing = route !== null && route !== 'new' ? route : null
  const open = route !== null

  const [name, setName] = useState('')
  const [workspaceId, setWorkspaceId] = useState(initialWorkspaceId)
  const [targets, setTargets] = useState<string[]>([])
  const [strategy, setStrategy] = useState<RouteStrategy>('failover')
  const [requiredCapabilities, setRequiredCapabilities] = useState<string[]>([])
  const [minContext, setMinContext] = useState('0')
  const [targetContexts, setTargetContexts] = useState<Record<string, string>>({})
  const [cooldown, setCooldown] = useState('60')
  const [candidate, setCandidate] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setSaving(false)
    setCandidate('')
    if (editing) {
      setName(editing.name)
      setWorkspaceId(editing.workspaceId)
      setTargets(editing.targets)
      setStrategy(editing.strategy)
      setRequiredCapabilities(editing.rules.requireCapabilities)
      setMinContext(String(editing.rules.minContext))
      setTargetContexts(
        Object.fromEntries(
          Object.entries(editing.rules.targetContext ?? {}).map(([id, value]) => [
            id,
            String(value),
          ]),
        ),
      )
      setCooldown(String(editing.cooldownSeconds))
      return
    }
    setName('')
    setWorkspaceId(initialWorkspaceId)
    setTargets([])
    setStrategy('failover')
    setRequiredCapabilities([])
    setMinContext('0')
    setTargetContexts({})
    setCooldown('60')
    // Reset only when the dialog opens, not on every store refresh.
  }, [open, editing?.id])

  const modelById = new Map(models.map((model) => [model.id, model]))
  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const workspace = workspaces.find((item) => item.id === workspaceId)

  // Workspace enablement controls what is exposed directly by model id; a
  // smart route is its own access path and may target any catalog model.
  const exposedHere = (modelId: string, providerId: string) =>
    Boolean(
      workspace?.enabledModels.includes(modelId) &&
        workspace.enabledProviders.includes(providerId),
    )

  const available = models.filter((model) => !targets.includes(model.id))
  const effectiveCandidate = available.some((model) => model.id === candidate)
    ? candidate
    : (available[0]?.id ?? '')
  const hasRouteOnlyTargets = targets.some((modelId) => {
    const model = modelById.get(modelId)
    return model ? !exposedHere(model.id, model.providerId) : false
  })

  const minContextValue = parseContext(minContext)
  const effectiveWindow = (modelId: string) => {
    const model = modelById.get(modelId)
    if (!model) return 0
    const cap = parseContext(targetContexts[modelId] ?? '')
    if (!(cap > 0)) return model.context
    if (model.context <= 0) return cap
    return Math.min(model.context, cap)
  }
  // Mirrors the proxy's static filters: a target that fails them never serves,
  // so its cap and context must not shape the route's advertised metadata.
  const excludedByRules = (modelId: string) => {
    const model = modelById.get(modelId)
    if (!model) return false
    if (requiredCapabilities.some((capability) => !model.capabilities.includes(capability))) {
      return true
    }
    return minContextValue > 0 && effectiveWindow(modelId) < minContextValue
  }

  const trimmed = name.trim()
  const duplicate = routes.some(
    (item) => item.name === trimmed && item.workspaceId === workspaceId && item.id !== editing?.id,
  )
  const targetLimitInvalid = targets.some((modelId) =>
    Number.isNaN(parseContext(targetContexts[modelId] ?? '')),
  )
  const minContextInvalid = Number.isNaN(parseContext(minContext))
  const valid =
    NAME_RE.test(trimmed) &&
    targets.length > 0 &&
    !duplicate &&
    !targetLimitInvalid &&
    !minContextInvalid

  function addTarget(modelId: string) {
    if (!modelId || targets.includes(modelId)) return
    setTargets((current) => [...current, modelId])
    setCandidate('')
  }

  function moveTarget(index: number, delta: number) {
    setTargets((current) => {
      const next = [...current]
      const target = index + delta
      if (target < 0 || target >= next.length) return current
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  function toggleCapability(capability: string) {
    setRequiredCapabilities((current) =>
      current.includes(capability)
        ? current.filter((value) => value !== capability)
        : [...current, capability],
    )
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    setSaving(true)
    const targetContext: Record<string, number> = {}
    for (const modelId of targets) {
      const value = parseContext(targetContexts[modelId] ?? '')
      if (value > 0) {
        targetContext[modelId] = value
      }
    }
    const patch = {
      name: trimmed,
      targets,
      strategy,
      rules: {
        requireCapabilities: requiredCapabilities,
        minContext: parseContext(minContext),
        targetContext,
      },
      cooldownSeconds: Number(cooldown) || 0,
    }
    if (editing) {
      const ok = await updateRoute(editing.id, patch)
      setSaving(false)
      if (!ok) return
      notify(`Route “${trimmed}” updated`)
    } else {
      const ok = await addRoute({ ...patch, workspaceId })
      setSaving(false)
      if (!ok) return
      notify(`Route “${trimmed}” created with ${targets.length} target${targets.length === 1 ? '' : 's'}`)
    }
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : 'New smart route'}
      sub="A named chain of models. Requests try each target in order, skipping the ones in cooldown."
    >
      <form onSubmit={submit}>
        <Field
          label="Workspace"
          hint={editing ? 'A route cannot move between workspaces.' : undefined}
        >
          <select
            className="input"
            value={workspaceId}
            disabled={Boolean(editing)}
            onChange={(event) => {
              setWorkspaceId(event.target.value)
              setTargets([])
              setCandidate('')
            }}
          >
            {workspaces.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="Name"
          hint={
            duplicate
              ? 'A route with this name already exists in that workspace.'
              : 'What clients send as “model”, e.g. fast.'
          }
        >
          <input
            className="input mono"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="fast"
            autoFocus
            spellCheck={false}
          />
        </Field>

        <div className="field">
          <span className="field-label">Chain</span>
          {targets.length === 0 ? (
            <p className="field-hint">Add at least one target below.</p>
          ) : (
            <ol className="target-list">
              {targets.map((modelId, index) => {
                const model = modelById.get(modelId)
                const provider = model ? providerById.get(model.providerId) : undefined
                return (
                  <li className="target-row" key={modelId}>
                    <span className="target-index">{index + 1}</span>
                    <span
                      className="dot"
                      style={{ background: provider?.color ?? 'var(--text-muted)' }}
                    />
                    <span className="target-name">{model?.name ?? modelId}</span>
                    <span className="target-provider">{provider?.name ?? 'unknown'}</span>
                    {model && !exposedHere(model.id, model.providerId) ? (
                      <span className="route-note">route-only</span>
                    ) : null}
                    {excludedByRules(modelId) ? (
                      <span className="route-note is-warning">excluded by rules</span>
                    ) : null}
                    <span className="target-limit">
                      <input
                        className="input mono"
                        inputMode="numeric"
                        value={targetContexts[modelId] ?? ''}
                        placeholder={model && model.context > 0 ? formatContext(model.context) : 'auto'}
                        title="Context limit for this route (prompt + tools + reserved output); blank uses the model's catalog window"
                        aria-label={`Context cap for ${model?.name ?? modelId}`}
                        onChange={(event) =>
                          setTargetContexts((current) => ({
                            ...current,
                            [modelId]: event.target.value,
                          }))
                        }
                      />
                    </span>
                    <span className="target-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Move up"
                        disabled={index === 0}
                        onClick={() => moveTarget(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Move down"
                        disabled={index === targets.length - 1}
                        onClick={() => moveTarget(index, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="icon-btn is-danger"
                        aria-label="Remove target"
                        onClick={() => {
                          setTargets((current) => current.filter((id) => id !== modelId))
                          setTargetContexts((current) => {
                            const next = { ...current }
                            delete next[modelId]
                            return next
                          })
                        }}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
          <div className="target-add">
            <select
              className="input"
              value={effectiveCandidate}
              onChange={(event) => setCandidate(event.target.value)}
              disabled={available.length === 0}
            >
              {available.length === 0 ? (
                <option value="">No more models</option>
              ) : null}
              {available.map((model) => {
                const provider = providerById.get(model.providerId)
                const exposed = exposedHere(model.id, model.providerId)
                return (
                  <option key={model.id} value={model.id}>
                    {provider?.name ?? model.providerId} · {model.name}
                    {exposed ? '' : ' (route-only)'}
                  </option>
                )
              })}
            </select>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => addTarget(effectiveCandidate)}
              disabled={!effectiveCandidate}
            >
              Add target
            </button>
          </div>
          {targetLimitInvalid ? (
            <span className="field-hint is-danger">
              Context limits accept a number or a k/m suffix, e.g. 7k or 1m.
            </span>
          ) : (
            <span className="field-hint">
              Context limit covers prompt, tools and reserved output; blank uses the model&apos;s
              window.
            </span>
          )}
          {hasRouteOnlyTargets ? (
            <span className="field-hint">
              Targets marked route-only are not enabled in this workspace, so clients cannot
              call them directly — the route still reaches them.
            </span>
          ) : null}
        </div>

        <Field
          label="Strategy"
          hint={
            strategy === 'failover'
              ? 'Always start at the top of the chain; move down when a target errors.'
              : 'Rotate the starting point so traffic spreads across the chain.'
          }
        >
          <select
            className="input"
            value={strategy}
            onChange={(event) =>
              setStrategy(event.target.value === 'round_robin' ? 'round_robin' : 'failover')
            }
          >
            <option value="failover">Failover — first target that answers</option>
            <option value="round_robin">Round robin — spread the load</option>
          </select>
        </Field>

        <div className="field">
          <span className="field-label">Rules</span>
          <div className="chips chips-sm">
            {CAPABILITIES.map((capability) => (
              <button
                key={capability}
                type="button"
                className={`chip${requiredCapabilities.includes(capability) ? ' is-active' : ''}`}
                onClick={() => toggleCapability(capability)}
              >
                {capabilityLabel(capability)}
              </button>
            ))}
          </div>
          <span className="field-hint">
            Targets must have every selected capability; leave empty to allow any.
          </span>
        </div>

        <div className="field-row">
          <Field label="Minimum context" hint="0 = no minimum · k/m allowed">
            <input
              className="input mono"
              inputMode="numeric"
              value={minContext}
              onChange={(event) => setMinContext(event.target.value)}
            />
          </Field>
          <Field label="Cooldown · seconds" hint="Skip a target that just failed">
            <input
              className="input mono"
              inputMode="numeric"
              value={cooldown}
              onChange={(event) => setCooldown(event.target.value)}
            />
          </Field>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid || saving}>
            {editing ? 'Save changes' : 'Create route'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function SmartRouting() {
  const { colors } = useTheme()
  const { routes, models, providers, workspaces, scope, setScope, toggleRoute, removeRoute, notify } =
    useStore()
  const [editing, setEditing] = useState<SmartRoute | 'new' | null>(null)
  const modelById = new Map(models.map((model) => [model.id, model]))
  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const workspaceById = new Map(workspaces.map((workspace) => [workspace.id, workspace]))

  const visible = scope === 'all' ? routes : routes.filter((route) => route.workspaceId === scope)
  const initialWorkspaceId =
    scope !== 'all'
      ? scope
      : (workspaces.find((workspace) => workspace.isDefault)?.id ?? workspaces[0]?.id ?? '')

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(snippetText)
      notify('Example copied to clipboard')
    } catch {
      notify('Could not copy the example')
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Routing"
        title="Smart routing"
        sub="Named chains of models, per workspace. Clients keep sending one name; the gateway fails over, applies rules and parks targets that just failed."
      >
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          <PlusIcon size={15} />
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
        <CardHead
          title="Routes"
          sub={`${visible.length} of ${routes.length} routes · ${
            scope === 'all' ? 'all workspaces' : workspaceById.get(scope)?.name
          }`}
        />
        <div className="route-list">
          {visible.length === 0 ? (
            <div className="empty-row">
              No routes in this workspace yet. Create one, or switch the filter above.
            </div>
          ) : null}
          {visible.map((route) => {
            const workspace = workspaceById.get(route.workspaceId)
            const rules = route.rules
            const hasRules =
              rules.requireCapabilities.length > 0 ||
              rules.minContext > 0 ||
              Object.keys(rules.targetContext ?? {}).length > 0
            return (
              <div className={`route-row${route.enabled ? '' : ' is-disabled'}`} key={route.id}>
                <div className="route-head">
                  <span className="route-name">{route.name}</span>
                  <Pill tone="neutral">{workspace?.isDefault ? 'Default' : workspace?.name}</Pill>
                  <Pill tone={route.strategy === 'round_robin' ? 'violet' : 'blue'}>
                    {strategyLabel(route.strategy)}
                  </Pill>
                  <span className="route-req">{route.requests24h.toLocaleString()} req · 24h</span>
                  <Toggle
                    checked={route.enabled}
                    onChange={() => void toggleRoute(route.id)}
                    label={`Toggle route ${route.name}`}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Edit route ${route.name}`}
                    onClick={() => setEditing(route)}
                  >
                    <PencilIcon size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn is-danger"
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
                          {model && !exposedHere ? (
                            <span className="route-note">route-only</span>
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
      </Card>

      <RouteModal
        route={editing}
        initialWorkspaceId={initialWorkspaceId}
        onClose={() => setEditing(null)}
      />
    </>
  )
}
