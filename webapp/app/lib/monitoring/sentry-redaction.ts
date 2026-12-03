import type { Event } from "@sentry/core"

function urlWithoutCredentials(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin + url.pathname : undefined
  } catch {
    return value.startsWith("/") && !value.startsWith("//") ? value.split(/[?#]/, 1)[0] : undefined
  }
}

/** Keeps route and status context while stripping client and request identifiers. */
export function redactSentryEvent<T extends Event>(event: T): T {
  if (event.request) {
    const { method, url } = event.request
    event.request = { method, url: url && urlWithoutCredentials(url) }
  }
  delete event.user
  delete event.extra

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs.flatMap((crumb) => {
      if (crumb.category === "console" || crumb.category?.startsWith("ui.")) return []
      if (!crumb.data) return [crumb]
      const { url, to, from, method, status_code } = crumb.data
      const urls = Object.fromEntries(
        Object.entries({ url, to, from }).flatMap(([key, value]) => {
          const clean = typeof value === "string" ? urlWithoutCredentials(value) : undefined
          return clean ? [[key, clean]] : []
        }),
      )
      const data = {
        ...urls,
        ...(typeof method === "string" ? { method } : {}),
        ...(typeof status_code === "number" ? { status_code } : {}),
      }
      return [{ ...crumb, message: undefined, data }]
    })
  }
  return event
}
