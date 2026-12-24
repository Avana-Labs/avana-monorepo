"use client"

import { lazy } from "react"

const load = () => import("./portfolio-2-client")
// Its code starts loading as this module runs, as the page's own code does, not when hydration reaches it.
if (typeof window !== "undefined") load().catch(() => undefined)

/** Client-only, like the current Portfolio: the wallet sessions it reads exist only in the browser. */
// React.lazy, not next/dynamic: a server-rendered dynamic() writes a `<link rel="preload">` for every file its manifest
// lists for the import, and the list held files the page never ran ("preloaded using link preload but not used" on
// every Portfolio load, QA 23 Dec; `product-runtime-providers.tsx`). A lazy import renders on the server and hydrates in
// place the same way, and loads only the files the page lacks.
export const Portfolio2Content = lazy(() => load().then((module) => ({ default: module.Portfolio2Client })))
