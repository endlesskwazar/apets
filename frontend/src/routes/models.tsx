import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'

import { PencilIcon, PlusIcon, SearchIcon } from '@/components/icons'
import {
  Card,
  CardHead,
  Field,
  Modal,
  PageHeader,
  Pill,
  WorkspaceChecks,
  WorkspacePills,
} from '@/components/ui'
import type { UpstreamModel } from '@/api'
import { workspacesRoutingModel } from '@/access'
import { CAPABILITIES, capabilityLabel, orderedCapabilities } from '@/capabilities'
import type { Model } from '@/mock'
import { ModelTopologyView } from '@/routing/ModelTopology'
import { useStore } from '@/store'
import { useTheme } from '@/theme'

/**
 * ``?provider=<id>`` filters the catalog, which is how the Providers page links
 * here. Absent means "All"; an unknown id (e.g. a provider deleted elsewhere)
 * falls back to "All" rather than showing an empty table.
 */
type ModelsSearch = {
  provider?: string
  view?: 'table' | 'topology'
  workspace?: string
}

export const Route = createFileRoute('/models')({
  validateSearch: (search: Record<string, unknown>): ModelsSearch => ({
    provider:
      typeof search.provider === 'string' && search.provider.length > 0
        ? search.provider
        : undefined,
    view: search.view === 'topology' ? 'topology' : undefined,
    workspace:
      typeof search.workspace === 'string' && search.workspace.length > 0
        ? search.workspace
        : undefined,
  }),
  component: Models,
})

const formatContext = (value: number) =>
  value <= 0
    ? '—'
    : value >= 1_000_000
      ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
      : `${Math.round(value / 1000)}K`

/**
 * Cached input is often a fraction of a cent per 1M tokens ($0.006), so prices
 * under a cent keep a third decimal instead of rounding to $0.01.
 */
const money = (value: number) => `$${value >= 0.01 ? value.toFixed(2) : value.toFixed(3)}`

const formatPrice = (value: number) => (value === 0 ? '—' : money(value))

/** USD per 1M tokens, when the provider reports them. */
const upstreamPrice = (model: UpstreamModel) =>
  [
    model.inputPrice > 0 ? `${money(model.inputPrice)} in` : '',
    model.outputPrice > 0 ? `${money(model.outputPrice)} out` : '',
    model.cachedPrice > 0 ? `${money(model.cachedPrice)} cached` : '',
  ]
    .filter(Boolean)
    .join(' · ')

function CapabilityChips({ ids, max }: { ids: string[] | undefined; max?: number }) {
  const all = orderedCapabilities(ids)
  if (all.length === 0) return null
  const shown = max ? all.slice(0, max) : all
  const extra = all.length - shown.length
  return (
    <span className="cap-row">
      {shown.map((capability) => (
        <span className="cap" key={capability}>
          {capabilityLabel(capability)}
        </span>
      ))}
      {extra > 0 ? <span className="cap cap-more">+{extra}</span> : null}
    </span>
  )
}

/**
 * Creates or edits a global catalog entry. Workspace enablement is deliberately
 * not part of this form: it is changed per workspace under Workspaces → Manage
 * access. Renaming the id remaps workspace enablement and route chains; moving the
 * model to another provider enables that provider where the model was on.
 *
 * New models can be typed one at a time or picked from what the provider
 * itself reports at `{baseUrl}/models`, which is how you avoid memorising ids.
 */
