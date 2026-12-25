/** A visited address as it may be counted: a shared chat's (`/share/<token>`) without the token that opens it. */
export const withoutShareToken = (url: string) => url.replace(/\/share\/[^/?#]+/, "/share/[token]")
