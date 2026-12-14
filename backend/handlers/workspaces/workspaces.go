package workspaces

import (
	"sort"

	"go.laravel.com/web"

	"app/models"
	"app/serializers"
	"app/services"
)

func Index(r *web.Request) *web.Response {
	items, err := services.ListWorkspaces(r)
	if err != nil {
		return web.Fail(err)
	}

	out := make([]serializers.Workspace, 0, len(items))
	for _, item := range items {
		out = append(out, workspaceJSON(item))
	}

	return web.JSON(out)
}

func Show(r *web.Request) *web.Response {
	workspace, err := services.GetWorkspace(r, r.PathValue("workspace_id"))
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(workspaceJSON(workspace))
}

func Store(r *web.Request) *web.Response {
	form, err := r.Validate[services.WorkspaceCreate]()
	if err != nil {
		return web.Fail(err)
	}

	workspace, err := services.CreateWorkspace(r, form)
	if err != nil {
		return web.Fail(err)
	}

	return web.Created(workspaceJSON(workspace))
}

func Update(r *web.Request) *web.Response {
	form, err := r.Validate[services.WorkspaceUpdate]()
	if err != nil {
		return web.Fail(err)
	}

	workspace, err := services.UpdateWorkspace(r, r.PathValue("workspace_id"), form)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(workspaceJSON(workspace))
}

func Destroy(r *web.Request) *web.Response {
	if err := services.DeleteWorkspace(r, r.PathValue("workspace_id")); err != nil {
		return web.Fail(err)
	}

	return web.NoContent()
}

func EnableProvider(r *web.Request) *web.Response {
	return setProvider(r, true)
}

func DisableProvider(r *web.Request) *web.Response {
	return setProvider(r, false)
}

func setProvider(r *web.Request, enabled bool) *web.Response {
	workspace, err := services.SetWorkspaceProvider(
		r,
		r.PathValue("workspace_id"),
		r.PathValue("provider_id"),
		enabled,
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(workspaceJSON(workspace))
}

func SetProviderModels(r *web.Request) *web.Response {
	form, err := r.Validate[services.EnabledIn]()
	if err != nil {
		return web.Fail(err)
	}

	workspace, err := services.SetWorkspaceProviderModels(
		r,
		r.PathValue("workspace_id"),
		r.PathValue("provider_id"),
		form.Enabled,
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(workspaceJSON(workspace))
}

func EnableModel(r *web.Request) *web.Response {
	return setModel(r, true)
}

func DisableModel(r *web.Request) *web.Response {
	return setModel(r, false)
}

func setModel(r *web.Request, enabled bool) *web.Response {
	workspace, err := services.SetWorkspaceModel(
		r,
		r.PathValue("workspace_id"),
		r.PathValue("model_id"),
		enabled,
	)
	if err != nil {
		return web.Fail(err)
	}

	return web.JSON(workspaceJSON(workspace))
}

func workspaceJSON(workspace models.Workspace) serializers.Workspace {
	providerIDs := make([]string, 0, len(workspace.Providers))
	for _, provider := range workspace.Providers {
		providerIDs = append(providerIDs, provider.ID)
	}
	modelIDs := make([]string, 0, len(workspace.Models))
	for _, item := range workspace.Models {
		modelIDs = append(modelIDs, item.ID)
	}
	sort.Strings(providerIDs)
	sort.Strings(modelIDs)

	return serializers.WorkspaceJSON(workspace, providerIDs, modelIDs)
}
