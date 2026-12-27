import {
  MarkerType,
  useNodesState,
  type ReactFlowInstance,
} from '@xyflow/react'
import { useNavigate } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'

import {
  CheckIcon,
  ChevronDownIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '@/components/icons'
import {
  Card,
  InfoTip,
  PageHeader,
  Popover,
  type PopoverCloseReason,
} from '@/components/ui'
import { CAPABILITIES, capabilityLabel } from '@/capabilities'
import { formatContext, formatWhen, strategyLabel } from '@/lib'
import type { Model } from '@/mock'
import {
  LiveClockProvider,
  ROUTE_NODE_ID,
  RouteFlow,
  builderFanoutLayout,
  targetTraffic,
  type ModelNodeType,
  type PriorityEdgeType,
  type RouteNodeType,
  type RoutingEdge,
  type RoutingNode,
} from '@/routing'
import { useStore } from '@/store'
import {
  MAX_ROUTE_TARGETS,
  NAME_RE,
  draftFromRoute,
  effectiveContext,
  emptyRouteDraft,
  excludedByRules,
  invalidTargetCooldown,
  parseContext,
  validateRouteDraft,
  type RouteDraft,
} from './routeForm'

const fallbackModel = (id: string): Model => ({
  id,
  name: id,
  providerId: 'unknown',
  context: 0,
  inputPrice: 0,
  outputPrice: 0,
  cachedPrice: 0,
  capabilities: [],
  requests24h: 0,
  routedRequests24h: 0,
})

const isMacPlatform =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
const shortcutLabel = isMacPlatform ? '⌘K' : 'Ctrl K'

export function RouteBuilderPage({ routeId }: { routeId?: string }) {
  const navigate = useNavigate()
  const {
    models,
    providers,
    workspaces,
    routes,
    routeLive,
    routeAttempts,
    scope,
    status,
    addRoute,
    updateRoute,
    notify,
  } = useStore()

  const editing = routeId ? routes.find((route) => route.id === routeId) : undefined
  const initialWorkspaceId =
    scope !== 'all'
      ? scope
      : (workspaces.find((workspace) => workspace.isDefault)?.id ?? workspaces[0]?.id ?? '')

  const [draft, setDraft] = useState<RouteDraft>(() =>
    editing ? draftFromRoute(editing) : emptyRouteDraft(initialWorkspaceId),
  )
  const [loadedRouteId, setLoadedRouteId] = useState<string | null>(
    editing ? editing.id : null,
  )
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  const [paletteProvider, setPaletteProvider] = useState('all')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [capsOpen, setCapsOpen] = useState(false)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleBeforeEdit, setTitleBeforeEdit] = useState('')

  const pickerId = useId()
  const capsId = useId()
  const pickerSearchRef = useRef<HTMLInputElement>(null)
  const pickerReturnFocus = useRef<HTMLElement | null>(null)
  const addTargetButtonRef = useRef<HTMLButtonElement>(null)
  const capsTriggerRef = useRef<HTMLButtonElement>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const drawerRef = useRef<HTMLElement>(null)
  const canvasRef = useRef<HTMLDivElement>(null)

  const modelById = useMemo(
    () => new Map(models.map((model) => [model.id, model])),
    [models],
  )
  const providerById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers],
  )
  const workspaceById = useMemo(
    () => new Map(workspaces.map((workspace) => [workspace.id, workspace])),
    [workspaces],
  )

  useEffect(() => {
    if (routeId) {
      if (editing && loadedRouteId !== editing.id) {
        setDraft(draftFromRoute(editing))
        setLoadedRouteId(editing.id)
        setSelectedNodeId(null)
        setEditingTitle(false)
        setPickerOpen(false)
        setCapsOpen(false)
      }
      return
    }
    setLoadedRouteId(null)
  }, [routeId, editing?.id, loadedRouteId])

  useEffect(() => {
    if (routeId) return
    if (draft.workspaceId && workspaceById.has(draft.workspaceId)) return
    if (!initialWorkspaceId) return
    setDraft((current) =>
      current.workspaceId === initialWorkspaceId
        ? current
        : { ...current, workspaceId: initialWorkspaceId },
    )
  }, [routeId, draft.workspaceId, initialWorkspaceId, workspaceById])

  const openPicker = useCallback((trigger?: HTMLElement | null) => {
    const active = document.activeElement
    pickerReturnFocus.current =
      trigger ??
      (active instanceof HTMLElement && active !== document.body
        ? active
        : addTargetButtonRef.current)
    setPaletteQuery('')
    setPaletteProvider('all')
    setCapsOpen(false)
    setPickerOpen(true)
  }, [])

  const closePicker = useCallback(
    (reason: PopoverCloseReason | 'close' | 'select' = 'close') => {
      setPickerOpen(false)
      const target = pickerReturnFocus.current ?? addTargetButtonRef.current
      window.setTimeout(() => {
        if (reason === 'outside' && document.activeElement !== document.body) return
        target?.focus()
      }, 0)
    },
    [],
  )

  const closeCaps = useCallback((reason: PopoverCloseReason | 'close' = 'close') => {
    setCapsOpen(false)
    window.setTimeout(() => {
      if (reason === 'outside' && document.activeElement !== document.body) return
      capsTriggerRef.current?.focus()
    }, 0)
  }, [])

  const closeInspector = useCallback(() => {
    setSelectedNodeId(null)
    window.setTimeout(() => canvasRef.current?.focus(), 0)
  }, [])

  useEffect(() => {
    if (!pickerOpen) return
    const timer = window.setTimeout(() => {
      pickerSearchRef.current?.focus()
      pickerSearchRef.current?.select()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [pickerOpen])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      event.preventDefault()
      if (pickerOpen) {
        pickerSearchRef.current?.focus()
        pickerSearchRef.current?.select()
      } else {
        openPicker()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openPicker, pickerOpen])

  useEffect(() => {
    if (!selectedNodeId) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (
        pickerOpen ||
        capsOpen ||
        document.querySelector('.info-tip-pop') !== null
      ) {
        return
      }
      event.preventDefault()
      closeInspector()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedNodeId, pickerOpen, capsOpen, closeInspector])

  useEffect(() => {
    if (!selectedNodeId) return
    const timer = window.setTimeout(() => drawerRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [selectedNodeId])

  const workspace = workspaceById.get(draft.workspaceId)
  const live = editing ? routeLive[editing.id] : undefined
  const validation = validateRouteDraft(draft, routes, editing?.id)
  const minContextValue = parseContext(draft.minContext)
  const minContextForRules = Number.isNaN(minContextValue) ? 0 : minContextValue
  const atTargetLimit = draft.targets.length >= MAX_ROUTE_TARGETS

  const exposedHere = (modelId: string, providerId: string) =>
    Boolean(
      workspace?.enabledModels.includes(modelId) &&
        workspace.enabledProviders.includes(providerId),
    )

  const hasRouteOnlyTargets = draft.targets.some((modelId) => {
    const model = modelById.get(modelId)
    return model ? !exposedHere(model.id, model.providerId) : false
  })

  function addTarget(modelId: string) {
    if (!modelId) return
    setDraft((current) => {
      if (
        current.targets.includes(modelId) ||
        current.targets.length >= MAX_ROUTE_TARGETS
      ) {
        return current
      }
      return { ...current, targets: [...current.targets, modelId] }
    })
  }

  function addTargetFromPicker(modelId: string) {
    if (atTargetLimit) return
    addTarget(modelId)
    closePicker('select')
  }

  function removeTarget(modelId: string) {
    setDraft((current) => {
      const targetContexts = { ...current.targetContexts }
      delete targetContexts[modelId]
      const targetCooldowns = { ...current.targetCooldowns }
      delete targetCooldowns[modelId]
      return {
        ...current,
        targets: current.targets.filter((id) => id !== modelId),
        targetContexts,
        targetCooldowns,
      }
    })
    setSelectedNodeId((current) => (current === modelId ? null : current))
  }

  function moveTarget(index: number, delta: number) {
    setDraft((current) => {
      const target = index + delta
      if (target < 0 || target >= current.targets.length) return current
      const targets = [...current.targets]
      ;[targets[index], targets[target]] = [targets[target], targets[index]]
      return { ...current, targets }
    })
  }

  function toggleCapability(capability: string) {
    setDraft((current) => ({
      ...current,
      requiredCapabilities: current.requiredCapabilities.includes(capability)
        ? current.requiredCapabilities.filter((value) => value !== capability)
        : [...current.requiredCapabilities, capability],
    }))
  }

  function beginTitleEdit() {
    setTitleBeforeEdit(draft.name)
    setEditingTitle(true)
    window.setTimeout(() => {
      titleInputRef.current?.focus()
      titleInputRef.current?.select()
    }, 0)
  }

  function cancelTitleEdit() {
    setDraft((current) => ({ ...current, name: titleBeforeEdit }))
    setEditingTitle(false)
  }

  function changeWorkspace(workspaceId: string) {
    setDraft((current) => ({
      ...current,
      workspaceId,
      targets: [],
      targetContexts: {},
      targetCooldowns: {},
    }))
    setSelectedNodeId(null)
  }

  const [nodes, setNodes, onNodesChange] = useNodesState<RoutingNode>([])
  const flowRef = useRef<ReactFlowInstance<RoutingNode, RoutingEdge> | null>(null)

  const desiredNodes = useMemo<RoutingNode[]>(() => {
    const { routePosition, targetPositions } = builderFanoutLayout(draft.targets)
    const modelNames = Object.fromEntries(models.map((model) => [model.id, model.name]))
    const routeNode: RouteNodeType = {
      id: ROUTE_NODE_ID,
      type: 'route',
      position: routePosition,
      draggable: false,
      selectable: true,
      selected: selectedNodeId === ROUTE_NODE_ID,
      data: {
        name: draft.name.trim() || 'Untitled route',
        workspaceName: workspace?.name,
        strategy: draft.strategy,
        enabled: editing ? editing.enabled : true,
        live: editing ? live : undefined,
        targets: draft.targets,
        modelNames,
        cooldownSeconds: validation.cooldownSeconds,
        targetLimit: MAX_ROUTE_TARGETS,
        showTargetTraffic: false,
        onAddTarget: openPicker,
      },
    }

    const modelNodes = draft.targets.map<ModelNodeType>((modelId, index) => {
      const model = modelById.get(modelId) ?? fallbackModel(modelId)
      const provider = providerById.get(model.providerId)
      const capText = draft.targetContexts[modelId] ?? ''
      const cap = parseContext(capText)
      const cooldownText = draft.targetCooldowns[modelId] ?? ''
      const cooldownOverride =
        cooldownText.trim() !== '' && !invalidTargetCooldown(cooldownText)
          ? Number(cooldownText.trim())
          : undefined
      const targetLive = editing && live ? targetTraffic(live, modelId) : undefined
      return {
        id: modelId,
        type: 'model',
        position: targetPositions[modelId] ?? { x: 360, y: index * 132 },
        draggable: true,
        selectable: true,
        selected: selectedNodeId === modelId,
        data: {
          model,
          provider,
          builder: true,
          priority: index + 1,
          routeOnly: !exposedHere(model.id, model.providerId),
          excludedByRules: excludedByRules(
            model,
            draft.requiredCapabilities,
            minContextForRules,
            draft.targetContexts,
          ),
          contextCap: cap > 0 ? cap : 0,
          effectiveContext: effectiveContext(model, capText),
          cooldownOverride,
          routeCooldownSeconds: validation.cooldownSeconds,
          canMoveUp: index > 0,
          canMoveDown: index < draft.targets.length - 1,
          onMoveUp: () => moveTarget(index, -1),
          onMoveDown: () => moveTarget(index, 1),
          onRemove: () => removeTarget(modelId),
          cooldownUntil: live?.cooldowns?.[modelId],
          traffic: targetLive,
          trafficNote: targetLive ? '24h' : undefined,
        },
      }
    })

    return [routeNode, ...modelNodes]
    // Callbacks intentionally close over the current draft; every change
    // recomputes the node array from the draft source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draft,
    editing?.id,
    editing?.enabled,
    live,
    models,
    providers,
    workspace,
    selectedNodeId,
    modelById,
    providerById,
    minContextForRules,
    validation.cooldownSeconds,
    openPicker,
  ])

  useEffect(() => {
    setNodes(desiredNodes)
  }, [desiredNodes, setNodes])

  const desiredEdges = useMemo<RoutingEdge[]>(
    () =>
      draft.targets.map<PriorityEdgeType>((modelId, index) => ({
        id: `${ROUTE_NODE_ID}->${modelId}`,
        source: ROUTE_NODE_ID,
        target: modelId,
        type: 'priority',
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--border-strong)' },
        data: {
          priority: index + 1,
          coolingUntil: live?.cooldowns?.[modelId],
          highlighted: selectedNodeId === modelId || selectedNodeId === ROUTE_NODE_ID,
          dimmed: false,
        },
      })),
    [draft.targets, live, selectedNodeId],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void flowRef.current?.fitView({ padding: 0.22, duration: 150 })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [draft.targets.length, editing?.id])

  const paletteModels = useMemo(() => {
    const needle = paletteQuery.trim().toLowerCase()
    return models.filter((model) => {
      if (draft.targets.includes(model.id)) return false
      if (paletteProvider !== 'all' && model.providerId !== paletteProvider) return false
      if (needle.length === 0) return true
      const provider = providerById.get(model.providerId)
      return (
        model.name.toLowerCase().includes(needle) ||
        model.id.toLowerCase().includes(needle) ||
        (provider?.name.toLowerCase().includes(needle) ?? false)
      )
    })
  }, [models, draft.targets, paletteQuery, paletteProvider, providerById])

  const selectedTargetId =
    selectedNodeId &&
    selectedNodeId !== ROUTE_NODE_ID &&
    draft.targets.includes(selectedNodeId)
      ? selectedNodeId
      : null
  const selectedModel = selectedTargetId ? modelById.get(selectedTargetId) : undefined
  const selectedIndex = selectedTargetId ? draft.targets.indexOf(selectedTargetId) : -1
  const selectedCapInvalid =
    selectedTargetId !== null &&
    Number.isNaN(parseContext(draft.targetContexts[selectedTargetId] ?? ''))
  const selectedCooldownInvalid =
    selectedTargetId !== null &&
    invalidTargetCooldown(draft.targetCooldowns[selectedTargetId])
  const selectedAttempts =
    editing && selectedTargetId
      ? routeAttempts
          .filter(
            (attempt) =>
              attempt.routeId === editing.id && attempt.model === selectedTargetId,
          )
          .slice(0, 5)
      : []

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!validation.valid || saving) return
    setSaving(true)
    const payload = {
      name: validation.trimmedName,
      targets: draft.targets,
      strategy: draft.strategy,
      rules: validation.rules,
      cooldownSeconds: validation.cooldownSeconds,
    }
    if (editing) {
      const ok = await updateRoute(editing.id, payload)
      setSaving(false)
      if (!ok) return
      notify(`Route “${validation.trimmedName}” updated`)
    } else {
      const ok = await addRoute({ ...payload, workspaceId: draft.workspaceId })
      setSaving(false)
      if (!ok) return
      notify(
        `Route “${validation.trimmedName}” created with ${draft.targets.length} target${
          draft.targets.length === 1 ? '' : 's'
        }`,
      )
    }
    void navigate({ to: '/routes' })
  }

  if (routeId && status === 'loading' && !editing) {
    return (
      <>
        <PageHeader eyebrow="Routing" title="Loading route…" />
        <Card>
          <div className="empty-row">Loading the route from the gateway…</div>
        </Card>
      </>
    )
  }

  if (routeId && !editing) {
    return (
      <>
        <PageHeader
          eyebrow="Routing"
          title="Route not found"
          sub="The route may have been removed in another tab."
        >
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void navigate({ to: '/routes' })}
          >
            Back to smart routing
          </button>
        </PageHeader>
        <Card>
          <div className="empty-row">This route no longer exists.</div>
        </Card>
      </>
    )
  }

  const routeName = draft.name.trim() || 'Untitled route'
  const titleError = !NAME_RE.test(validation.trimmedName)
    ? 'Enter a route name using letters, numbers or . _ : / -.'
    : validation.duplicate
      ? 'That name is already used in this workspace.'
      : null
  const builderErrors: string[] = []
  if (draft.targets.length === 0) builderErrors.push('Add at least one target.')
  if (validation.tooManyTargets) {
    builderErrors.push(`Routes can have at most ${MAX_ROUTE_TARGETS} targets.`)
  }
  if (validation.targetLimitInvalid) {
    builderErrors.push('Context limits accept a number or a k/m suffix, e.g. 7k or 1m.')
  }

  return (
    <LiveClockProvider>
      <form className="builder-form" onSubmit={submit}>
        <header className="builder-topbar">
          <div className="builder-topbar-main">
            <span className="builder-breadcrumb">Routing</span>
            <span className="builder-breadcrumb-sep" aria-hidden="true">
              /
            </span>
            <div className="builder-title-wrap">
              {editingTitle ? (
                <input
                  ref={titleInputRef}
                  className="builder-title-input mono"
                  value={draft.name}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, name: event.target.value }))
                  }
                  onBlur={() => setEditingTitle(false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      setEditingTitle(false)
                    } else if (event.key === 'Escape') {
                      event.preventDefault()
                      cancelTitleEdit()
                    }
                  }}
                  aria-label="Route name"
                  aria-invalid={!NAME_RE.test(validation.trimmedName)}
                  placeholder="fast"
                  spellCheck={false}
                />
              ) : (
                <button
                  type="button"
                  className="builder-title-btn"
                  onClick={beginTitleEdit}
                  aria-label={`Rename route ${routeName}`}
                  title="Rename route"
                >
                  <span className="builder-title-text mono">{routeName}</span>
                  <PencilIcon size={13} />
                </button>
              )}
              {titleError ? (
                <span className="builder-inline-error" role="alert">
                  {titleError}
                </span>
              ) : null}
            </div>
            {editing ? (
              <span
                className="builder-workspace-badge"
                title="A route cannot move between workspaces."
              >
                <span className="builder-workspace-label">Workspace</span>
                <span>{workspace?.name ?? draft.workspaceId}</span>
                <InfoTip label="About route workspace">
                  A route cannot move between workspaces.
                </InfoTip>
              </span>
            ) : (
              <div className="builder-workspace-select">
                <label htmlFor="builder-workspace">Workspace</label>
                <select
                  id="builder-workspace"
                  className="input"
                  value={draft.workspaceId}
                  onChange={(event) => changeWorkspace(event.target.value)}
                >
                  {workspaces.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <InfoTip label="About route workspace">
                  A route belongs to one workspace. Changing it clears the draft targets
                  and context caps.
                </InfoTip>
              </div>
            )}
            <InfoTip label="About the route builder">
              A named chain of models. Requests try each target in order, skipping the
              ones in cooldown.
            </InfoTip>
          </div>
          <div className="builder-topbar-actions">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void navigate({ to: '/routes' })}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!validation.valid || saving}
            >
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create route'}
            </button>
          </div>
        </header>

        <section className="builder-settings-strip" aria-label="Route settings">
          <div className="builder-setting">
            <div className="builder-setting-label">
              <label htmlFor="builder-strategy">Strategy</label>
              <InfoTip label="About strategy">
                {draft.strategy === 'failover'
                  ? 'Always start at the top of the chain; move down when a target errors.'
                  : 'Rotate the starting point so traffic spreads across the chain.'}
              </InfoTip>
            </div>
            <select
              id="builder-strategy"
              className="input builder-setting-select"
              value={draft.strategy}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  strategy:
                    event.target.value === 'round_robin' ? 'round_robin' : 'failover',
                }))
              }
            >
              <option value="failover">Failover</option>
              <option value="round_robin">Round robin</option>
            </select>
          </div>

          <div className="builder-setting builder-setting-caps">
            <div className="builder-setting-label">
              <span>Rules</span>
              <InfoTip label="About route rules">
                Targets must have every selected capability; leave empty to allow any.
              </InfoTip>
            </div>
            <div className="builder-caps-control">
              <button
                ref={capsTriggerRef}
                type="button"
                className="btn btn-sm builder-popover-trigger"
                aria-haspopup="dialog"
                aria-expanded={capsOpen}
                aria-controls={capsId}
                onClick={() =>
                  setCapsOpen((value) => {
                    const next = !value
                    if (next) setPickerOpen(false)
                    return next
                  })
                }
              >
                {draft.requiredCapabilities.length === 0
                  ? 'Any'
                  : `${draft.requiredCapabilities.length} selected`}
                <ChevronDownIcon size={12} />
              </button>
              {draft.requiredCapabilities.length > 0 ? (
                <div className="builder-caps-chips">
                  {draft.requiredCapabilities.map((capability) => (
                    <span className="chip chip-static builder-cap-chip" key={capability}>
                      {capabilityLabel(capability)}
                      <button
                        type="button"
                        className="builder-chip-remove"
                        aria-label={`Remove ${capabilityLabel(capability)} filter`}
                        onClick={() => toggleCapability(capability)}
                      >
                        <XIcon size={10} />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <Popover
              id={capsId}
              open={capsOpen}
              onClose={closeCaps}
              triggerRef={capsTriggerRef}
              className="caps-popover"
              label="Route capabilities"
            >
              <div className="caps-popover-head">
                <span>Require capabilities</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close capabilities"
                  onClick={() => closeCaps('close')}
                >
                  <XIcon size={13} />
                </button>
              </div>
              <div className="chips chips-sm caps-popover-list">
                {CAPABILITIES.map((capability) => {
                  const active = draft.requiredCapabilities.includes(capability)
                  return (
                    <button
                      key={capability}
                      type="button"
                      className={`chip${active ? ' is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleCapability(capability)}
                    >
                      {active ? <CheckIcon size={11} /> : null}
                      {capabilityLabel(capability)}
                    </button>
                  )
                })}
              </div>
              {draft.requiredCapabilities.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost caps-clear"
                  onClick={() =>
                    setDraft((current) => ({ ...current, requiredCapabilities: [] }))
                  }
                >
                  Clear filters
                </button>
              ) : null}
            </Popover>
          </div>

          <div className="builder-setting">
            <div className="builder-setting-label">
              <label htmlFor="builder-min-context">Minimum context</label>
              <InfoTip label="About minimum context">
                0 = no minimum · k/m allowed, e.g. 32k.
              </InfoTip>
            </div>
            <input
              id="builder-min-context"
              className="input mono builder-setting-input"
              inputMode="numeric"
              placeholder="0"
              value={draft.minContext}
              aria-invalid={validation.minContextInvalid}
              aria-describedby={
                validation.minContextInvalid ? 'builder-min-context-error' : undefined
              }
              onChange={(event) =>
                setDraft((current) => ({ ...current, minContext: event.target.value }))
              }
            />
            {validation.minContextInvalid ? (
              <span id="builder-min-context-error" className="builder-inline-error" role="alert">
                Minimum context accepts a number or a k/m suffix.
              </span>
            ) : null}
          </div>

          <div className="builder-setting">
            <div className="builder-setting-label">
              <label htmlFor="builder-cooldown">Cooldown · seconds</label>
              <InfoTip label="About cooldown">
                Skip a target that just failed for this many seconds.
              </InfoTip>
            </div>
            <input
              id="builder-cooldown"
              className="input mono builder-setting-input"
              inputMode="numeric"
              placeholder="60"
              value={draft.cooldown}
              aria-invalid={validation.cooldownInvalid}
              aria-describedby={
                validation.cooldownInvalid ? 'builder-cooldown-error' : undefined
              }
              onChange={(event) =>
                setDraft((current) => ({ ...current, cooldown: event.target.value }))
              }
            />
            {validation.cooldownInvalid ? (
              <span id="builder-cooldown-error" className="builder-inline-error" role="alert">
                Cooldown accepts a whole number of seconds.
              </span>
            ) : null}
          </div>
        </section>

        {builderErrors.length > 0 ? (
          <ul className="builder-errors" role="alert">
            {builderErrors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : null}

        <section className="builder-canvas-wrap">
          <div className="builder-canvas" ref={canvasRef} tabIndex={-1}>
            <div className="builder-canvas-toolbar">
              <button
                ref={addTargetButtonRef}
                type="button"
                className="btn btn-sm btn-primary builder-add-target"
                onClick={() => {
                  if (pickerOpen) {
                    closePicker('close')
                  } else {
                    openPicker(addTargetButtonRef.current)
                  }
                }}
                aria-haspopup="dialog"
                aria-expanded={pickerOpen}
                aria-controls={pickerId}
              >
                <PlusIcon size={14} />
                Add target
                <kbd className="builder-kbd">{shortcutLabel}</kbd>
              </button>
              {draft.targets.length > 0 ? (
                <span className="builder-canvas-hint">
                  Drag target nodes to reorder priority
                </span>
              ) : null}
              {hasRouteOnlyTargets ? (
                <span className="builder-canvas-hint">
                  <InfoTip label="About route-only targets">
                    Targets marked route-only are not enabled in this workspace, so
                    clients cannot call them directly — the route still reaches them.
                  </InfoTip>
                  route-only targets
                </span>
              ) : null}
            </div>

            <RouteFlow
              nodes={nodes}
              edges={desiredEdges}
              onNodesChange={onNodesChange}
              onInit={(instance) => {
                flowRef.current = instance
              }}
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
              onNodeDragStop={(_, node) => {
                if (node.id === ROUTE_NODE_ID || !draft.targets.includes(node.id)) return
                const current = flowRef.current?.getNodes() ?? nodes
                const yById = new Map(
                  current.map((item) => [
                    item.id,
                    item.id === node.id ? node.position.y : item.position.y,
                  ]),
                )
                setDraft((state) => {
                  const ordered = [...state.targets].sort((a, b) => {
                    const delta = (yById.get(a) ?? 0) - (yById.get(b) ?? 0)
                    if (delta !== 0) return delta
                    return state.targets.indexOf(a) - state.targets.indexOf(b)
                  })
                  const changed = ordered.some((id, index) => id !== state.targets[index])
                  return changed ? { ...state, targets: ordered } : state
                })
              }}
              deleteKeyCode={null}
              nodesConnectable={false}
              elementsSelectable
              fitView
            />

            {draft.targets.length === 0 ? (
              <div className="builder-canvas-empty" aria-hidden="true">
                <div className="builder-canvas-empty-card">
                  <PlusIcon size={18} />
                  <span>No targets yet</span>
                  <small>Use Add target or press {shortcutLabel} to add a model.</small>
                </div>
              </div>
            ) : null}

            <Popover
              id={pickerId}
              open={pickerOpen}
              onClose={closePicker}
              triggerRef={addTargetButtonRef}
              className="model-picker-popover"
              label="Add target model"
            >
              <div className="model-picker-head">
                <div className="model-picker-title">Add target</div>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Close model picker"
                  onClick={() => closePicker('close')}
                >
                  <XIcon size={14} />
                </button>
              </div>
              <div className="palette-filters">
                <div className="search">
                  <SearchIcon size={13} />
                  <input
                    ref={pickerSearchRef}
                    className="input"
                    value={paletteQuery}
                    onChange={(event) => setPaletteQuery(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        if (!atTargetLimit && paletteModels[0]) {
                          addTargetFromPicker(paletteModels[0].id)
                        }
                      } else if (event.key === 'ArrowDown') {
                        event.preventDefault()
                        const first =
                          document.querySelector<HTMLButtonElement>(
                            '.model-picker-popover .palette-item .btn:not(:disabled)',
                          )
                        first?.focus()
                      }
                    }}
                    placeholder="Search models…"
                    aria-label="Search models to add"
                  />
                </div>
                <select
                  className="input"
                  value={paletteProvider}
                  onChange={(event) => setPaletteProvider(event.target.value)}
                  aria-label="Filter models by provider"
                >
                  <option value="all">All providers</option>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.name}
                    </option>
                  ))}
                </select>
              </div>
              {atTargetLimit ? (
                <p className="palette-empty" role="status">
                  Target limit reached. Remove a target before adding another.
                </p>
              ) : null}
              <div className="palette-list">
                {paletteModels.length === 0 && !atTargetLimit ? (
                  <p className="palette-empty">
                    {models.length === 0
                      ? 'No catalog models yet.'
                      : 'No available models match this filter.'}
                  </p>
                ) : null}
                {paletteModels.map((model) => {
                  const provider = providerById.get(model.providerId)
                  const exposed = exposedHere(model.id, model.providerId)
                  return (
                    <div
                      key={model.id}
                      className="palette-item"
                      data-picker-model={model.id}
                    >
                      <span
                        className="dot"
                        style={{ background: provider?.color ?? 'var(--text-muted)' }}
                      />
                      <div className="palette-item-text">
                        <span className="palette-item-name">{model.name}</span>
                        {model.name !== model.id ? (
                          <span className="palette-item-id mono">{model.id}</span>
                        ) : null}
                        <span className="palette-item-meta">
                          {provider?.name ?? model.providerId}
                          {!exposed ? ' · route-only' : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost nodrag"
                        disabled={atTargetLimit}
                        onClick={() => addTargetFromPicker(model.id)}
                      >
                        Add
                      </button>
                    </div>
                  )
                })}
              </div>
              <div className="model-picker-foot">
                Press Enter to add the first match · Esc to close
              </div>
            </Popover>

            {selectedNodeId &&
            (selectedTargetId || selectedNodeId === ROUTE_NODE_ID) ? (
              <aside
                ref={drawerRef}
                className="builder-inspector-drawer nodrag nopan"
                tabIndex={-1}
                aria-label={selectedTargetId ? 'Target inspector' : 'Route summary'}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
                onWheel={(event) => event.stopPropagation()}
              >
                <div className="builder-inspector-head">
                  <span className="builder-panel-title">Inspector</span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Close inspector"
                    onClick={closeInspector}
                  >
                    <XIcon size={14} />
                  </button>
                </div>
                {selectedTargetId && selectedModel ? (
                  <div className="inspector-card">
                    <div className="inspector-head">
                      <span
                        className="dot"
                        style={{
                          background:
                            providerById.get(selectedModel.providerId)?.color ??
                            'var(--text-muted)',
                        }}
                      />
                      <div>
                        <div className="inspector-name">{selectedModel.name}</div>
                        {selectedModel.name !== selectedModel.id ? (
                          <div className="inspector-id mono">{selectedModel.id}</div>
                        ) : null}
                      </div>
                      <span className="model-node-priority">{selectedIndex + 1}</span>
                    </div>
                    <div className="inspector-meta">
                      <span>
                        {providerById.get(selectedModel.providerId)?.name ??
                          selectedModel.providerId}
                      </span>
                      <span>Catalog {formatContext(selectedModel.context)}</span>
                      <span>
                        Effective{' '}
                        {formatContext(
                          effectiveContext(
                            selectedModel,
                            draft.targetContexts[selectedTargetId] ?? '',
                          ),
                        )}
                      </span>
                    </div>
                    {selectedModel.capabilities.length > 0 ? (
                      <div className="inspector-caps">
                        {selectedModel.capabilities.map((capability) => (
                          <span className="cap" key={capability}>
                            {capabilityLabel(capability)}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {!exposedHere(selectedModel.id, selectedModel.providerId) ? (
                      <span className="route-note">route-only in this workspace</span>
                    ) : null}
                    {excludedByRules(
                      selectedModel,
                      draft.requiredCapabilities,
                      minContextForRules,
                      draft.targetContexts,
                    ) ? (
                      <span className="route-note is-warning">excluded by rules</span>
                    ) : null}
                    {selectedAttempts.length > 0 ? (
                      <div className="inspector-errors">
                        <div className="inspector-errors-title">Recent provider errors</div>
                        <ul className="inspector-error-list">
                          {selectedAttempts.map((attempt) => (
                            <li className="inspector-error" key={attempt.id}>
                              <div className="inspector-error-head">
                                <span className="inspector-error-provider">
                                  {providerById.get(attempt.providerId)?.name ??
                                    attempt.providerId}
                                </span>
                                <span className="inspector-error-status">
                                  {attempt.status === 0
                                    ? 'network'
                                    : `HTTP ${attempt.status}`}
                                </span>
                                <span className="inspector-error-time">
                                  {formatWhen(attempt.time)}
                                </span>
                              </div>
                              <div className="inspector-error-message">
                                {attempt.error.length > 180
                                  ? `${attempt.error.slice(0, 180)}…`
                                  : attempt.error}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <div className="field builder-inspector-field">
                      <div className="builder-setting-label">
                        <label className="field-label" htmlFor="builder-context-cap">
                          Context cap
                        </label>
                        <InfoTip label="About context cap">
                          Blank uses the model's catalog window. Covers prompt, tools and
                          reserved output.
                        </InfoTip>
                      </div>
                      <input
                        id="builder-context-cap"
                        className="input mono"
                        inputMode="numeric"
                        value={draft.targetContexts[selectedTargetId] ?? ''}
                        placeholder={
                          selectedModel.context > 0
                            ? formatContext(selectedModel.context)
                            : 'auto'
                        }
                        aria-label={`Context cap for ${selectedModel.name}`}
                        aria-invalid={selectedCapInvalid}
                        aria-describedby={
                          selectedCapInvalid ? 'builder-context-cap-error' : undefined
                        }
                        onChange={(event) => {
                          const value = event.target.value
                          setDraft((current) => ({
                            ...current,
                            targetContexts: {
                              ...current.targetContexts,
                              [selectedTargetId]: value,
                            },
                          }))
                        }}
                      />
                      {selectedCapInvalid ? (
                        <span
                          id="builder-context-cap-error"
                          className="field-hint is-danger"
                          role="alert"
                        >
                          Context limits accept a number or a k/m suffix, e.g. 7k or 1m.
                        </span>
                      ) : null}
                    </div>
                    <div className="field builder-inspector-field">
                      <div className="builder-setting-label">
                        <label className="field-label" htmlFor="builder-cooldown-override">
                          Cooldown override
                        </label>
                        <InfoTip label="About cooldown override">
                          Blank inherits the route cooldown. 0 disables cooldown for this
                          target. A positive value overrides the route cooldown in seconds.
                        </InfoTip>
                      </div>
                      <input
                        id="builder-cooldown-override"
                        className="input mono"
                        inputMode="numeric"
                        value={draft.targetCooldowns[selectedTargetId] ?? ''}
                        placeholder={
                          validation.cooldownSeconds > 0
                            ? `Inherit (${validation.cooldownSeconds}s)`
                            : 'Inherit (no cooldown)'
                        }
                        aria-label={`Cooldown override for ${selectedModel.name}`}
                        aria-invalid={selectedCooldownInvalid}
                        aria-describedby={
                          selectedCooldownInvalid ? 'builder-cooldown-override-error' : undefined
                        }
                        onChange={(event) => {
                          const value = event.target.value
                          setDraft((current) => ({
                            ...current,
                            targetCooldowns: {
                              ...current.targetCooldowns,
                              [selectedTargetId]: value,
                            },
                          }))
                        }}
                      />
                      {selectedCooldownInvalid ? (
                        <span
                          id="builder-cooldown-override-error"
                          className="field-hint is-danger"
                          role="alert"
                        >
                          Cooldown overrides accept a whole number of seconds from 0 to 86400.
                        </span>
                      ) : null}
                    </div>
                    <div className="inspector-actions">
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={selectedIndex <= 0}
                        onClick={() => moveTarget(selectedIndex, -1)}
                      >
                        ↑ Move up
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        disabled={selectedIndex >= draft.targets.length - 1}
                        onClick={() => moveTarget(selectedIndex, 1)}
                      >
                        ↓ Move down
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => removeTarget(selectedTargetId)}
                      >
                        Remove target
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="inspector-card">
                    <div className="inspector-name">{routeName}</div>
                    <div className="inspector-meta">
                      <span>{workspace?.name ?? draft.workspaceId}</span>
                      <span>{strategyLabel(draft.strategy)}</span>
                      <span>
                        {draft.targets.length} of {MAX_ROUTE_TARGETS} targets
                      </span>
                    </div>
                    <p className="field-hint">
                      Select a target node to edit its context cap, priority or remove it.
                    </p>
                  </div>
                )}
              </aside>
            ) : null}
          </div>
          <div className="builder-canvas-foot">
            <span>
              {draft.targets.length} of {MAX_ROUTE_TARGETS} targets ·{' '}
              {atTargetLimit
                ? 'target limit reached'
                : 'drag target nodes to reorder priority'}
            </span>
            {draft.targets.length === 0 ? (
              <span>Add a target to start building the chain.</span>
            ) : null}
          </div>
        </section>
      </form>
    </LiveClockProvider>
  )
}
