import { cache as reactCache } from "react"

/** `React.cache()` when the runtime provides it (the RSC server render, where repeated server reads should share one value per request), else an identity passthrough. */
export const requestCache: <A extends unknown[], R>(fn: (...args: A) => R) => (...args: A) => R =
  typeof reactCache === "function" ? reactCache : (fn) => fn
