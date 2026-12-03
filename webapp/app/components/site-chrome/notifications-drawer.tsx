"use client"

import { useState } from "react"
import { Dialog as DialogPrimitive } from "radix-ui"
import { Bell } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { IconTrigger } from "./chrome-triggers"
import { NotificationsPanel } from "./notifications-panel"
import { useUnreadNotifications } from "./unread-notifications"

/** Opens the Settings panel (the gear in the drawer goes to the alerts that drive these notifications). */
function openSettingsPanel() {
  document.querySelector<HTMLButtonElement>('[data-header-trigger="settings"]')?.click()
}

/**
 * The notifications drawer: on the right edge between the header and the footer, 380px wide, flat, no overlay. It
 * closes on Escape, on a click outside and from its close button.
 */
export function NotificationsDrawer({ initialOpen = false }: { initialOpen?: boolean }) {
  const { t } = useTranslation()
  const unread = useUnreadNotifications()
  const [open, setOpen] = useState(initialOpen)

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
          className="fixed bottom-8 right-0 top-12 z-40 w-[380px] max-w-[100vw] border-s border-border bg-background outline-none data-[state=open]:animate-in data-[state=open]:slide-in-from-right-4 data-[state=open]:fade-in-0"
        >
          <DialogPrimitive.Title className="sr-only">{t("Notifications")}</DialogPrimitive.Title>
          <NotificationsPanel
            onClose={() => setOpen(false)}
            onOpenSettings={() => {
              setOpen(false)
              window.setTimeout(openSettingsPanel, 0)
            }}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
