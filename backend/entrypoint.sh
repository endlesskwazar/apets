#!/bin/sh
set -eu

attempts="${DB_MIGRATE_ATTEMPTS:-30}"
attempt=1

while [ "$attempt" -le "$attempts" ]; do
	if ./apets migrate --force; then
		exec ./apets
	fi

	echo "database not ready (attempt $attempt/$attempts)" >&2
	attempt=$((attempt + 1))
	sleep 1
done

echo "database did not become ready" >&2
exit 1
