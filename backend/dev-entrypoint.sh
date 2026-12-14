#!/bin/sh
set -eu

# The module cache is a named volume; populate it from the bind-mounted go.mod
# so a dependency added on the host is available without rebuilding the image.
go mod download

attempts="${DB_MIGRATE_ATTEMPTS:-30}"
attempt=1

while [ "$attempt" -le "$attempts" ]; do
	if go run . migrate --force; then
		exec "$@"
	fi

	echo "database not ready (attempt $attempt/$attempts)" >&2
	attempt=$((attempt + 1))
	sleep 1
done

echo "database did not become ready" >&2
exit 1
