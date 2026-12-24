// Avana notifications service worker: shows a Web Push notification and opens its page on click.
// Pushes carry only a title, a body and an app path; nothing else runs here.

// A receipt's address before it moved to /activity: a notification already shown, or sent by a backend not yet
// updated, still names it (the app reads its saved links the same way, app/lib/stored-links.ts).
const currentHref = (href) => href.replace(/^\/transactions(?=[/?#]|$)/, "/activity")

self.addEventListener("push", (event) => {
  let payload
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { title: "Avana", body: event.data ? event.data.text() : "" }
  }
  const title = typeof payload.title === "string" && payload.title ? payload.title : "Avana"
  const href = typeof payload.href === "string" && payload.href.startsWith("/") ? payload.href : "/portfolio"
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof payload.body === "string" ? payload.body : "",
      icon: "/avana-icon-96.png",
      badge: "/avana-icon-64.png",
      data: { href },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const href = currentHref((event.notification.data && event.notification.data.href) || "/portfolio")
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ("focus" in client) {
          client.navigate(href)
          return client.focus()
        }
      }
      return self.clients.openWindow(href)
    }),
  )
})
