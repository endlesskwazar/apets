import type { Model, Workspace } from './mock'

// Providers and models live in one global catalog; a workspace stores only the
// ids it has enabled. These helpers keep that relationship in one place.

export function modelsOf(models: Model[], providerId: string): Model[] {
  return models.filter((model) => model.providerId === providerId)
}

export function workspacesWithProvider(workspaces: Workspace[], providerId: string): Workspace[] {
  return workspaces.filter((workspace) => workspace.enabledProviders.includes(providerId))
}

/** Workspaces a model can actually be reached from (its provider must be on too). */
export function workspacesRoutingModel(workspaces: Workspace[], model: Model): Workspace[] {
  return workspaces.filter(
    (workspace) =>
      workspace.enabledProviders.includes(model.providerId) &&
      workspace.enabledModels.includes(model.id),
  )
}

export function workspaceLabel(workspace: Workspace): string {
  return workspace.isDefault ? 'Default' : workspace.name
}
