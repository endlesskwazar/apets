package migrations

import "go.laravel.com/db"

// All are the application's migrations, which migrate runs in name order.
var All = []db.Migration{
	{Name: "0001_01_01_000000_create_gateway_tables", Run: createGatewayTables},
	{Name: "0002_01_01_000000_add_route_id_to_request_logs", Run: addRouteIDToRequestLogs},
	{Name: "0003_01_01_000000_create_route_attempts", Run: createRouteAttempts},
}
