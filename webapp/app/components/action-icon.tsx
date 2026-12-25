import type { LucideIcon } from "@/app/components/icons"
import {
  AlertTriangle,
  ArrowShrink,
  ArrowUpRight,
  ArrowUpRightStack,
  Circle,
  CircleArrowUp,
  CircleArrowOutDownRight,
  CircleArrowOutUpLeft,
  Coins,
  Info,
  Layers3,
  Search,
  EnteringGeoFence,
  Gift,
  LayerSendBackward,
  LeavingGeoFence,
  LifeBuoy,
  Repeat2,
  SquareLock02,
  Unlock,
  X,
} from "@/app/components/icons"

const ACTION_ICONS: Record<string, LucideIcon> = {
  deposit: EnteringGeoFence,
  supply: EnteringGeoFence,
  pledge: SquareLock02,
  borrow: CircleArrowOutDownRight,
  repay: CircleArrowOutUpLeft,
  withdraw: LeavingGeoFence,
  loop: ArrowUpRightStack,
  deleverage: ArrowShrink,
  close: X,
  swap: Repeat2,
  stake: CircleArrowUp,
  claim: Gift,
  "collect fees": Gift,
  collect: Coins,
  details: ArrowUpRight,
  cooldown: Circle,
  unstake: Unlock,
  remove: LayerSendBackward,
  manage: ArrowUpRight,
  "review risk": AlertTriangle,
  "request support": LifeBuoy,
  view: Info,
  markets: Search,
  about: Info,
  "get lp": Layers3,
}

function actionIconFor(label: string): LucideIcon | undefined {
  const key = label.trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(ACTION_ICONS, key) ? ACTION_ICONS[key] : undefined
}

export function hasActionIcon(label: string): boolean {
  return actionIconFor(label) !== undefined
}

/** Renders the directional icon for an action label, or nothing if unmapped. */
export function ActionIcon({ label, className, strokeWidth = 2.1 }: { label: string; className?: string; strokeWidth?: number }) {
  const Icon = actionIconFor(label)
  return Icon ? <Icon className={className} strokeWidth={strokeWidth} aria-hidden="true" /> : null
}
