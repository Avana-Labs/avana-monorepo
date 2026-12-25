// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// RPC providers: each turns its credentials and a chain into an HTTP or WebSocket endpoint.

export type EndpointKind = "http" | "ws";
export type Credentials = Readonly<Record<string, string | undefined>>;

export interface RpcProvider {
  readonly id: string;
  /** The variables holding the provider's credentials, all required; each value is a secret. */
  readonly credentialNames: readonly string[];
  slug(chainId: number): string | undefined;
  /** The endpoint (a secret: it carries the credentials). Called only when every credential is set. */
  url(chainId: number, kind: EndpointKind, credentials: Credentials): string;
}

export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

/** A credential placed in a host name or path: refused unless it is a plain token (it is never echoed). */
function token(credentials: Credentials, name: string, pattern: RegExp): string {
  const v = credentials[name]?.trim();
  if (!v) throw new ProviderConfigError(`${name} is not set`);
  if (!pattern.test(v)) throw new ProviderConfigError(`${name} has characters an endpoint cannot carry`);
  return v;
}

const scheme = (kind: EndpointKind) => (kind === "http" ? "https" : "wss");

export const alchemy: RpcProvider = {
  id: "alchemy",
  credentialNames: ["ALCHEMY_API_KEY"],
  slug: (chainId) => ({ 1: "eth-mainnet", 11155111: "eth-sepolia", 8453: "base-mainnet", 84532: "base-sepolia" })[chainId],
  url(chainId, kind, credentials) {
    const key = token(credentials, "ALCHEMY_API_KEY", /^[A-Za-z0-9_-]+$/);
    return `${scheme(kind)}://${this.slug(chainId)}.g.alchemy.com/v2/${key}`;
  },
};

export const quicknode: RpcProvider = {
  id: "quicknode",
  credentialNames: ["QUICKNODE_ENDPOINT_NAME", "QUICKNODE_TOKEN"],
  slug: (chainId) => ({ 1: "", 11155111: "ethereum-sepolia", 8453: "base-mainnet", 84532: "base-sepolia" })[chainId],
  url(chainId, kind, credentials) {
    const name = token(credentials, "QUICKNODE_ENDPOINT_NAME", /^[a-z0-9-]+$/i);
    const t = token(credentials, "QUICKNODE_TOKEN", /^[A-Za-z0-9_-]+$/);
    const slug = this.slug(chainId);
    return `${scheme(kind)}://${name}${slug ? `.${slug}` : ""}.quiknode.pro/${t}`;
  },
};

export const PROVIDERS: Readonly<Record<string, RpcProvider>> = { alchemy, quicknode };
export const DEFAULT_PROVIDER_ORDER: readonly string[] = ["alchemy", "quicknode"];

export const configured = (p: RpcProvider, credentials: Credentials) => p.credentialNames.every((n) => !!credentials[n]?.trim());
