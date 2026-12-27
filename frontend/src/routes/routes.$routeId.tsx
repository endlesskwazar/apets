import { createFileRoute, useParams } from '@tanstack/react-router'

import { RouteBuilderPage } from '@/routeBuilder'

export const Route = createFileRoute('/routes/$routeId')({
  component: EditRouteBuilder,
})

function EditRouteBuilder() {
  const { routeId } = useParams({ from: '/routes/$routeId' })
  return <RouteBuilderPage routeId={routeId} />
}
