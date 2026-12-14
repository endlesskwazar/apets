import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'

import {
  CheckIcon,
  CopyIcon,
  GridIcon,
  KeyIcon,
  PlusIcon,
  TerminalIcon,
  TrashIcon,
} from '@/components/icons'
import {
  Avatar,
  Card,
  Field,
  Modal,
  PageHeader,
  Pill,
  Toggle,
} from '@/components/ui'
import { modelsOf } from '@/access'
import { formatDate, formatMoney, formatWhen, slugify } from '@/lib'
import {
  PI_API_KEY_ENV,
  defaultGatewayUrl,
  piConfigText,
  piModelsForWorkspace,
  piProviderId,
  piRouteModelsForWorkspace,
} from '@/pi'
import { useStore } from '@/store'
import type { Workspace } from '@/mock'

export const Route = createFileRoute('/workspaces')({ component: Workspaces })

function NewWorkspaceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { workspaces, addWorkspace, setScope, notify } = useStore()
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [edited, setEdited] = useState(false)

  useEffect(() => {
    if (!open) return
    setName('')
    setSlug('')
    setEdited(false)
  }, [open])

  const finalSlug = edited ? slug : slugify(name)
  const duplicate = finalSlug.length > 0 && workspaces.some((workspace) => workspace.slug === finalSlug)
  const valid = name.trim().length > 0 && finalSlug.length > 0 && !duplicate

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    if (!(await addWorkspace({ name: name.trim(), slug: finalSlug }))) return
    setScope(finalSlug)
    notify(`Workspace “${name.trim()}” created — enable providers to start routing`)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New workspace"
      sub="Workspaces isolate keys, budgets and routes behind their own route prefix. Providers and models are shared; each workspace enables what it needs."
    >
      <form onSubmit={submit}>
        <Field label="Name">
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Production"
            autoFocus
          />
        </Field>

        <Field
          label="Slug"
          hint={
            duplicate
              ? 'That slug is already taken.'
              : 'Lowercase letters, numbers and dashes.'
          }
        >
          <input
            className="input mono"
            value={finalSlug}
            onChange={(event) => {
              setSlug(slugify(event.target.value))
              setEdited(true)
            }}
            placeholder="production"
            spellCheck={false}
          />
        </Field>

        <div className="ws-path" style={{ marginBottom: 4 }}>
          <span className="ws-path-method">POST</span>
          {finalSlug ? `/${finalSlug}/v1/chat/completions` : '/—/v1/chat/completions'}
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            Create workspace
          </button>
        </div>
      </form>
    </Modal>
  )
}

