// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Registers the SIWE → JWT issuer so `ctx.auth.getUserIdentity()` is populated from the JWTs minted by the web app's /api/siwe/verify route. */
const issuer = (process.env.SIWE_JWT_ISSUER ?? "http://localhost:3000").replace(/\/+$/, "")

export default {
  providers: [
    {
      domain: issuer,
      applicationID: "convex",
    },
  ],
}
