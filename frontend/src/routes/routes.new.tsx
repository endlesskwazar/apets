import { createFileRoute } from '@tanstack/react-router'

import { RouteBuilderPage } from '@/routeBuilder'

export const Route = createFileRoute('/routes/new')({
  component: () => <RouteBuilderPage />,
})
