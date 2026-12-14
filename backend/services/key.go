package services

import (
	"context"
	"fmt"

	"go.laravel.com/db"
	"go.laravel.com/model"

	apperr "app/errors"
	"app/models"
)

func GetKey(ctx context.Context, id string) (models.APIKey, error) {
	key, err := model.Find[models.APIKey](ctx, id)
	if err != nil {
		if isNotFound(err) {
			return models.APIKey{}, unknown("key", id)
		}

		return models.APIKey{}, err
	}

	return key, nil
}

func ListKeys(ctx context.Context, workspaceID string) ([]models.APIKey, error) {
	query := model.Query[models.APIKey]().OrderByDesc("created_at")
	if workspaceID != "" {
		query = query.WhereEq("workspace_id", workspaceID)
	}

	return query.Get(ctx)
}

// CreateKey returns the row and the one-and-only copy of the plaintext secret.
func CreateKey(ctx context.Context, in KeyCreate) (models.APIKey, string, error) {
	exists, err := model.Query[models.Workspace]().WhereEq("id", in.WorkspaceID).Exists(ctx)
	if err != nil {
		return models.APIKey{}, "", err
	}
	if !exists {
		return models.APIKey{}, "", apperr.New(422, fmt.Sprintf("unknown workspace %q", in.WorkspaceID))
	}

	secret := NewSecret()
	key := models.APIKey{
		ID:          NewID(),
		WorkspaceID: in.WorkspaceID,
		Name:        in.Name,
		KeyHash:     HashSecret(secret),
		KeyMasked:   MaskAPIKey(secret),
	}
	if err := model.Create(ctx, &key); err != nil {
		return models.APIKey{}, "", err
	}

	return key, secret, nil
}

func UpdateKey(ctx context.Context, id string, in KeyUpdate) (models.APIKey, error) {
	key, err := GetKey(ctx, id)
	if err != nil {
		return models.APIKey{}, err
	}

	if name, ok := in.Name.Get(); ok && name != nil {
		if err := model.Update(ctx, &key, db.Values{"name": *name}); err != nil {
			return models.APIKey{}, err
		}
	}

	return key, nil
}

func DeleteKey(ctx context.Context, id string) error {
	key, err := GetKey(ctx, id)
	if err != nil {
		return err
	}

	return model.Delete(ctx, &key)
}

// ResolveKey returns the key a presented secret belongs to, or nil when the
// secret is unknown or was revoked.
func ResolveKey(ctx context.Context, secret string) (*models.APIKey, error) {
	key, err := model.Query[models.APIKey]().
		WhereEq("key_hash", HashSecret(secret)).
		First(ctx)
	if err != nil {
		if isNotFound(err) {
			return nil, nil
		}

		return nil, err
	}

	return &key, nil
}
