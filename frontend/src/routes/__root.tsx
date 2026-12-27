import { Link, Outlet, createRootRoute, useRouterState } from '@tanstack/react-router'
import { useCallback, useState } from 'react'

import {
  ActivityIcon,
  BoltIcon,
  GridIcon,
  HomeIcon,
  LayersIcon,
  LogoMark,
  PanelLeftIcon,
  ServerIcon,
} from '@/components/icons'
import { Toast } from '@/components/ui'
import { StoreProvider, useStore } from '@/store'
import { ThemeMenu } from '@/theme'

export const Route = createRootRoute({ component: RootLayout })

const nav = [
  { to: '/', label: 'Overview', icon: HomeIcon },
  { to: '/usage', label: 'Usage', icon: ActivityIcon },
  { to: '/providers', label: 'Providers', icon: ServerIcon },
  { to: '/models', label: 'Models', icon: LayersIcon },
  { to: '/routes', label: 'Smart routing', icon: BoltIcon },
  { to: '/workspaces', label: 'Workspaces', icon: GridIcon },
] as const

const RAIL_KEY = 'apets.rail.collapsed'

/** Rail is expanded by default; the choice is remembered per browser. */
function useRailCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false
    try {
      return window.localStorage.getItem(RAIL_KEY) === '1'
    } catch {
      return false
    }
  })

  const toggle = useCallback(() => {
    setCollapsed((value) => {
      const next = !value
      try {
        window.localStorage.setItem(RAIL_KEY, next ? '1' : '0')
      } catch {
        /* storage unavailable: keep in-memory only */
      }
      return next
    })
  }, [])

  return { collapsed, toggle }
}

function Rail({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  return (
    <aside className={`rail ${collapsed ? 'is-collapsed' : 'is-expanded'}`}>
      <div className="rail-head">
        <Link to="/" className="rail-logo" aria-label="apets home">
          <LogoMark size={21} />
        </Link>
        <span className="rail-brand">apets</span>
        <button
          type="button"
          className="rail-toggle"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
          title={collapsed ? 'Expand menu' : 'Collapse menu'}
        >
          <PanelLeftIcon size={16} />
        </button>
      </div>

      <nav className="rail-nav" aria-label="Main">
        {nav.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="rail-link"
            activeOptions={{ exact: true }}
            activeProps={{ className: 'rail-link active' }}
            data-label={item.label}
            aria-label={item.label}
          >
            <item.icon size={19} />
            <span className="rail-label">{item.label}</span>
          </Link>
        ))}
      </nav>

      <div className="rail-spacer" />

      <ThemeMenu />
    </aside>
  )
}

function ApiBanner() {
  const { status, error, reload } = useStore()
  if (status !== 'error') return null
  return (
    <div className="api-banner" role="alert">
      <span>API unreachable{error ? `: ${error}` : ''}</span>
      <button type="button" className="btn btn-sm" onClick={() => void reload()}>
        Retry
      </button>
    </div>
  )
}

function RootLayout() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const builderActive = /^\/routes\/[^/]+\/?$/.test(pathname)
  const { collapsed, toggle } = useRailCollapsed()

  return (
    <StoreProvider>
      <div
        className={`app${collapsed ? ' rail-collapsed' : ''}${
          builderActive ? ' builder-mode' : ''
        }`}
      >
        <Rail collapsed={collapsed} onToggle={toggle} />
        <main className="main">
          <div className={`page${builderActive ? ' page-builder' : ''}`}>
            <ApiBanner />
            <Outlet />
          </div>
        </main>
        <Toast />
      </div>
    </StoreProvider>
  )
}
