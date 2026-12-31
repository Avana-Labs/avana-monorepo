/**
 * Avana's own logo and icon files keep their names when they are redrawn, and browsers keep them for a week or more
 * (next.config.mjs). Raise this number whenever any of them changes, so every browser fetches the new drawing at once.
 */
export const BRAND_ASSET_VERSION = "2"

/** A brand file's address with the current version, e.g. `/avana-icon-32.png?v=2`. */
export const brandAsset = (path: string) => `${path}?v=${BRAND_ASSET_VERSION}`
