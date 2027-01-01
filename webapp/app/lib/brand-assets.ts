/**
 * Avana's own logo and icon files keep their names when they are redrawn, and browsers keep them for a week or more
 * (next.config.mjs). Their addresses carry a digest of the files' bytes, worked out at build time, so a redrawn logo
 * gets a new address by itself and every browser fetches the new drawing at once.
 */
export const BRAND_ASSET_VERSION = process.env.NEXT_PUBLIC_AVANA_BRAND_VERSION || "2"

/** A brand file's address with the current version, e.g. `/avana-icon-32.png?v=1a2b3c4d`. */
export const brandAsset = (path: string) => `${path}?v=${BRAND_ASSET_VERSION}`