/** Providers + models this workspace has switched on, out of the global catalog. */
function AccessModal({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const {
    providers,
    models,
    routes,
    toggleWorkspaceProvider,
    setWorkspaceProviderModels,
    toggleWorkspaceModel,
    setScope,
  } = useStore()
  const navigate = useNavigate()
  const workspaceRoutes = routes.filter((route) => route.workspaceId === workspace.id)

  return (
    <Modal
      open
      onClose={onClose}
      title={`${workspace.name} · access`}
      sub="Providers and models are shared across the gateway. Turn them on for this workspace only; routes below stay local to it."
    >
      <div className="access-list">
        {providers.map((provider) => {
          const providerModels = modelsOf(models, provider.id)
          const providerOn = workspace.enabledProviders.includes(provider.id)
          const onModels = providerModels.filter((model) =>
            workspace.enabledModels.includes(model.id),
          )

          return (
            <div className={`access-provider${providerOn ? ' is-on' : ''}`} key={provider.id}>
              <div className="access-head">
                <Avatar label={provider.name.slice(0, 1)} color={provider.color} size={28} />
                <div className="access-meta">
                  <div className="entity-name">{provider.name}</div>
                  <div className="entity-sub">
                    {providerOn
                      ? `${onModels.length} of ${providerModels.length} models enabled`
                      : 'Provider off for this workspace'}
                  </div>
                </div>
                <Toggle
                  checked={providerOn}
                  onChange={() => void toggleWorkspaceProvider(workspace.id, provider.id)}
                  label={`Enable ${provider.name} in ${workspace.name}`}
                />
              </div>

              {providerOn && providerModels.length > 0 ? (
                <div className="access-models">
                  <div className="access-models-head">
                    <span className="faint">Models</span>
                    <div className="access-quick">
                      <button
                        type="button"
                        onClick={() =>
                          void setWorkspaceProviderModels(workspace.id, provider.id, true)
                        }
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void setWorkspaceProviderModels(workspace.id, provider.id, false)
                        }
                      >
                        None
                      </button>
                    </div>
                  </div>
                  <div className="access-model-grid">
                    {providerModels.map((model) => {
                      const on = workspace.enabledModels.includes(model.id)
                      return (
                        <button
                          key={model.id}
                          type="button"
                          className={`access-model${on ? ' is-on' : ''}`}
                          aria-pressed={on}
                          onClick={() => void toggleWorkspaceModel(workspace.id, model.id)}
                        >
                          <span className="access-check">
                            {on ? <CheckIcon size={10} /> : null}
                          </span>
                          <span className="access-model-name">{model.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {providerOn && providerModels.length === 0 ? (
                <div className="access-empty">
                  No models in the catalog for this provider yet — add one under Models.
                </div>
              ) : null}
            </div>
          )
        })}
      </div>

      <div className="access-foot">
        <div className="access-routes">
          <span className="faint">
            {workspaceRoutes.length} route{workspaceRoutes.length === 1 ? '' : 's'} in this workspace
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onClose()
              setScope(workspace.id)
              void navigate({ to: '/routes' })
            }}
          >
            Manage routing
          </button>
        </div>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  )
}

function AccessStats({ workspace }: { workspace: Workspace }) {
  const { models, routes, keys } = useStore()
  const routedModels = models.filter(
    (model) =>
      workspace.enabledProviders.includes(model.providerId) &&
      workspace.enabledModels.includes(model.id),
  )
  const routeCount = routes.filter((route) => route.workspaceId === workspace.id).length
  const keyCount = keys.filter((key) => key.workspaceId === workspace.id).length

  return (
    <div className="ws-access">
      <span>
        <strong>{workspace.enabledProviders.length}</strong> providers
      </span>
      <span>
        <strong>{routedModels.length}</strong> models
      </span>
      <span>
        <strong>{routeCount}</strong> routes
      </span>
      <span>
        <strong>{keyCount}</strong> key{keyCount === 1 ? '' : 's'}
      </span>
    </div>
  )
}

/** Proxy credentials for one workspace: list, create (secret shown once), revoke. */
function KeysModal({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const { keys, addKey, removeKey, notify } = useStore()
  const [name, setName] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const workspaceKeys = keys.filter((key) => key.workspaceId === workspace.id)
  const endpoint = workspace.isDefault
    ? '/v1/chat/completions'
    : `/${workspace.slug}/v1/chat/completions`

  useEffect(() => {
    setSecret(null)
    setName('')
    setConfirming(null)
  }, [workspace.id])

  async function copySecret() {
    if (!secret) return
    try {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
    } catch {
      notify('Could not copy — select the key and copy it by hand', 'error')
    }
  }

  async function create(event: FormEvent) {
    event.preventDefault()
    const label = name.trim()
    if (!label) return
    const created = await addKey(workspace.id, label)
    if (!created) return
    setName('')
    setCopied(false)
    setSecret(created.secret)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${workspace.name} · API keys`}
      sub="Keys authenticate proxy calls and pin them to this workspace, whatever route prefix the client uses. Only a hash is stored — the full key is shown once, at creation."
    >
      {secret ? (
        <div className="key-secret">
          <div className="key-secret-head">
            <span>Copy this key now — it cannot be shown again.</span>
            <button type="button" className="btn btn-sm" onClick={() => void copySecret()}>
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <code>{secret}</code>
          <div className="key-secret-hint">
            <code>Authorization: Bearer {secret.slice(0, 8)}…</code>
            <span>POST {endpoint}</span>
          </div>
        </div>
      ) : null}

      <div className="key-list">
        {workspaceKeys.length === 0 ? (
          <div className="key-empty">
            <KeyIcon size={15} />
            No keys yet — create one below to start routing traffic to this workspace.
          </div>
        ) : (
          workspaceKeys.map((key) => (
            <div className="key-row" key={key.id}>
              <span className="key-icon">
                <KeyIcon size={14} />
              </span>
              <div className="key-main">
                <div className="key-name">{key.name}</div>
                <div className="key-meta">
                  <span className="mono">{key.keyMasked}</span>
                  <span>Created {formatDate(key.createdAt)}</span>
                  <span>
                    {key.lastUsedAt
                      ? `Last used ${formatWhen(key.lastUsedAt)}`
                      : 'Never used'}
                  </span>
                  <span>
                    {key.requests24h.toLocaleString()} request
                    {key.requests24h === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm${confirming === key.id ? ' btn-danger' : ''}`}
                onClick={() => {
                  if (confirming !== key.id) {
                    setConfirming(key.id)
                    return
                  }
                  setConfirming(null)
                  void removeKey(key.id)
                }}
                onBlur={() => setConfirming(null)}
              >
                <TrashIcon size={13} />
                {confirming === key.id ? 'Revoke?' : 'Revoke'}
              </button>
            </div>
          ))
        )}
      </div>

      <form className="key-form" onSubmit={create}>
        <input
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Key name, e.g. Production app"
          aria-label="Key name"
        />
        <button type="submit" className="btn btn-primary" disabled={name.trim().length === 0}>
          <PlusIcon size={14} />
          Create key
        </button>
      </form>
    </Modal>
  )
}

/**
 * Copy-paste setup for Pi: a `models.json` provider pointing at this gateway,
 * built from the models the workspace has enabled. Nothing is written to disk
 * here — the user merges the snippet into their own agent directory.
 */
function PiConfigModal({
  workspace,
  onClose,
  onOpenKeys,
}: {
  workspace: Workspace
  onClose: () => void
  onOpenKeys: () => void
}) {
  const { models, providers, keys, routes, notify } = useStore()
  const [gateway, setGateway] = useState(defaultGatewayUrl)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setGateway(defaultGatewayUrl())
    setCopied(false)
  }, [workspace.id])

  const workspaceModels = models.filter((model) =>
    workspace.enabledModels.includes(model.id),
  )
  const configModels = piModelsForWorkspace(workspace, models)
  const configRoutes = piRouteModelsForWorkspace(workspace, routes, models)
  const routeNames = new Set(configRoutes.map((route) => route.id))
  const listedModels = configModels.filter((model) => !routeNames.has(model.id))
  const listedCount = listedModels.length + configRoutes.length
  const skipped = workspaceModels.length - configModels.length
  const gatewayOk = /^https?:\/\/\S+$/.test(gateway.trim())
  const providerId = piProviderId(workspace)
  const config = piConfigText(workspace, models, gateway, providers, routes)
  const workspaceKeys = keys.filter((key) => key.workspaceId === workspace.id)

  async function copyConfig() {
    try {
      await navigator.clipboard.writeText(config)
      setCopied(true)
      notify('pi config copied — merge it into your models.json')
    } catch {
      notify('Could not copy — select the config and copy it by hand', 'error')
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${workspace.name} · Pi config`}
      sub="A models.json provider for this workspace, generated from the models and smart routes you have enabled. Copy it into Pi by hand — nothing is written for you."
    >
      <Field
        label="Gateway URL"
        hint={
          gatewayOk
            ? 'Where Pi reaches this gateway. Change it if you run behind a domain or tunnel.'
            : 'Needs to start with http:// or https://.'
        }
      >
        <input
          className="input mono"
          value={gateway}
          onChange={(event) => {
            setGateway(event.target.value)
            setCopied(false)
          }}
          spellCheck={false}
          aria-label="Gateway URL"
        />
      </Field>

      {listedCount === 0 ? (
        <div className="key-empty">
          <TerminalIcon size={15} />
          No chat models or routes are enabled in this workspace yet — turn some on
          under Manage access and the config will fill in.
        </div>
      ) : (
        <div className="pi-code">
          <div className="pi-code-head">
            <span>
              <code>~/.pi/agent/models.json</code> · {listedCount}{' '}
              {listedCount === 1 ? 'entry' : 'entries'} · provider{' '}
              <code>{providerId}</code>
              {configRoutes.length > 0
                ? ` · ${configRoutes.length} route${configRoutes.length === 1 ? '' : 's'}`
                : ''}
              {skipped > 0 ? ` · ${skipped} non-chat skipped` : ''}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void copyConfig()}
              disabled={!gatewayOk}
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="snippet pi-snippet">{config}</pre>
        </div>
      )}

      <ol className="pi-steps">
        <li>
          <span>
            Create a key for this workspace
            {workspaceKeys.length > 0
              ? ` (${workspaceKeys.length} already)`
              : ' — none yet'}.
          </span>
          <button type="button" className="btn btn-sm" onClick={onOpenKeys}>
            <KeyIcon size={13} /> Keys
          </button>
        </li>
        <li>
          <span>
            Set the key Pi reads: <code>export {PI_API_KEY_ENV}=apk_…</code>. The
            variable has to exist — Pi drops a provider whose key does not
            resolve. Any non-<code>apk_</code> value works locally, because the
            generated <code>baseUrl</code> already pins the workspace.
          </span>
        </li>
        <li>
          <span>
            Merge the provider into <code>~/.pi/agent/models.json</code>, keeping any
            providers already there.
          </span>
        </li>
        <li>
          <span>
            Run <code>pi</code> and pick a model with <code>/model</code> (or list them
            with <code>pi --list-models</code>).
          </span>
        </li>
      </ol>

      <p className="pi-note">
        Pi stores a model as <code>{providerId}/&lt;model&gt;</code>, so renaming this
        workspace&rsquo;s slug renames the provider and breaks sessions already pinned
        to it. Re-pick the model in Pi after a rename.
      </p>

      <div className="modal-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  )
}

function Workspaces() {
  const { workspaces, scope, setWorkspaceEnabled } = useStore()
  const [creating, setCreating] = useState(false)
  const [accessFor, setAccessFor] = useState<string | null>(null)
  const [keysFor, setKeysFor] = useState<string | null>(null)
  const [piFor, setPiFor] = useState<string | null>(null)
  const defaultWorkspace = workspaces.find((workspace) => workspace.isDefault)
  const others = workspaces.filter((workspace) => !workspace.isDefault)
  const accessWorkspace = workspaces.find((workspace) => workspace.id === accessFor)
  const keysWorkspace = workspaces.find((workspace) => workspace.id === keysFor)
  const piWorkspace = workspaces.find((workspace) => workspace.id === piFor)

  return (
    <>
      <PageHeader
        eyebrow="Routing"
        title="Workspaces"
        sub="Shared provider + model catalog, enabled per workspace. Keys, budgets and smart routes are scoped to one workspace. Default routes at /v1/… · named workspaces at /{slug}/v1/…"
      >
        <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
          <PlusIcon size={15} />
          New workspace
        </button>
      </PageHeader>

      {defaultWorkspace ? (
        <Card className="ws-default">
          <div>
            <div className="ws-badge-row">
              <span className="ws-badge">Default</span>
              {scope === defaultWorkspace.id ? (
                <Pill tone="violet" dot>
                  Active
                </Pill>
              ) : null}
              {!defaultWorkspace.enabled ? (
                <Pill tone="red" dot>
                  Disabled
                </Pill>
              ) : null}
            </div>
            <h2>Default workspace</h2>
            <p>
              Served at the root of your gateway. Requests to <code>/v1/chat/completions</code>{' '}
              resolve here without a workspace prefix. It shares the provider catalog with every
              other workspace but keeps its own enablement and routes.
            </p>
            <div className="ws-default-actions">
              <div className="ws-path">
                <span className="ws-path-method">POST</span>
                /v1/chat/completions
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setAccessFor(defaultWorkspace.id)}
              >
                Manage access
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setKeysFor(defaultWorkspace.id)}
              >
                <KeyIcon size={13} />
                Keys
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setPiFor(defaultWorkspace.id)}
              >
                <TerminalIcon size={13} />
                Pi config
              </button>
              <label className="ws-power">
                <Toggle
                  checked={defaultWorkspace.enabled}
                  onChange={() =>
                    void setWorkspaceEnabled(
                      defaultWorkspace.id,
                      !defaultWorkspace.enabled,
                    )
                  }
                  label={`Enable ${defaultWorkspace.name} workspace`}
                />
                <span>{defaultWorkspace.enabled ? 'Enabled' : 'Disabled'}</span>
              </label>
            </div>
          </div>
          <div>
            <AccessStats workspace={defaultWorkspace} />
            <div className="ws-default-stats">
              <div>
                <span>Requests · 24h</span>
                <strong>{defaultWorkspace.requests24h.toLocaleString()}</strong>
              </div>
              <div>
                <span>Spend · month</span>
                <strong>{formatMoney(defaultWorkspace.spendMonth)}</strong>
              </div>
              <div>
                <span>Budget</span>
                <strong>{formatMoney(defaultWorkspace.budget)}</strong>
              </div>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="ws-grid">
        {others.map((workspace) => {
          const active = scope === workspace.id
          return (
            <Card className={`ws-card${active ? ' is-active' : ''}`} key={workspace.id}>
              <div className="ws-card-head">
                <span className="ws-icon">
                  <GridIcon size={16} />
                </span>
                <div>
                  <div className="ws-name">{workspace.name}</div>
                  <div className="ws-slug">/{workspace.slug}/v1</div>
                </div>
                {active ? (
                  <Pill tone="violet" dot>
                    Active
                  </Pill>
                ) : null}
                {!workspace.enabled ? (
                  <Pill tone="red" dot>
                    Disabled
                  </Pill>
                ) : null}
              </div>

              <div className="ws-path">
                <span className="ws-path-method">POST</span>/{workspace.slug}/v1/chat/completions
              </div>

              <AccessStats workspace={workspace} />

              <div className="ws-stats">
                <div>
                  <span>Requests · 24h</span>
                  <strong>{workspace.requests24h.toLocaleString()}</strong>
                </div>
                <div>
                  <span>Spend · month</span>
                  <strong>{formatMoney(workspace.spendMonth)}</strong>
                </div>
              </div>

              <div className="ws-card-foot">
                <span className="faint">Created {formatDate(workspace.createdAt)}</span>
                <div className="ws-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setAccessFor(workspace.id)}
                  >
                    Manage access
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setKeysFor(workspace.id)}
                  >
                    <KeyIcon size={13} />
                    Keys
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setPiFor(workspace.id)}
                  >
                    <TerminalIcon size={13} />
                    Pi config
                  </button>
                  <label className="ws-power">
                    <Toggle
                      checked={workspace.enabled}
                      onChange={() =>
                        void setWorkspaceEnabled(workspace.id, !workspace.enabled)
                      }
                      label={`Enable ${workspace.name} workspace`}
                    />
                    <span>{workspace.enabled ? 'Enabled' : 'Disabled'}</span>
                  </label>
                </div>
              </div>
            </Card>
          )
        })}

        <button type="button" className="ws-add" onClick={() => setCreating(true)}>
          <PlusIcon size={18} />
          New workspace
        </button>
      </div>

      {accessWorkspace ? (
        <AccessModal workspace={accessWorkspace} onClose={() => setAccessFor(null)} />
      ) : null}

      {keysWorkspace ? (
        <KeysModal workspace={keysWorkspace} onClose={() => setKeysFor(null)} />
      ) : null}

      {piWorkspace ? (
        <PiConfigModal
          workspace={piWorkspace}
          onClose={() => setPiFor(null)}
          onOpenKeys={() => {
            setPiFor(null)
            setKeysFor(piWorkspace.id)
          }}
        />
      ) : null}

      <NewWorkspaceModal open={creating} onClose={() => setCreating(false)} />
    </>
  )
}
