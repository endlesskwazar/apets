package services

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"go.laravel.com/db"

	apperr "app/errors"
)

func isNotFound(err error) bool {
	var notFound *db.NotFoundError

	return errors.As(err, &notFound)
}

func unknown(kind, id string) error {
	return apperr.New(404, fmt.Sprintf("unknown %s %q", kind, id))
}

// requireWorkspaces validates a list of workspace ids, keeping order and
// dropping duplicates.
func requireWorkspaces(ctx context.Context, ids []string) ([]string, error) {
	unique := dedupe(ids)
	if len(unique) == 0 {
		return nil, nil
	}

	found, err := db.Table("workspaces").WhereIn("id", unique).Pluck[string](ctx, "id")
	if err != nil {
		return nil, err
	}

	existing := make(map[string]struct{}, len(found))
	for _, id := range found {
		existing[id] = struct{}{}
	}

	missing := make([]string, 0)
	for _, id := range unique {
		if _, ok := existing[id]; !ok {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)

		return nil, apperr.New(422, "unknown workspace(s): "+strings.Join(missing, ", "))
	}

	return unique, nil
}
