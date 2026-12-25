export const withoutShareToken = (url: string) => url.replace(/\/share\/[^/?#]+/, "/share/[token]")
