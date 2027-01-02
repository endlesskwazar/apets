import { Link, createFileRoute } from '@tanstack/react-router'
import { useEffect, useState, type FormEvent } from 'react'

import { ChevronRightIcon, PencilIcon } from '@/components/icons'
import {
  Avatar,
  Card,
  CardHead,
  Field,
  Modal,
  PageHeader,
  Pill,
  WorkspaceChecks,
  WorkspacePills,
  healthLabel,
  healthTone,
} from '@/components/ui'
import { modelsOf, workspacesWithProvider } from '@/access'
import type { Provider } from '@/mock'
import { useStore } from '@/store'

export const Route = createFileRoute('/providers')({ component: Providers })

/**
 * Creates a catalog entry or edits an existing one. The API key and base URL
 * are global; each workspace still decides whether it may route here, which is
 * changed under Workspaces → Manage access rather than in this form.
 *
 * When editing, leaving the key blank keeps the stored one: the server never
 * returns it, only the mask.
 */
function ProviderFormModal({
  provider,
  onClose,
}: {
  provider: Provider | 'new' | null
  onClose: () => void
}) {
  const { addProvider, updateProvider, notify, scope, workspaces } = useStore()
  const editing = provider !== null && provider !== 'new' ? provider : null
  const open = provider !== null

  const [name, setName] = useState('')
  const [baseUrl, setBaseUrl] = useState('https://')
  const [apiKey, setApiKey] = useState('')
  const [workspaceIds, setWorkspaceIds] = useState<string[]>([])

  useEffect(() => {
    if (!open) return
    setApiKey('')
    if (editing) {
      setName(editing.name)
      setBaseUrl(editing.baseUrl)
      setWorkspaceIds(
        workspaces
          .filter((workspace) => workspace.enabledProviders.includes(editing.id))
          .map((workspace) => workspace.id),
      )
      return
    }
    setName('')
    setBaseUrl('https://')
    setWorkspaceIds(
      scope !== 'all'
        ? [scope]
        : workspaces.filter((workspace) => workspace.isDefault).map((workspace) => workspace.id),
    )
    // Reset only when the dialog opens; later workspace updates should not wipe
    // what is being typed.
  }, [open, editing?.id])

  const valid = name.trim().length > 0 && baseUrl.trim().length > 9
  const keyReplaced = apiKey.trim().length > 0
  const enabledIn = editing ? workspacesWithProvider(workspaces, editing.id) : []

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!valid) return
    const trimmedName = name.trim()
    const trimmedKey = apiKey.trim() || undefined

    if (editing) {
      const patch = { name: trimmedName, baseUrl: baseUrl.trim(), apiKey: trimmedKey }
      if (!(await updateProvider(editing.id, patch))) return
      notify(keyReplaced ? `${trimmedName} updated, API key replaced` : `${trimmedName} updated`)
      onClose()
      return
    }

    const added = await addProvider({
      name: trimmedName,
      baseUrl: baseUrl.trim(),
      apiKey: trimmedKey,
      workspaceIds,
    })
    if (!added) return
    notify(
      workspaceIds.length > 0
        ? `${trimmedName} added and enabled in ${workspaceIds.length} workspace${workspaceIds.length === 1 ? '' : 's'}`
        : `${trimmedName} added to the catalog`,
    )
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : 'Add provider'}
    >
      <form onSubmit={submit}>
        <Field label="Name">
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="OpenAI"
            autoFocus
          />
        </Field>

        <Field
          label="Base URL"
          hint={
            editing
              ? 'Changing this redirects every request for this provider, including in-flight routes.'
              : 'Include the /v1 suffix when the provider requires it.'
          }
        >
          <input
            className="input"
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="https://api.openai.com/v1"
            spellCheck={false}
          />
        </Field>

        <Field
          label="API key"
          hint={
            editing
              ? `Stored encrypted. Leave blank to keep the current key (${editing.keyMasked}).`
              : 'Stored encrypted.'
          }
        >
          <input
            className="input"
            type="password"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={editing ? undefined : 'sk-…'}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>

        {editing ? (
          <div className="field">
            <span className="field-label">Workspace enablement</span>
            <WorkspacePills workspaces={enabledIn} max={4} />
            <span className="field-hint">Change this under Workspaces, Manage access.</span>
          </div>
        ) : (
          <div className="field">
            <span className="field-label">Enable in workspaces</span>
            <WorkspaceChecks value={workspaceIds} onChange={setWorkspaceIds} />
            <span className="field-hint">Change this later under Workspaces, Manage access.</span>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            {editing ? 'Save changes' : 'Add provider'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Providers() {
  const { providers, models, workspaces } = useStore()
  const [form, setForm] = useState<Provider | 'new' | null>(null)
  const [showAll, setShowAll] = useState(false)
  const visibleProviders = showAll ? providers : providers.slice(0, 10)

  return (
    <>
      <PageHeader title="Providers">
        <button type="button" className="btn btn-primary" onClick={() => setForm('new')}>
          Add provider
        </button>
      </PageHeader>

      <Card className="table-card">
        <CardHead title="Provider catalog" />
        <div className="table-scroll">
          <table className="table providers-table">
            <thead>
              <tr>
                <th>Provider</th>
                <th className="num hide-sm">Models</th>
                <th>Enabled in</th>
                <th className="num hide-sm">Requests (24h)</th>
                <th className="num hide-sm">Latency</th>
                <th className="hide-sm">Health</th>
                <th className="num" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {providers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-row">
                    No providers yet. Add one to start routing.
                  </td>
                </tr>
              ) : (
                visibleProviders.map((provider) => {
                  const enabledIn = workspacesWithProvider(workspaces, provider.id)
                  return (
                    <tr key={provider.id}>
                      <td>
                        <Link
                          to="/models"
                          search={{ provider: provider.id }}
                          className="entity entity-link"
                          title={`View ${provider.name} models`}
                        >
                          <Avatar label={provider.name.slice(0, 1)} color={provider.color} />
                          <div>
                            <div className="entity-name">
                              {provider.name}
                              <span
                                className={`health-dot health-${provider.health}`}
                                title={healthLabel(provider.health)}
                              />
                            </div>
                            <div className="entity-sub mono">{provider.baseUrl}</div>
                          </div>
                        </Link>
                      </td>
                      <td className="num hide-sm">
                        <Link
                          to="/models"
                          search={{ provider: provider.id }}
                          className="entity-link"
                          title={`View ${provider.name} models`}
                        >
                          {modelsOf(models, provider.id).length}
                        </Link>
                      </td>
                      <td>
                        <WorkspacePills workspaces={enabledIn} />
                      </td>
                      <td className="num hide-sm">{provider.requests24h.toLocaleString()}</td>
                      <td className="num hide-sm">
                        {provider.latencyMs ? `${provider.latencyMs} ms` : '—'}
                      </td>
                      <td className="hide-sm">
                        <Pill tone={healthTone(provider.health)} dot>
                          {healthLabel(provider.health)}
                        </Pill>
                      </td>
                      <td className="num">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Edit ${provider.name}`}
                            title="Edit provider"
                            onClick={() => setForm(provider)}
                          >
                            <PencilIcon size={14} />
                          </button>
                          <Link
                            to="/models"
                            search={{ provider: provider.id }}
                            className="icon-btn"
                            aria-label={`View ${provider.name} models`}
                            title="View models"
                          >
                            <ChevronRightIcon size={14} />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
        {providers.length > 10 ? (
          <div className="show-more-row">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setShowAll((value) => !value)}
            >
              {showAll ? 'Show fewer' : `Show ${providers.length - 10} more`}
            </button>
          </div>
        ) : null}
      </Card>

      <ProviderFormModal provider={form} onClose={() => setForm(null)} />
    </>
  )
}
