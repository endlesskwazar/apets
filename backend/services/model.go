package services

import (
	"context"
	"fmt"

	"go.laravel.com/db"
	"go.laravel.com/model"

	"app/capabilities"
	apperr "app/errors"
	"app/models"
)

func GetModel(ctx context.Context, id string) (models.Model, error) {
	item, err := model.Find[models.Model](ctx, id)
	if err != nil {
		if isNotFound(err) {
			return models.Model{}, unknown("model", id)
		}

		return models.Model{}, err
	}

	return item, nil
}

func ListModels(ctx context.Context) ([]models.Model, error) {
	return model.Query[models.Model]().OrderBy("id").Get(ctx)
}

func CreateModel(ctx context.Context, in ModelCreate) (models.Model, error) {
	exists, err := model.Query[models.Model]().WhereEq("id", in.ID).Exists(ctx)
	if err != nil {
		return models.Model{}, err
	}
	if exists {
		return models.Model{}, apperr.New(409, fmt.Sprintf("model %q already exists", in.ID))
	}

	provider, err := requireProvider(ctx, in.ProviderID)
	if err != nil {
		return models.Model{}, err
	}

	caps, err := normaliseCapabilities(in.Capabilities)
	if err != nil {
		return models.Model{}, err
	}

	workspaceIDs, err := requireWorkspaces(ctx, in.WorkspaceIDs)
	if err != nil {
		return models.Model{}, err
	}

	item := models.Model{
		ID:           in.ID,
		Name:         in.Name,
		ProviderID:   provider.ID,
		Context:      in.Context,
		InputPrice:   in.InputPrice,
		OutputPrice:  in.OutputPrice,
		CachedPrice:  in.CachedPrice,
		Capabilities: db.NewJSON(caps),
	}
	if err := model.Create(ctx, &item); err != nil {
		return models.Model{}, err
	}

	for _, workspaceID := range workspaceIDs {
		if err := attachProvider(ctx, []string{workspaceID}, provider.ID); err != nil {
			return models.Model{}, err
		}
		if _, err := db.Table("workspace_models").InsertOrIgnore(ctx, db.Values{
			"workspace_id": workspaceID,
			"model_id":     item.ID,
		}); err != nil {
			return models.Model{}, err
		}
	}

	return item, nil
}

func UpdateModel(ctx context.Context, id string, in ModelUpdate) (models.Model, error) {
	current, err := GetModel(ctx, id)
	if err != nil {
		return models.Model{}, err
	}

	name := current.Name
	if value, ok := in.Name.Get(); ok && value != nil {
		name = *value
	}

	providerID := current.ProviderID
	if value, ok := in.ProviderID.Get(); ok && value != nil {
		providerID = *value
	}
	provider, err := requireProvider(ctx, providerID)
	if err != nil {
		return models.Model{}, err
	}

	contextWindow := current.Context
	if value, ok := in.Context.Get(); ok && value != nil {
		contextWindow = *value
	}
	inputPrice := current.InputPrice
	if value, ok := in.InputPrice.Get(); ok && value != nil {
		inputPrice = *value
	}
	outputPrice := current.OutputPrice
	if value, ok := in.OutputPrice.Get(); ok && value != nil {
		outputPrice = *value
	}
	cachedPrice := current.CachedPrice
	if value, ok := in.CachedPrice.Get(); ok && value != nil {
		cachedPrice = *value
	}

	caps := current.Capabilities.V
	if value, ok := in.Capabilities.Get(); ok {
		caps, err = normaliseCapabilities(value)
		if err != nil {
			return models.Model{}, err
		}
	}

	newID := current.ID
	if value, ok := in.ID.Get(); ok && value != nil {
		newID = *value
	}

	item := current
	if newID == current.ID {
		err = model.Update(ctx, &item, db.Values{
			"name":         name,
			"provider_id":  provider.ID,
			"context":      contextWindow,
			"input_price":  inputPrice,
			"output_price": outputPrice,
			"cached_price": cachedPrice,
			"capabilities": db.NewJSON(caps),
		})
		if err != nil {
			return models.Model{}, err
		}
	} else {
		item, err = renameModel(ctx, current, newID, name, provider.ID, contextWindow, inputPrice, outputPrice, cachedPrice, caps)
		if err != nil {
			return models.Model{}, err
		}
	}

	if err := ensureProviderEnabled(ctx, item.ID, provider.ID); err != nil {
		return models.Model{}, err
	}

	return item, nil
}

