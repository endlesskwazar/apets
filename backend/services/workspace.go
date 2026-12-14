package services

import (
	"context"
	"fmt"
	"strings"

	"go.laravel.com/db"
	"go.laravel.com/model"

	apperr "app/errors"
	"app/models"
)

func GetWorkspace(ctx context.Context, id string) (models.Workspace, error) {
	workspace, err := model.Query[models.Workspace]().
		With("providers", "models").
		WhereEq("id", id).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return models.Workspace{}, unknown("workspace", id)
		}

		return models.Workspace{}, err
	}

	return workspace, nil
}

func ListWorkspaces(ctx context.Context) ([]models.Workspace, error) {
	return model.Query[models.Workspace]().
		With("providers", "models").
		OrderByDesc("is_default").
		OrderBy("id").
		Get(ctx)
}

func CreateWorkspace(ctx context.Context, in WorkspaceCreate) (models.Workspace, error) {
	slug := Slugify(in.Name)
	if in.Slug != nil {
		slug = strings.ToLower(*in.Slug)
	}
	if slug == "" {
		return models.Workspace{}, apperr.New(422, "a workspace slug is required")
	}

	exists, err := model.Query[models.Workspace]().
		WhereEq("id", slug).
		OrWhereEq("slug", slug).
		Exists(ctx)
	if err != nil {
		return models.Workspace{}, err
	}
	if exists {
		return models.Workspace{}, apperr.New(409, fmt.Sprintf("workspace %q already exists", slug))
	}

	budget := 50.0
	if in.Budget != nil {
		budget = *in.Budget
	}

	workspace := models.Workspace{
		ID:        slug,
		Name:      in.Name,
		Slug:      slug,
		IsDefault: false,
		Enabled:   true,
		Budget:    budget,
	}
	if err := model.Create(ctx, &workspace); err != nil {
		return models.Workspace{}, err
	}

	return GetWorkspace(ctx, workspace.ID)
}

func UpdateWorkspace(ctx context.Context, id string, in WorkspaceUpdate) (models.Workspace, error) {
	workspace, err := GetWorkspace(ctx, id)
	if err != nil {
		return models.Workspace{}, err
	}

	values := db.Values{}
	if name, ok := in.Name.Get(); ok && name != nil {
		values["name"] = *name
	}
	if budget, ok := in.Budget.Get(); ok && budget != nil {
		values["budget"] = *budget
	}
	if enabled, ok := in.Enabled.Get(); ok && enabled != nil {
		values["enabled"] = *enabled
	}
	if slug, ok := in.Slug.Get(); ok && slug != nil && *slug != workspace.Slug {
		clash, err := model.Query[models.Workspace]().WhereEq("slug", *slug).Exists(ctx)
		if err != nil {
			return models.Workspace{}, err
		}
		if clash {
			return models.Workspace{}, apperr.New(409, fmt.Sprintf("slug %q is already in use", *slug))
		}
		values["slug"] = *slug
	}

	if err := model.Update(ctx, &workspace, values); err != nil {
		return models.Workspace{}, err
	}

	return GetWorkspace(ctx, workspace.ID)
}

func DeleteWorkspace(ctx context.Context, id string) error {
	workspace, err := GetWorkspace(ctx, id)
	if err != nil {
		return err
	}
	if workspace.IsDefault {
		return apperr.New(409, "the default workspace cannot be deleted")
	}

	return model.Delete(ctx, &workspace)
}

func SetWorkspaceProvider(ctx context.Context, workspaceID, providerID string, enabled bool) (models.Workspace, error) {
	if _, err := GetWorkspace(ctx, workspaceID); err != nil {
		return models.Workspace{}, err
	}
	if _, err := GetProvider(ctx, providerID); err != nil {
		return models.Workspace{}, err
	}

	modelIDs, err := providerModelIDs(ctx, providerID)
	if err != nil {
		return models.Workspace{}, err
	}

	if enabled {
		if err := attachProvider(ctx, []string{workspaceID}, providerID); err != nil {
			return models.Workspace{}, err
		}
		if err := attachModels(ctx, workspaceID, modelIDs); err != nil {
			return models.Workspace{}, err
		}
	} else {
		if _, err := db.Table("workspace_providers").
			WhereEq("workspace_id", workspaceID).
			WhereEq("provider_id", providerID).
			Delete(ctx); err != nil {
			return models.Workspace{}, err
		}
		if err := detachModels(ctx, workspaceID, modelIDs); err != nil {
			return models.Workspace{}, err
		}
	}

	return GetWorkspace(ctx, workspaceID)
}

func SetWorkspaceModel(ctx context.Context, workspaceID, modelID string, enabled bool) (models.Workspace, error) {
	if _, err := GetWorkspace(ctx, workspaceID); err != nil {
		return models.Workspace{}, err
	}
	item, err := GetModel(ctx, modelID)
	if err != nil {
		return models.Workspace{}, err
	}

	if enabled {
		if _, err := db.Table("workspace_models").InsertOrIgnore(ctx, db.Values{
			"workspace_id": workspaceID,
			"model_id":     item.ID,
		}); err != nil {
			return models.Workspace{}, err
		}
		if err := attachProvider(ctx, []string{workspaceID}, item.ProviderID); err != nil {
			return models.Workspace{}, err
		}
	} else {
		if err := detachModels(ctx, workspaceID, []string{item.ID}); err != nil {
			return models.Workspace{}, err
		}
	}

	return GetWorkspace(ctx, workspaceID)
}

func SetWorkspaceProviderModels(ctx context.Context, workspaceID, providerID string, enabled bool) (models.Workspace, error) {
	if _, err := GetWorkspace(ctx, workspaceID); err != nil {
		return models.Workspace{}, err
	}
	if _, err := GetProvider(ctx, providerID); err != nil {
		return models.Workspace{}, err
	}

	modelIDs, err := providerModelIDs(ctx, providerID)
	if err != nil {
		return models.Workspace{}, err
	}

	if enabled {
		if err := attachProvider(ctx, []string{workspaceID}, providerID); err != nil {
			return models.Workspace{}, err
		}
		if err := attachModels(ctx, workspaceID, modelIDs); err != nil {
			return models.Workspace{}, err
		}
	} else if err := detachModels(ctx, workspaceID, modelIDs); err != nil {
		return models.Workspace{}, err
	}

	return GetWorkspace(ctx, workspaceID)
}

func providerModelIDs(ctx context.Context, providerID string) ([]string, error) {
	return db.Table("models").
		WhereEq("provider_id", providerID).
		OrderBy("id").
		Pluck[string](ctx, "id")
}

func attachModels(ctx context.Context, workspaceID string, modelIDs []string) error {
	for _, modelID := range modelIDs {
		if _, err := db.Table("workspace_models").InsertOrIgnore(ctx, db.Values{
			"workspace_id": workspaceID,
			"model_id":     modelID,
		}); err != nil {
			return err
		}
	}

	return nil
}

func detachModels(ctx context.Context, workspaceID string, modelIDs []string) error {
	if len(modelIDs) == 0 {
		return nil
	}
	_, err := db.Table("workspace_models").
		WhereEq("workspace_id", workspaceID).
		WhereIn("model_id", modelIDs).
		Delete(ctx)

	return err
}
