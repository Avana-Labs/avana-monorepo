"use client"

import dynamic from "next/dynamic"

/** Client-only, like the current Portfolio: the wallet sessions it reads exist only in the browser. */
export const Portfolio2Content = dynamic(() =>
  import("./portfolio-2-client").then((module) => module.Portfolio2Client),
)
