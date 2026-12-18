"use client"

import dynamic from "next/dynamic"

/** Client-only, like the Portfolio: the wallet sessions it reads exist only in the browser. */
export const ActivityPageContent = dynamic(() =>
  import("./activity-page-client").then((module) => module.ActivityPageClient),
)
