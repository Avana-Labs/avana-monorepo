// Avana notifications service worker: shows a Web Push notification and opens its page on click.
// Pushes carry only a title, a body and an app path; nothing else runs here.

// A page's address before it moved (a receipt to /activity, Swap to /actions/swap, Loop to /leverage): a
// notification already shown, or sent by a backend not yet updated, still names it (the app reads its saved links the
// same way, app/lib/stored-links.ts). A market's old address holds an id this worker cannot turn into today's, so it
// opens the market's list.
const currentHref = (href) =>
  href
    .replace(/^\/transactions(?=[/?#]|$)/, "/activity")
    .replace(/^\/swap(?=[/?#]|$)/, "/actions/swap")
    .replace(/^\/(?:earn\/assets|lend\/markets|hub\/assets)(?:[/?#].*)?$/, "/earn")
    .replace(/^\/borrow\/(?:assets|collateral|markets)(?:[/?#].*)?$/, "/borrow")
    .replace(/^\/loop\/markets(?:[/?#].*)?$/, "/leverage")
    .replace(/^\/loop(?=[/?#]|$)/, "/leverage")

/** A page of this app, never another site ("//host" is one); anything else opens the Portfolio. */
const appHref = (href) => (typeof href === "string" && /^\/(?![/\\])/.test(href) ? currentHref(href) : "/portfolio")

self.addEventListener("push", (event) => {
  let payload
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { title: "Avana", body: event.data ? event.data.text() : "" }
  }
  const title = typeof payload.title === "string" && payload.title ? payload.title : "Avana"
  const href = appHref(payload.href)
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
  const href = appHref(event.notification.data && event.notification.data.href)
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
