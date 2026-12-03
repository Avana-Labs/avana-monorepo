// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Aave Hub and Spoke upgrades and the Avana AccessManager's role and operation events.

import { ponder } from "ponder:registry";
import schema from "ponder:schema";
import { AAVE_HUB_SOURCES, AAVE_SPOKE_SOURCES } from "../config/aaveSources.ts";
import { logOnly } from "../lib/logOnly.ts";
import { recordLog } from "../lib/record.ts";

const UPGRADEABLE = [...AAVE_SPOKE_SOURCES.map((c) => [c, "AaveSpoke"] as const), ...AAVE_HUB_SOURCES.map((c) => [c, "AaveHub"] as const)];

for (const [contract, kind] of UPGRADEABLE) {
  ponder.on(`${contract}:Upgraded`, async ({ event, context }) => {
    const p = await recordLog(event, context, `${kind}.Upgraded`);
    const row = { implementation: event.args.implementation, changedBlock: p.blockNumber };
    await context.db
      .insert(schema.implementation)
      .values({ chainId: p.chainId, proxy: event.log.address, ...row })
      .onConflictDoUpdate(row);
  });
}

logOnly("AccessManager", [
  "RoleGranted",
  "RoleRevoked",
  "RoleLabel",
  "RoleAdminChanged",
  "RoleGuardianChanged",
  "RoleGrantDelayChanged",
  "TargetFunctionRoleUpdated",
  "TargetAdminDelayUpdated",
  "TargetClosed",
  "OperationScheduled",
  "OperationExecuted",
  "OperationCanceled",
]);
