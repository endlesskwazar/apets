package services

import (
	"context"
	"fmt"
	"strings"

	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/models"
)

func GetProvider(ctx context.Context, id string) (models.Provider, error) {
	provider, err := model.Find[models.Provider](ctx, id)
	if err != nil {
		if isNotFound(err) {
			return models.Provider{}, unknown("provider", id)
		}

		return models.Provider{}, err
	}

	return provider, nil
}

func ListProviders(ctx context.Context) ([]models.Provider, error) {
	return model.Query[models.Provider]().OrderBy("id").Get(ctx)
}

func CreateProvider(ctx context.Context, in ProviderCreate) (models.Provider, error) {
	base := Slugify(in.Name)
	if base == "" {
		base = "provider"
	}

	id := base
	for suffix := 2; ; suffix++ {
		exists, err := model.Query[models.Provider]().WhereEq("id", id).Exists(ctx)
		if err != nil {
			return models.Provider{}, err
		}
		if !exists {
			break
		}
		id = fmt.Sprintf("%s-%d", base, suffix)
	}

	count, err := model.Query[models.Provider]().Count(ctx)
	if err != nil {
		return models.Provider{}, err
	}

	provider := models.Provider{
		ID:           id,
		Name:         in.Name,
		BaseURL:      strings.TrimRight(in.BaseURL, "/"),
		APIKey:       nonEmpty(in.APIKey),
		KeyMasked:    MaskKey(in.APIKey),
		Color:        PaletteColor(count),
		Health:       "healthy",
		AuthHeader:   "authorization",
		AuthPrefix:   "Bearer ",
		ExtraHeaders: db.NewJSON(map[string]string{}),
	}
	if in.Color != nil && *in.Color != "" {
		provider.Color = *in.Color
	}
	if in.AuthHeader != nil && *in.AuthHeader != "" {
		provider.AuthHeader = *in.AuthHeader
	}
	if in.AuthPrefix != nil {
		provider.AuthPrefix = *in.AuthPrefix
	}
	if in.ExtraHeaders != nil {
		provider.ExtraHeaders = db.NewJSON(in.ExtraHeaders)
	}

	workspaceIDs, err := requireWorkspaces(ctx, in.WorkspaceIDs)
	if err != nil {
		return models.Provider{}, err
	}

	if err := model.Create(ctx, &provider); err != nil {
		return models.Provider{}, err
	}
	if err := attachProvider(ctx, workspaceIDs, provider.ID); err != nil {
		return models.Provider{}, err
	}

	return provider, nil
}

func UpdateProvider(ctx context.Context, id string, in ProviderUpdate) (models.Provider, error) {
	provider, err := GetProvider(ctx, id)
	if err != nil {
		return models.Provider{}, err
	}

	values := db.Values{}
	if name, ok := in.Name.Get(); ok && name != nil {
		values["name"] = *name
	}
	if baseURL, ok := in.BaseURL.Get(); ok && baseURL != nil {
		values["base_url"] = strings.TrimRight(*baseURL, "/")
	}
	if color, ok := in.Color.Get(); ok && color != nil && *color != "" {
		values["color"] = *color
	}
	if health, ok := in.Health.Get(); ok && health != nil {
		values["health"] = *health
	}
	if apiKey, ok := in.APIKey.Get(); ok {
		values["api_key"] = nonEmpty(apiKey)
		values["key_masked"] = MaskKey(apiKey)
	}
	if authHeader, ok := in.AuthHeader.Get(); ok && authHeader != nil && *authHeader != "" {
		values["auth_header"] = *authHeader
	}
	if authPrefix, ok := in.AuthPrefix.Get(); ok && authPrefix != nil {
		values["auth_prefix"] = *authPrefix
	}
	if headers, ok := in.ExtraHeaders.Get(); ok && headers != nil {
		values["extra_headers"] = db.NewJSON(headers)
	}

	if err := model.Update(ctx, &provider, values); err != nil {
		return models.Provider{}, err
	}

	return provider, nil
}

func DeleteProvider(ctx context.Context, id string) error {
	provider, err := GetProvider(ctx, id)
	if err != nil {
		return err
	}

	return model.Delete(ctx, &provider)
}

func attachProvider(ctx context.Context, workspaceIDs []string, providerID string) error {
	for _, workspaceID := range workspaceIDs {
		if _, err := db.Table("workspace_providers").InsertOrIgnore(ctx, db.Values{
			"workspace_id": workspaceID,
			"provider_id":  providerID,
		}); err != nil {
			return err
		}
	}

	return nil
}

func nonEmpty(value *string) *string {
	if value == nil || *value == "" {
		return nil
	}

	return value
}
