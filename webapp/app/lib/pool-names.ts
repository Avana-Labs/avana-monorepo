export function readablePoolName(name: string): string {
  if (name.includes("/")) return name
  const symbols = poolSymbolsFromId(name)
  return symbols ? `${symbols[0]} / ${symbols[1]}` : name
}

export function poolSymbolsFromId(name: string): [string, string] | null {
  const parts = name.includes("/")
    ? name.replace(/\s*LP$/i, "").split("/").map((part) => part.trim())
    : name.split("-").filter((part) => /^[A-Za-z][A-Za-z0-9.]*$/.test(part) && part === part.toUpperCase())
  return parts.length >= 2 && parts[0] && parts[1] ? [parts[0], parts[1]] : null
}
