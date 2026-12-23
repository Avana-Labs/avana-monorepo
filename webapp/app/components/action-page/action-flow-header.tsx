"use client"

import { useState } from "react"
import Link from "next/link"
import { BrandIcon, BrandLogo } from "@/app/components/brand-logo"
import { PageCloseButton } from "@/app/components/page-close-button"
import type { ActionStage } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"

const ACTION_FLOW_STEPS = ["Select", "Configure", "Review", "Confirm"] as const

function actionFlowStepIndex(stage: ActionStage) {
  if (stage === "select") return 0
  if (stage === "configure" || stage === "error") return 1
  if (stage === "review") return 2
  return 3
}

/** Flows without a Select stage (swap picks assets inline) count only their own steps. */
function flowSteps(hasSelectStep: boolean) {
  return hasSelectStep ? ACTION_FLOW_STEPS : ACTION_FLOW_STEPS.slice(1)
}

/**
 * The top bar of a full-page action (/swap and /actions/*) below the site header's breakpoint. The step and its
 * progress bar are for phones only: from md up the page shows the card without a stepper (2 Dec 2026). The logo and
 * Close show at every width below lg, so a tablet can leave the flow too until the site header takes over (M15).
 */
export function ActionFlowHeader({
  stage,
  onClose,
  hasSelectStep,
}: {
  stage: ActionStage
  onClose: () => void
  /** Whether the flow counts its picker; by default only once the picker was shown, so a form that opens ready is step 1 (S7-72). */
  hasSelectStep?: boolean
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState(stage === "select")
  if (stage === "select" && !picked) setPicked(true)
  const countsPicker = hasSelectStep ?? (picked || stage === "select")
  const steps = flowSteps(countsPicker)
  const activeIndex = Math.max(0, actionFlowStepIndex(stage) - (countsPicker ? 0 : 1))
  const activeStep = steps[activeIndex]!
  const progress = ((activeIndex + 1) / steps.length) * 100
  const stepText = t("Step {current} of {total} · {label}")
    .replace("{current}", String(activeIndex + 1))
    .replace("{total}", String(steps.length))
    .replace("{label}", t(activeStep))

  return (
    <header className="sticky top-0 z-40 flex h-14 items-center border-b border-border bg-background px-4 text-foreground sm:px-6 lg:hidden">
      <Link href="/" aria-label={t("Home")} title={t("Home")} className="inline-flex min-w-0 items-center">
        <BrandIcon mono className="xl:hidden" />
        <BrandLogo className="hidden xl:inline-flex" />
      </Link>

      <div
        className="pointer-events-none absolute left-1/2 w-[min(520px,calc(100%-128px))] -translate-x-1/2 text-center sm:w-[min(560px,calc(100%-192px))] md:hidden"
        data-testid="action-flow-step"
      >
        <div className="truncate text-[13px] font-medium leading-none text-foreground sm:text-sm">{stepText}</div>
        <div className="mx-auto mt-1.5 h-1 w-full max-w-[180px] overflow-hidden rounded-full bg-muted sm:max-w-[520px]">
          <div
            className="h-full rounded-full bg-brand transition-[width] duration-500 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <PageCloseButton onClick={onClose} className="ml-auto" />
    </header>
  )
}
