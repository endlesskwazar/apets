package proxy

import (
	"context"
	"strings"

	"go.laravel.com/model"
	"go.laravel.com/web"

	"app/models"
	"app/services"
)

// authenticate resolves the workspace for a call. The path prefix wins when
// present; a presented key must agree with it. An unknown key is a 401 rather
// than a silent fallback to the default workspace.
func authenticate(ctx context.Context, r *web.Request, slug string) (*models.Workspace, *models.APIKey, *web.Response, error) {
	fromPath, denied, err := pathWorkspace(ctx, slug)
	if err != nil || denied != nil {
		return nil, nil, denied, err
	}

	secret := presentedKey(r)
	if secret == "" {
		if fromPath != nil {
			return fromPath, nil, nil, nil
		}
		workspace, err := resolveWorkspace(ctx, r)

		return workspace, nil, nil, err
	}

	key, err := services.ResolveKey(ctx, secret)
	if err != nil {
		return nil, nil, nil, err
	}
	if key == nil {
		return nil, nil, errorJSON(401, "invalid or revoked API key"), nil
	}

	workspace, err := workspaceByID(ctx, key.WorkspaceID)
	if err != nil {
		return nil, nil, nil, err
	}
	if workspace == nil {
		return nil, nil, errorJSON(401, "the API key's workspace no longer exists"), nil
	}

	if fromPath != nil && fromPath.ID != workspace.ID {
		return nil, nil, errorJSON(403, "this API key belongs to workspace "+quote(workspace.ID)), nil
	}

	claimed := strings.TrimSpace(r.Header.Get("x-apets-workspace"))
	if claimed != "" && claimed != workspace.ID && claimed != workspace.Slug {
		return nil, nil, errorJSON(403, "this API key belongs to workspace "+quote(workspace.ID)), nil
	}

	return workspace, key, nil, nil
}

func pathWorkspace(ctx context.Context, slug string) (*models.Workspace, *web.Response, error) {
	if slug == "" {
		return nil, nil, nil
	}

	workspace, err := workspaceBySlug(ctx, slug)
	if err != nil {
		return nil, nil, err
	}
	if workspace == nil {
		return nil, errorJSON(404, "unknown workspace "+quote(slug)), nil
	}

	return workspace, nil, nil
}

func presentedKey(r *web.Request) string {
	if header := strings.TrimSpace(r.Header.Get("x-apets-key")); header != "" {
		return header
	}

	scheme, token, found := strings.Cut(strings.TrimSpace(r.Header.Get("authorization")), " ")
	if !found || !strings.EqualFold(scheme, "bearer") {
		return ""
	}
	token = strings.TrimSpace(token)
	if !strings.HasPrefix(token, services.KeyPrefix) {
		return ""
	}

	return token
}

func resolveWorkspace(ctx context.Context, r *web.Request) (*models.Workspace, error) {
	claimed := strings.TrimSpace(r.Header.Get("x-apets-workspace"))
	if claimed != "" {
		workspace, err := workspaceByID(ctx, claimed)
		if err != nil {
			return nil, err
		}
		if workspace != nil {
			return workspace, nil
		}
		workspace, err = workspaceBySlug(ctx, claimed)
		if err != nil {
			return nil, err
		}
		if workspace != nil {
			return workspace, nil
		}
	}

	return defaultWorkspace(ctx)
}

func workspaceByID(ctx context.Context, id string) (*models.Workspace, error) {
	workspace, err := model.Query[models.Workspace]().
		With("providers", "models", "routes").
		WhereEq("id", id).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &workspace, nil
}

func workspaceBySlug(ctx context.Context, slug string) (*models.Workspace, error) {
	workspace, err := model.Query[models.Workspace]().
		With("providers", "models", "routes").
		WhereEq("slug", slug).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &workspace, nil
}

func defaultWorkspace(ctx context.Context) (*models.Workspace, error) {
	workspace, err := model.Query[models.Workspace]().
		With("providers", "models", "routes").
		WhereEq("is_default", true).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &workspace, nil
}
