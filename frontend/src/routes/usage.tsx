import { Outlet, createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/usage')({
  component: () => <Outlet />,
})