function ModelFormModal({
  model,
  defaultProviderId,
  onClose,
}: {
  model: Model | 'new' | null
  /** Provider preselected when adding, e.g. when arriving from its row. */
  defaultProviderId?: string
  onClose: () => void
}) {
  const {
    providers,
    models,
    routes,
    workspaces,
    addModel,
    addModels,
    fetchUpstreamModels,
    updateModel,
    removeModel,
    notify,
    scope,
  } = useStore()
  const editing = model !== null && model !== 'new' ? model : null
  const open = model !== null

  const [mode, setMode] = useState<'single' | 'browse'>('single')
  const [providerId, setProviderId] = useState('')
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const [context, setContext] = useState('128000')
  const [inputPrice, setInputPrice] = useState('0')
  const [outputPrice, setOutputPrice] = useState('0')
  const [cachedPrice, setCachedPrice] = useState('0')
  const [capabilities, setCapabilities] = useState<string[]>([])
  const [workspaceIds, setWorkspaceIds] = useState<string[]>([])
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  // Upstream picker
  const [catalog, setCatalog] = useState<UpstreamModel[] | null>(null)
  const [loadingCatalog, setLoadingCatalog] = useState(false)
  const [catalogError, setCatalogError] = useState<string | null>(null)
  const [pickQuery, setPickQuery] = useState('')
  const [picked, setPicked] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setConfirmingRemove(false)
    setMode('single')
    setCatalog(null)
    setCatalogError(null)
    setPickQuery('')
    setPicked([])
    setSaving(false)
    if (editing) {
      setProviderId(editing.providerId)
      setId(editing.id)
      setName(editing.name)
      setContext(String(editing.context))
      setInputPrice(String(editing.inputPrice))
      setOutputPrice(String(editing.outputPrice))
      setCachedPrice(String(editing.cachedPrice))
      setCapabilities(orderedCapabilities(editing.capabilities))
      setWorkspaceIds(
        workspaces
          .filter((workspace) => workspace.enabledModels.includes(editing.id))
          .map((workspace) => workspace.id),
      )
      return
    }
    setProviderId(
      defaultProviderId && providers.some((provider) => provider.id === defaultProviderId)
        ? defaultProviderId
        : (providers[0]?.id ?? ''),
    )
    setId('')
    setName('')
    setContext('128000')
    setInputPrice('0')
    setOutputPrice('0')
    setCachedPrice('0')
    setCapabilities([])
    setWorkspaceIds(
      scope !== 'all'
        ? [scope]
        : workspaces.filter((workspace) => workspace.isDefault).map((workspace) => workspace.id),
    )
    // Reset only when the dialog opens; later catalog/workspace updates should
    // not wipe what is being typed.
  }, [open, editing?.id, defaultProviderId])

  const modelId = id.trim()
  const existingIds = new Set(models.map((item) => item.id))
  const duplicate = existingIds.has(modelId) && modelId !== editing?.id
  // The API accepts a 0 context window (providers often omit it), so the form
  // must not force a value that upstream never reported.
  const valid =
    /^[a-z0-9][a-z0-9._:-]*$/.test(modelId) &&
    !duplicate &&
    providerId.length > 0 &&
    Number.isFinite(Number(context)) &&
    Number(context) >= 0

  const needle = pickQuery.trim().toLowerCase()
  const visibleCatalog = (catalog ?? []).filter(
    (item) =>
      needle.length === 0 ||
      item.id.toLowerCase().includes(needle) ||
      item.name.toLowerCase().includes(needle),
  )
  const selectable = visibleCatalog.filter((item) => !existingIds.has(item.id))
  const pickedModels = (catalog ?? []).filter(
    (item) => picked.includes(item.id) && !existingIds.has(item.id),
  )
  const allVisiblePicked =
    selectable.length > 0 && selectable.every((item) => picked.includes(item.id))

  const enabledInCount = editing
    ? workspaces.filter((workspace) => workspace.enabledModels.includes(editing.id)).length
    : 0
  const routeCount = editing
    ? routes.filter((route) => route.targets.includes(editing.id)).length
    : 0

  const canSubmit = editing
    ? valid
    : mode === 'single'
      ? valid
      : providerId.length > 0 && pickedModels.length > 0

  function toggleCapability(capability: string) {
    setCapabilities((current) =>
      current.includes(capability)
        ? current.filter((value) => value !== capability)
        : [...current, capability],
    )
  }

  function changeProvider(next: string) {
    setProviderId(next)
    // A catalog belongs to one provider; never mix them.
    setCatalog(null)
    setCatalogError(null)
    setPicked([])
  }

  async function loadCatalog() {
    if (!providerId || loadingCatalog) return
    setLoadingCatalog(true)
    setCatalogError(null)
    try {
      const list = await fetchUpstreamModels(providerId)
      setCatalog(list)
      setPicked([])
    } catch (cause) {
      setCatalogError(cause instanceof Error ? cause.message : 'Could not load models')
      setCatalog([])
    } finally {
      setLoadingCatalog(false)
    }
  }

  function togglePick(modelKey: string) {
    setPicked((current) =>
      current.includes(modelKey)
        ? current.filter((value) => value !== modelKey)
        : [...current, modelKey],
    )
  }

  function toggleAllVisible() {
    setPicked((current) =>
      allVisiblePicked
        ? current.filter((value) => !selectable.some((item) => item.id === value))
        : [...new Set([...current, ...selectable.map((item) => item.id)])],
    )
  }

  async function submit(event: FormEvent) {
    event.preventDefault()

    if (editing) {
      if (!valid) return
      const patch = {
        id: modelId,
        name: name.trim() || modelId,
        providerId,
        context: Number(context),
        inputPrice: Number(inputPrice) || 0,
        outputPrice: Number(outputPrice) || 0,
        cachedPrice: Number(cachedPrice) || 0,
        capabilities,
      }
      const renamed = patch.id !== editing.id
      if (!(await updateModel(editing.id, patch))) return
      notify(
        renamed
          ? `${editing.id} renamed to ${patch.id}${
              routeCount > 0 ? ` · ${routeCount} route${routeCount === 1 ? '' : 's'} repointed` : ''
            }`
          : `${patch.id} updated`,
      )
      onClose()
      return
    }

    if (mode === 'browse') {
      if (pickedModels.length === 0) return
      setSaving(true)
      const ok = await addModels(
        pickedModels.map((item) => ({
          id: item.id,
          name: item.name || item.id,
          providerId,
          context: item.context,
          inputPrice: item.inputPrice,
          outputPrice: item.outputPrice,
          cachedPrice: item.cachedPrice,
          capabilities: orderedCapabilities(item.capabilities),
          workspaceIds,
        })),
      )
      setSaving(false)
      if (!ok) return
      const count = pickedModels.length
      notify(
        `${count} model${count === 1 ? '' : 's'} added${
          workspaceIds.length > 0
            ? ` and enabled in ${workspaceIds.length} workspace${workspaceIds.length === 1 ? '' : 's'}`
            : ''
        }`,
      )
      onClose()
      return
    }

    if (!valid) return
    const input = {
      id: modelId,
      name: name.trim() || modelId,
      providerId,
      context: Number(context),
      inputPrice: Number(inputPrice) || 0,
      outputPrice: Number(outputPrice) || 0,
      cachedPrice: Number(cachedPrice) || 0,
      capabilities,
    }
    if (!(await addModel({ ...input, workspaceIds }))) return
    notify(
      workspaceIds.length > 0
        ? `${input.id} added and enabled in ${workspaceIds.length} workspace${workspaceIds.length === 1 ? '' : 's'}`
        : `${input.id} added to the catalog`,
    )
    onClose()
  }

  async function handleRemove() {
    if (!editing) return
    if (!confirmingRemove) {
      setConfirmingRemove(true)
      return
    }
    if (!(await removeModel(editing.id))) return
    notify(
      `${editing.id} removed${routeCount > 0 ? ` · dropped from ${routeCount} route${routeCount === 1 ? '' : 's'}` : ''}`,
    )
    onClose()
  }

  const browse = !editing && mode === 'browse'

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : 'Add model'}
      sub={
        editing
          ? 'Changes apply to every workspace using this model. Enablement is per workspace.'
          : browse
            ? 'Pick from what the provider reports. Nothing enters the catalog until you select it.'
            : 'Adds to the shared model catalog. Workspaces can enable it individually.'
      }
    >
      <form onSubmit={submit}>
        {!editing ? (
          <div className="chips chips-sm modal-tabs" role="tablist" aria-label="How to add">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'single'}
              className={`chip${mode === 'single' ? ' is-active' : ''}`}
              onClick={() => setMode('single')}
            >
              Single model
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'browse'}
              className={`chip${mode === 'browse' ? ' is-active' : ''}`}
              onClick={() => {
                setMode('browse')
                if (catalog === null) void loadCatalog()
              }}
            >
              Browse provider
            </button>
          </div>
        ) : null}

        <Field
          label="Provider"
          hint={
            editing
              ? 'Moving the model enables the new provider in workspaces where the model is already on.'
              : browse
                ? 'Models are read from this provider’s own /models endpoint.'
                : undefined
          }
        >
          <select
            className="input"
            value={providerId}
            onChange={(event) => changeProvider(event.target.value)}
          >
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>
        </Field>

        {browse ? (
          <div className="field">
            <div className="picker-head">
              <span className="field-label">Provider models</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => void loadCatalog()}
                disabled={loadingCatalog || !providerId}
              >
                {loadingCatalog
                  ? 'Loading…'
                  : catalog === null
                    ? 'Load models'
                    : 'Reload'}
              </button>
            </div>

            {catalogError ? <p className="picker-error">{catalogError}</p> : null}

            {catalog === null && !loadingCatalog && !catalogError ? (
              <p className="field-hint">
                Reads the provider’s model list with the stored key, so you can add real ids
                instead of typing them.
              </p>
            ) : null}

            {catalog !== null && catalog.length === 0 && !catalogError ? (
              <p className="field-hint">The provider returned no models.</p>
            ) : null}

            {catalog !== null && catalog.length > 0 ? (
              <>
                <div className="picker-toolbar">
                  <div className="search">
                    <SearchIcon size={14} />
                    <input
                      className="input"
                      value={pickQuery}
                      onChange={(event) => setPickQuery(event.target.value)}
                      placeholder={`Filter ${catalog.length} models…`}
                      aria-label="Filter provider models"
                    />
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={toggleAllVisible}
                    disabled={selectable.length === 0}
                  >
                    {allVisiblePicked ? 'Clear' : 'Select all'}
                  </button>
                </div>

                <div className="picker-list">
                  {visibleCatalog.map((item) => {
                    const already = existingIds.has(item.id)
                    const price = upstreamPrice(item)
                    const capabilityNames = orderedCapabilities(item.capabilities).map(
                      capabilityLabel,
                    )
                    // The row clips the id and caps the chips, so the hover title
                    // carries the whole entry: name, context, every capability and
                    // the raw prices.
                    const detail = [
                      item.name !== item.id ? item.name : null,
                      item.context > 0 ? `${formatContext(item.context)} context window` : null,
                      capabilityNames.length > 0 ? capabilityNames.join(', ') : null,
                      price ? `USD per 1M tokens: ${price}` : null,
                    ]
                      .filter(Boolean)
                      .join('\n')
                    return (
                      <label
                        key={item.id}
                        className={`picker-row${already ? ' is-added' : ''}`}
                        title={detail || undefined}
                      >
                        <input
                          type="checkbox"
                          checked={already || picked.includes(item.id)}
                          disabled={already}
                          onChange={() => togglePick(item.id)}
                        />
                        <span className="picker-text">
                          <span className="picker-id mono" title={item.id}>
                            {item.id}
                          </span>
                          <span className="picker-sub">
                            {item.context > 0 ? (
                              <span className="picker-ctx">{formatContext(item.context)}</span>
                            ) : null}
                            <CapabilityChips ids={item.capabilities} max={4} />
                          </span>
                        </span>
                        {price ? (
                          <span className="picker-price" title="USD per 1M tokens">
                            {price}
                          </span>
                        ) : null}
                        {already ? <span className="picker-badge">in catalog</span> : null}
                      </label>
                    )
                  })}
                  {visibleCatalog.length === 0 ? (
                    <p className="picker-empty">No models match “{pickQuery}”.</p>
                  ) : null}
                </div>

                <span className="field-hint">
                  {pickedModels.length} selected · {catalog.length} available ·{' '}
                  {catalog.filter((item) => existingIds.has(item.id)).length} already in the
                  catalog
                </span>
              </>
            ) : null}
          </div>
        ) : (
          <>
            <Field
              label="Model ID"
              hint={
                duplicate
                  ? 'A model with this id already exists in the catalog.'
                  : editing
                    ? 'Renaming rewrites workspace enablement and every route chain using it.'
                    : 'The id clients send upstream, e.g. gpt-4o-mini.'
              }
            >
              <input
                className="input mono"
                value={id}
                onChange={(event) => setId(event.target.value)}
                placeholder="gpt-4o-mini"
                autoFocus
                spellCheck={false}
              />
            </Field>

            <Field label="Display name" hint="Optional — defaults to the model id.">
              <input
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="GPT-4o mini"
              />
            </Field>

            <div className="field-row field-row-4">
              <Field label="Context window">
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={context}
                  onChange={(event) => setContext(event.target.value)}
                />
              </Field>
              <Field label="Input · /1M">
                <input
                  className="input mono"
                  inputMode="decimal"
                  value={inputPrice}
                  onChange={(event) => setInputPrice(event.target.value)}
                />
              </Field>
              <Field label="Output · /1M">
                <input
                  className="input mono"
                  inputMode="decimal"
                  value={outputPrice}
                  onChange={(event) => setOutputPrice(event.target.value)}
                />
              </Field>
              <Field label="Cached · /1M">
                <input
                  className="input mono"
                  inputMode="decimal"
                  value={cachedPrice}
                  onChange={(event) => setCachedPrice(event.target.value)}
                />
              </Field>
            </div>

            <div className="field">
              <span className="field-label">Capabilities</span>
              <div className="chips chips-sm">
                {CAPABILITIES.map((capability) => (
                  <button
                    key={capability}
                    type="button"
                    className={`chip${capabilities.includes(capability) ? ' is-active' : ''}`}
                    onClick={() => toggleCapability(capability)}
                  >
                    {capabilityLabel(capability)}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                Optional — the provider picker fills these in when it reports them.
              </span>
            </div>
          </>
        )}

        {editing ? (
          <div className="field">
            <span className="field-label">Workspace enablement</span>
            <WorkspacePills
              workspaces={workspaces.filter((workspace) =>
                workspace.enabledModels.includes(editing.id),
              )}
              max={4}
            />
            <span className="field-hint">
              Enabled in {enabledInCount} workspace{enabledInCount === 1 ? '' : 's'}. Change this
              under Workspaces → Manage access.
            </span>
          </div>
        ) : (
          <div className="field">
            <span className="field-label">Enable in workspaces</span>
            <WorkspaceChecks value={workspaceIds} onChange={setWorkspaceIds} />
            <span className="field-hint">
              Optional — you can change this any time under Workspaces → Manage access.
            </span>
          </div>
        )}

        {editing && confirmingRemove ? (
          <p className="danger-note">
            Removing <code>{editing.id}</code> deletes it from {enabledInCount} workspace
            {enabledInCount === 1 ? '' : 's'}
            {routeCount > 0
              ? ` and drops it from ${routeCount} route${routeCount === 1 ? '' : 's'}`
              : ''}
            . This cannot be undone.
          </p>
        ) : null}

        <div className="modal-actions modal-actions-split">
          {editing ? (
            <button
              type="button"
              className={`btn${confirmingRemove ? ' btn-danger' : ' btn-ghost'}`}
              onClick={handleRemove}
            >
              {confirmingRemove ? 'Confirm remove' : 'Remove model'}
            </button>
          ) : (
            <span />
          )}
          <div className="modal-actions-right">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit || saving}>
              {editing
                ? 'Save changes'
                : browse
                  ? pickedModels.length === 0
                    ? 'Add models'
                    : `Add ${pickedModels.length} model${pickedModels.length === 1 ? '' : 's'}`
                  : 'Add model'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}

function Models() {
  const { models, providers, workspaces, routes, routeLive, scope } = useStore()
  const { colors } = useTheme()
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<Model | 'new' | null>(null)
  const navigate = useNavigate()
  const {
    provider: providerParam,
    view: viewParam,
    workspace: workspaceParam,
  } = Route.useSearch()

  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const workspaceById = new Map(workspaces.map((workspace) => [workspace.id, workspace]))
  const defaultWorkspaceId =
    workspaces.find((workspace) => workspace.isDefault)?.id ?? workspaces[0]?.id ?? ''
  const view = viewParam === 'topology' ? 'topology' : 'table'
  const topologyWorkspaceId =
    workspaceParam && workspaceById.has(workspaceParam)
      ? workspaceParam
      : scope !== 'all' && workspaceById.has(scope)
        ? scope
        : defaultWorkspaceId
  // The URL is the source of truth so the filter survives reloads, back/forward
  // and links from the Providers page.
  const providerFilter = providerParam && providerById.has(providerParam) ? providerParam : 'all'
  const filteredProvider =
    providerFilter === 'all' ? null : (providerById.get(providerFilter) ?? null)
  const filteredProviderEmpty =
    filteredProvider !== null &&
    !models.some((model) => model.providerId === filteredProvider.id)

  function navigateModels(next: {
    provider?: string | null
    view?: 'table' | 'topology' | null
    workspace?: string | null
  }) {
    const provider =
      next.provider === undefined
        ? providerParam
        : (next.provider ?? undefined)
    const nextView =
      next.view === undefined ? viewParam : (next.view ?? undefined)
    const workspace =
      next.workspace === undefined
        ? workspaceParam
        : (next.workspace ?? undefined)
    const search: ModelsSearch = {}
    if (provider && provider !== 'all') search.provider = provider
    if (nextView === 'topology') search.view = 'topology'
    if (workspace) search.workspace = workspace
    void navigate({ to: '/models', search, replace: true })
  }

  function setProviderFilter(next: string) {
    navigateModels({ provider: next === 'all' ? null : next })
  }

  function setView(next: 'table' | 'topology') {
    navigateModels({ view: next === 'table' ? null : next })
  }

  function setTopologyWorkspace(next: string) {
    navigateModels({ workspace: next })
  }

  const needle = query.trim().toLowerCase()
  const filtered = models.filter((model) => {
    const provider = providerById.get(model.providerId)
    const matchesProvider = providerFilter === 'all' || model.providerId === providerFilter
    const matchesQuery =
      needle.length === 0 ||
      model.name.toLowerCase().includes(needle) ||
      model.id.toLowerCase().includes(needle) ||
      (provider?.name.toLowerCase().includes(needle) ?? false)
    return matchesProvider && matchesQuery
  })

  const maxRequests = Math.max(...models.map((model) => model.requests24h), 1)
  const routingSomewhere = models.filter(
    (model) => workspacesRoutingModel(workspaces, model).length > 0,
  ).length

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Models"
        sub="One shared model catalog. Edit metadata here; enable providers and all or some of their models per workspace."
      >
        <div className="seg view-toggle" role="tablist" aria-label="Models view">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'table'}
            className={`seg-item${view === 'table' ? ' is-active' : ''}`}
            onClick={() => setView('table')}
          >
            Table
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'topology'}
            className={`seg-item${view === 'topology' ? ' is-active' : ''}`}
            onClick={() => setView('topology')}
          >
            Topology
          </button>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setForm('new')}>
          <PlusIcon size={15} />
          Add model
        </button>
      </PageHeader>

      <div className="toolbar">
        <div className="toolbar-filters">
          {view === 'topology' ? (
            <label className="topology-workspace">
              <span>Workspace</span>
              <select
                className="input"
                value={topologyWorkspaceId}
                onChange={(event) => setTopologyWorkspace(event.target.value)}
                aria-label="Topology workspace"
              >
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="search">
            <SearchIcon size={15} />
            <input
              className="input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={view === 'topology' ? 'Search topology…' : 'Search models…'}
              aria-label="Search models"
            />
          </div>
        </div>
        <div className="chips">
          <button
            type="button"
            className={`chip${providerFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setProviderFilter('all')}
          >
            All
          </button>
          {providers.map((provider) => (
            <button
              key={provider.id}
              type="button"
              className={`chip${providerFilter === provider.id ? ' is-active' : ''}`}
              onClick={() => setProviderFilter(provider.id)}
            >
              <span className="dot" style={{ background: provider.color }} />
              {provider.name}
            </button>
          ))}
        </div>
      </div>

      {view === 'topology' ? (
        <ModelTopologyView
          workspaceId={topologyWorkspaceId}
          workspace={workspaceById.get(topologyWorkspaceId)}
          routes={routes}
          models={models}
          providers={providers}
          routeLive={routeLive}
          providerFilter={providerFilter}
          query={query}
          onOpenModel={(model) => setForm(model)}
          onOpenRoute={(routeId) => {
            void navigate({ to: '/routes/$routeId', params: { routeId } })
          }}
        />
      ) : (
      <Card className="table-card">
        <CardHead
          title="Model catalog"
          sub={`${filtered.length} of ${models.length} models · ${routingSomewhere} enabled somewhere${
            filteredProvider ? ` · filtered to ${filteredProvider.name}` : ''
          }`}
          action={<Pill tone="neutral">{providers.length} providers</Pill>}
        />
        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>Model</th>
                <th>Provider</th>
                <th className="hide-sm">Context</th>
                <th className="hide-sm">Capabilities</th>
                <th className="num hide-sm">Input /1M</th>
                <th className="num hide-sm">Output /1M</th>
                <th className="num hide-sm">Cached /1M</th>
                <th className="hide-sm">Enabled in</th>
                <th className="num hide-sm">Requests · 24h</th>
                <th className="num" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={10} className="empty-row">
                    {filteredProvider && filteredProviderEmpty ? (
                      <>
                        {filteredProvider.name} has no models in the catalog yet.{' '}
                        <button
                          type="button"
                          className="link link-btn"
                          onClick={() => setForm('new')}
                        >
                          Add one
                        </button>
                      </>
                    ) : (
                      'No models match this filter.'
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((model) => {
                  const provider = providerById.get(model.providerId)
                  const enabledIn = workspacesRoutingModel(workspaces, model)
                  return (
                    <tr key={model.id}>
                      <td>
                        <div className="entity-name">{model.name}</div>
                        <div className="entity-sub mono">{model.id}</div>
                      </td>
                      <td>
                        <span className="provider-inline">
                          <i style={{ background: provider?.color ?? colors.providerFallback }} />
                          {provider?.name ?? model.providerId}
                        </span>
                      </td>
                      <td className="hide-sm">{formatContext(model.context)}</td>
                      <td className="hide-sm">
                        {model.capabilities.length > 0 ? (
                          <CapabilityChips ids={model.capabilities} max={3} />
                        ) : (
                          <span className="faint">—</span>
                        )}
                      </td>
                      <td className="num hide-sm">{formatPrice(model.inputPrice)}</td>
                      <td className="num hide-sm">{formatPrice(model.outputPrice)}</td>
                      <td className="num hide-sm">{formatPrice(model.cachedPrice)}</td>
                      <td className="hide-sm">
                        <WorkspacePills workspaces={enabledIn} max={2} />
                      </td>
                      <td className="num hide-sm">
                        <div className="req-cell">
                          <div className="req-total">
                            <span>{model.requests24h.toLocaleString()}</span>
                            {model.routedRequests24h > 0 ? (
                              <span
                                className="req-via"
                                title={`${model.routedRequests24h.toLocaleString()} of these requests were served as a target of a smart route`}
                              >
                                {model.routedRequests24h.toLocaleString()} via smart routing
                              </span>
                            ) : null}
                          </div>
                          <span className="mini-bar">
                            <span
                              style={{
                                width: `${(model.requests24h / maxRequests) * 100}%`,
                                background: provider?.color ?? colors.providerFallback,
                              }}
                            />
                          </span>
                        </div>
                      </td>
                      <td className="num">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Edit ${model.name}`}
                          onClick={() => setForm(model)}
                        >
                          <PencilIcon size={14} />
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
      )}

      <ModelFormModal
        model={form}
        defaultProviderId={filteredProvider?.id}
        onClose={() => setForm(null)}
      />
    </>
  )
}
