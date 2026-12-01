// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The Ponder contract names Aave V4 Hubs and Spokes and vault tokens are indexed under. One contract can
// match several sources (a manifest Spoke is also announced by its Hub's `AddSpoke`), so every handler registers on
// each name, records the log once under the contract's own kind (`AaveSpoke.<Event>`, `VaultToken.<Event>`) and
// acts only on the first delivery (`recordLog(...).fresh`).

/**
 * - `AaveSpoke`: the manifest's Lend and CDP Spokes, from their deployment blocks.
 * - `AaveSpokeAdded`: every Spoke a manifest Hub adds with `AddSpoke`, so a Lend or CDP Spoke added later is followed.
 */
export const AAVE_SPOKE_SOURCES = ["AaveSpoke", "AaveSpokeAdded"] as const;

/** `AaveHub`: the manifest's Hubs, from their deployment blocks. */
export const AAVE_HUB_SOURCES = ["AaveHub"] as const;

/** `VaultTokenListed`: the manifest's vault tokens. `VaultToken`: every one a RiskModule activates. */
export const VAULT_TOKEN_SOURCES = ["VaultTokenListed", "VaultToken"] as const;
