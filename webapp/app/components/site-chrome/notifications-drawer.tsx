"use client"

import { useState } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { Bell } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { IconTrigger } from "./chrome-triggers"
import { NotificationsPanel } from "./notifications-panel"
import { useUnreadNotifications } from "./unread-notifications"
import { useOneOverlay } from "./one-overlay"

/**
 * The notifications drawer: on the right edge (the left one in Arabic, where the bell is) between the header and the footer, 380px wide, flat, no overlay. It
 * closes on Escape, on a click outside and from the bell (no close or gear icon inside it, Josue, 22 Dec).
 */
export function NotificationsDrawer({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const unread = useUnreadNotifications()
  const [open, setOpen] = useState(initialOpen)
  const overlay = useOneOverlay(open, () => setOpen(false))

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen} modal={false}>
      <DialogPrimitive.Trigger asChild>
        <IconTrigger label={t("Notifications")} data-header-trigger="notifications">
          <Bell className="size-[18px]" />
          {unread > 0 ? <span aria-hidden className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-brand" /> : null}
        </IconTrigger>
      </DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={overlay.onCloseAutoFocus}
          {...overlay.instantProps}
          className="fixed bottom-8 end-0 top-12 z-40 w-[380px] max-w-[100vw] border-s border-border bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 rtl:data-[state=open]:slide-in-from-left-4 data-[state=open]:fade-in-0"
        >
          <DialogPrimitive.Title className="sr-only">{t("Notifications")}</DialogPrimitive.Title>
          <NotificationsPanel onClose={() => setOpen(false)} />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
