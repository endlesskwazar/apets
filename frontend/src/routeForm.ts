import { formatContext } from '@/lib'
import type { Model, RouteRules, RouteStrategy, SmartRoute } from '@/mock'

export { formatContext }

export const CONTEXT_RE = /^(\d+(?:\.\d+)?)\s*([km])?$/i

// parseContext accepts "7k", "131K", "1m", "8192" or blank. Blank is 0 and
// invalid text is NaN, so the form can refuse to save it.
export function parseContext(value: string): number {
  const text = value.trim().replace(/[_,]/g, '')
  if (text === '') return 0
  const match = CONTEXT_RE.exec(text)
  if (!match) return Number.NaN
  const unit = match[2]?.toLowerCase()
  const scale = unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1

  return Math.round(Number(match[1]) * scale)
}

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/

export const MAX_ROUTE_TARGETS = 10
export const MAX_COOLDOWN_SECONDS = 86400

/** A blank target cooldown inherits the route cooldown; otherwise it must be a whole number 0..86400. */
export function invalidTargetCooldown(value: string | undefined): boolean {
  const text = (value ?? '').trim()
  if (text === '') return false
  if (!/^\d+$/.test(text)) return true
  return Number(text) > MAX_COOLDOWN_SECONDS
}

export type RouteDraft = {
  name: string
  workspaceId: string
  targets: string[]
  strategy: RouteStrategy
  requiredCapabilities: string[]
  minContext: string
  targetContexts: Record<string, string>
  targetCooldowns: Record<string, string>
  cooldown: string
}

export function emptyRouteDraft(workspaceId: string): RouteDraft {
  return {
    name: '',
    workspaceId,
    targets: [],
    strategy: 'failover',
    requiredCapabilities: [],
    minContext: '0',
    targetContexts: {},
    targetCooldowns: {},
    cooldown: '60',
  }
}

export function draftFromRoute(route: SmartRoute): RouteDraft {
  return {
    name: route.name,
    workspaceId: route.workspaceId,
    targets: [...route.targets],
    strategy: route.strategy,
    requiredCapabilities: [...route.rules.requireCapabilities],
    minContext: String(route.rules.minContext),
    targetContexts: Object.fromEntries(
      Object.entries(route.rules.targetContext ?? {}).map(([id, value]) => [
        id,
        String(value),
      ]),
    ),
    targetCooldowns: Object.fromEntries(
      Object.entries(route.rules.targetCooldown ?? {}).map(([id, value]) => [
        id,
        String(value),
      ]),
    ),
    cooldown: String(route.cooldownSeconds),
  }
}

/** Smaller of the model's catalog window and the draft target cap. */
export function effectiveContext(model: Model | undefined, capText: string | undefined): number {
  if (!model) return 0
  const cap = parseContext(capText ?? '')
  if (!(cap > 0)) return model.context
  if (model.context <= 0) return cap
  return Math.min(model.context, cap)
}

/** Mirrors the proxy's static rules: a target failing these never serves. */
export function excludedByRules(
  model: Model | undefined,
  requiredCapabilities: string[],
  minContextValue: number,
  targetContexts: Record<string, string>,
): boolean {
  if (!model) return false
  if (requiredCapabilities.some((capability) => !model.capabilities.includes(capability))) {
    return true
  }
  return (
    minContextValue > 0 &&
    effectiveContext(model, targetContexts[model.id]) < minContextValue
  )
}

export type RouteDraftValidation = {
  trimmedName: string
  duplicate: boolean
  minContextValue: number
  minContextInvalid: boolean
  targetLimitInvalid: boolean
  targetCooldownInvalid: boolean
  tooManyTargets: boolean
  cooldownInvalid: boolean
  valid: boolean
  rules: RouteRules
  cooldownSeconds: number
}

export function validateRouteDraft(
  draft: RouteDraft,
  routes: SmartRoute[],
  editingId?: string,
): RouteDraftValidation {
  const trimmedName = draft.name.trim()
  const duplicate = routes.some(
    (item) =>
      item.name === trimmedName &&
      item.workspaceId === draft.workspaceId &&
      item.id !== editingId,
  )
  const minContextValue = parseContext(draft.minContext)
  const minContextInvalid = Number.isNaN(minContextValue)
  const targetLimitInvalid = draft.targets.some((modelId) =>
    Number.isNaN(parseContext(draft.targetContexts[modelId] ?? '')),
  )
  const targetCooldownInvalid = draft.targets.some((modelId) =>
    invalidTargetCooldown(draft.targetCooldowns[modelId]),
  )
  const tooManyTargets = draft.targets.length > MAX_ROUTE_TARGETS
  const cooldownText = draft.cooldown.trim()
  const cooldownInvalid = cooldownText !== '' && !/^\d+$/.test(cooldownText)
  const valid =
    NAME_RE.test(trimmedName) &&
    draft.targets.length > 0 &&
    !tooManyTargets &&
    !duplicate &&
    !targetLimitInvalid &&
    !targetCooldownInvalid &&
    !minContextInvalid &&
    !cooldownInvalid

  const targetContext: Record<string, number> = {}
  for (const modelId of draft.targets) {
    const value = parseContext(draft.targetContexts[modelId] ?? '')
    if (value > 0) {
      targetContext[modelId] = value
    }
  }

  const targetCooldown: Record<string, number> = {}
  for (const modelId of draft.targets) {
    const text = (draft.targetCooldowns[modelId] ?? '').trim()
    if (text !== '') {
      targetCooldown[modelId] = Number(text)
    }
  }

  return {
    trimmedName,
    duplicate,
    minContextValue: minContextInvalid ? 0 : minContextValue,
    minContextInvalid,
    targetLimitInvalid,
    targetCooldownInvalid,
    tooManyTargets,
    cooldownInvalid,
    valid,
    rules: {
      requireCapabilities: draft.requiredCapabilities,
      minContext: minContextInvalid ? 0 : minContextValue,
      targetContext,
      targetCooldown,
    },
    cooldownSeconds: cooldownInvalid ? 0 : Number(cooldownText) || 0,
  }
}
