"use client"

import { Dialog as DialogPrimitive } from "radix-ui"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { NotificationsPanel } from "./notifications-panel"
import { focusPanelOnOpen, usePanelDismiss, type PanelControl } from "./use-deferred-panel"

/** It closes on Escape, on a click outside and from the bell (no close or gear icon inside it). */
export function NotificationsDrawer({ control }: { control: PanelControl }) {
  const { t } = useTranslation()
  const dismiss = usePanelDismiss(control)

  return (
    <DialogPrimitive.Root open={control.open} onOpenChange={control.onOpenChange} modal={false}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={focusPanelOnOpen}
          {...dismiss}
          {...control.overlay.instantProps}
          className="fixed bottom-8 end-0 top-12 z-40 w-[380px] max-w-[100vw] border-s border-border bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 rtl:data-[state=open]:slide-in-from-left-4 data-[state=open]:fade-in-0"
        >
          <DialogPrimitive.Title className="sr-only">{t("Notifications")}</DialogPrimitive.Title>
          <NotificationsPanel onClose={() => control.onOpenChange(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
