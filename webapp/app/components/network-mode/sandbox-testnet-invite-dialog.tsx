"use client"

import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "@/app/components/icons"
import { OVERLAY_SCRIM_CLASS } from "@/app/components/card-surface-tokens"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The invitation card: the search pop-up's blurred backdrop and a small card. Radix keeps focus inside it and closes it
 * on Escape or a click on the backdrop; the close button, Escape and the backdrop all count as a dismissal.
 */
export function SandboxTestnetInviteDialog({ onDismiss, onEnter }: { onDismiss: () => void; onEnter: () => void }) {
  const { t } = useTranslation()
  return (
    <DialogPrimitive.Root open onOpenChange={(next) => (next ? undefined : onDismiss())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className={`fixed inset-0 z-50 ${OVERLAY_SCRIM_CLASS} data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none`}
        />
        <DialogPrimitive.Content
          data-testid="sandbox-testnet-invite"
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-32px)] max-w-[400px] -translate-x-1/2 -translate-y-1/2 rounded-radius-xl border border-border bg-background p-6 shadow-[0_24px_80px_rgba(15,23,42,0.22)] duration-200 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none"
        >
          <DialogPrimitive.Close
            aria-label={t("Dismiss")}
            className="absolute right-3.5 top-3.5 inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-4" aria-hidden />
          </DialogPrimitive.Close>
          <DialogPrimitive.Title className="pe-8 text-[17px] font-medium leading-6 tracking-[-0.01em] text-foreground">
            {t("You've spent some time in Sandbox.")}
          </DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-2 text-[14px] leading-5 text-muted-foreground">
            {t("Try the real testnet on Ethereum Sepolia: every action is a real transaction.")}
          </DialogPrimitive.Description>
          <button
            type="button"
            onClick={onEnter}
            className="mt-6 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-brand px-6 text-[15px] font-semibold text-brand-foreground shadow-elev-1 transition-colors hover:bg-brand/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("Enter the real experience")}
          </button>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