// renameModel replaces the primary key without ON UPDATE CASCADE, which SQLite
// does not support: the new row exists before workspace enablement and route
// targets point at it, and the old row goes last.
func renameModel(
	ctx context.Context,
	current models.Model,
	newID, name, providerID string,
	contextWindow int64,
	inputPrice, outputPrice, cachedPrice float64,
	caps []string,
) (models.Model, error) {
	var replacement models.Model

	err := db.Transaction(ctx, func(ctx context.Context) error {
		exists, err := model.Query[models.Model]().WhereEq("id", newID).Exists(ctx)
		if err != nil {
			return err
		}
		if exists {
			return apperr.New(409, fmt.Sprintf("model %q already exists", newID))
		}

		routes, err := model.Query[models.SmartRoute]().Get(ctx)
		if err != nil {
			return err
		}

		replacement = models.Model{
			ID:                newID,
			Name:              name,
			ProviderID:        providerID,
			Context:           contextWindow,
			InputPrice:        inputPrice,
			OutputPrice:       outputPrice,
			CachedPrice:       cachedPrice,
			Requests24h:       current.Requests24h,
			RoutedRequests24h: current.RoutedRequests24h,
			Capabilities:      db.NewJSON(caps),
		}
		if err := model.Create(ctx, &replacement); err != nil {
			return err
		}

		if _, err := db.Table("workspace_models").
			WhereEq("model_id", current.ID).
			Update(ctx, db.Values{"model_id": newID}); err != nil {
			return err
		}

		for _, route := range routes {
			// Copy: mutating the model's own slice would make model.Update
			// consider the new value unchanged and skip the write.
			targets := append([]string(nil), route.Targets.V...)
			changed := false
			for index, target := range targets {
				if target == current.ID {
					targets[index] = newID
					changed = true
				}
			}
			if !changed {
				continue
			}
			if err := model.Update(ctx, &route, db.Values{"targets": db.NewJSON(targets)}); err != nil {
				return err
			}
		}

		return model.Delete(ctx, &current)
	})

	return replacement, err
}

func DeleteModel(ctx context.Context, id string) error {
	item, err := GetModel(ctx, id)
	if err != nil {
		return err
	}

	return db.Transaction(ctx, func(ctx context.Context) error {
		routes, err := model.Query[models.SmartRoute]().Get(ctx)
		if err != nil {
			return err
		}

		for _, route := range routes {
			targets := route.Targets.V
			found := false
			remaining := make([]string, 0, len(targets))
			for _, target := range targets {
				if target == id {
					found = true
					continue
				}
				remaining = append(remaining, target)
			}
			if !found {
				continue
			}
			if len(remaining) == 0 {
				if err := model.Delete(ctx, &route); err != nil {
					return err
				}
				continue
			}
			if err := model.Update(ctx, &route, db.Values{"targets": db.NewJSON(remaining)}); err != nil {
				return err
			}
		}

		return model.Delete(ctx, &item)
	})
}

func requireProvider(ctx context.Context, id string) (models.Provider, error) {
	provider, err := model.Find[models.Provider](ctx, id)
	if err != nil {
		if isNotFound(err) {
			return models.Provider{}, apperr.New(422, fmt.Sprintf("unknown provider %q", id))
		}

		return models.Provider{}, err
	}

	return provider, nil
}

func normaliseCapabilities(values []string) ([]string, error) {
	if len(values) == 0 {
		return []string{}, nil
	}
	normalised, err := capabilities.Validate(values)
	if err != nil {
		return nil, apperr.New(422, err.Error())
	}

	return normalised, nil
}

// ensureProviderEnabled attaches a model's provider to every workspace where
// the model is already enabled, so the subset invariant holds after a move.
func ensureProviderEnabled(ctx context.Context, modelID, providerID string) error {
	workspaceIDs, err := db.Table("workspace_models").
		WhereEq("model_id", modelID).
		Pluck[string](ctx, "workspace_id")
	if err != nil {
		return err
	}
	if len(workspaceIDs) == 0 {
		return nil
	}

	enabled, err := db.Table("workspace_providers").
		WhereEq("provider_id", providerID).
		Pluck[string](ctx, "workspace_id")
	if err != nil {
		return err
	}
	present := make(map[string]struct{}, len(enabled))
	for _, id := range enabled {
		present[id] = struct{}{}
	}

	for _, workspaceID := range workspaceIDs {
		if _, ok := present[workspaceID]; ok {
			continue
		}
		if _, err := db.Table("workspace_providers").InsertOrIgnore(ctx, db.Values{
			"workspace_id": workspaceID,
			"provider_id":  providerID,
		}); err != nil {
			return err
		}
	}

	return nil
}
