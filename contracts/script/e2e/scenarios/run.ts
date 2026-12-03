// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Scenario runner of the local rehearsal: scripted actors against the deployment of contracts/deployments-local/<network>
// (anvil with --auto-impersonate, so every actor sends unlocked). Each scenario ends pass, fail or not-run; a not-run
// names the missing piece (for example no listed market while the concentrated-liquidity LPOracle has not landed).
// Results: deployments-local/<network>/scenarios.json. Every fail is also appended, with its numbers, to the findings
// file named by E2E_FINDINGS when it is set (an internal research file, outside the repository).
//
// Usage, from contracts/:  node script/e2e/scenarios/run.ts --network anvil [--only <name>]

import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Address, encodeFunctionData, parseAbi } from "viem";
import {
  ACTORS,
  type Outcome,
  type Result,
  type Scenario,
  aave,
  client,
  config,
  ctx,
  arg,
  manifest,
  network,
  out,
  read,
  send,
  wallet,
  world,
} from "./context.ts";
import { exoticScenarios } from "./exotic.ts";
import { marketScenarios } from "./market.ts";
import { OCR2_ABI, transmit } from "./ocr2.ts";

const only = arg("only");

const ERC20 = parseAbi([
  "function mint(address,uint256)",
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);
const SPOKE = parseAbi([
  "function getReserveId(address hub, uint256 assetId) view returns (uint256)",
  "function supply(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
  "function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
]);
const HUB = parseAbi([
  "function getAssetId(address underlying) view returns (uint256)",
  "function getAddedAssets(uint256 assetId) view returns (uint256)",
  "function getAddedShares(uint256 assetId) view returns (uint256)",
  "function previewRemoveByShares(uint256 assetId, uint256 shares) view returns (uint256)",
  "function getSpokeAddedAssets(uint256 assetId, address spoke) view returns (uint256)",
  "function getSpokeConfig(uint256 assetId, address spoke) view returns ((uint40 addCap, uint40 drawCap, uint24 riskPremiumThreshold, bool active, bool halted))",
  "function getAssetLiquidity(uint256 assetId) view returns (uint256)",
]);
const ACCESS_MANAGER = parseAbi([
  "function schedule(address target, bytes data, uint48 when) returns (bytes32 operationId, uint32 nonce)",
  "function cancel(address caller, address target, bytes data) returns (uint32 nonce)",
  "function hashOperation(address caller, address target, bytes data) pure returns (bytes32)",
  "function getSchedule(bytes32 id) view returns (uint48)",
]);
const RISK_MODULE = parseAbi(["function addKeeper(address keeper)"]);

const accessManager = manifest.avana.accessManager.address as Address;
const riskModule = manifest.avana.integrations[0]?.riskModule.address as Address | undefined;

const scenarios: Scenario[] = [
  {
    name: "lender supplies and withdraws on every Lend Spoke (Aave V4 shares = assets)",
    async run() {
      const numbers: Record<string, string> = {};
      const assets = config.aavePayload?.debtAssets ?? [];
      if (!aave.spokes || assets.length === 0) return { ok: false, detail: "no Aave payload executed (06_AaveDeploymentPayload)" };
      for (const h of config.aavePayload.hubs) {
        const hub = aave.hubs[h.label].proxy as Address;
        const lend = aave.spokes[h.lendSpoke].proxy as Address;
        for (const a of assets) {
          // An asset with `hubs` is only on those Hubs (06_AaveDeploymentPayload).
          if (a.hubs && !a.hubs.includes(h.label)) continue;
          const token = world.tokens[a.symbol] as Address;
          const assetId = await read(hub, HUB, "getAssetId", [token]);
          const reserveId = await read(lend, SPOKE, "getReserveId", [hub, assetId]);
          // 1,000,000 units, or half the Lend Spoke's add-cap headroom when that is less (the world's own Lend supply and
          // the faucet's grants fill part of the cap). A cap of 2^40 - 1 is no cap.
          const unit = 10n ** BigInt(a.decimals);
          const { addCap } = (await read(hub, HUB, "getSpokeConfig", [assetId, lend])) as { addCap: number };
          const spokeAdded = (await read(hub, HUB, "getSpokeAddedAssets", [assetId, lend])) as bigint;
          const headroom = BigInt(addCap) === 2n ** 40n - 1n ? 2n ** 255n : BigInt(addCap) * unit - spokeAdded;
          const half = (headroom / 2n / unit) * unit;
          const amount = 1_000_000n * unit < half ? 1_000_000n * unit : half;
          if (amount <= 0n) return { ok: false, detail: `${h.label} ${a.symbol}: no add-cap headroom on ${h.lendSpoke} (cap ${addCap}, added ${spokeAdded})`, numbers };
          const steps = [
            await send(ACTORS.deployer!, token, ERC20, "mint", [ACTORS.lender, amount]),
            await send(ACTORS.lender!, token, ERC20, "approve", [lend, amount]),
            await send(ACTORS.lender!, lend, SPOKE, "supply", [reserveId, amount, ACTORS.lender]),
          ];
          // Read at pinned blocks: the block before the supply and the supply's block. The assets added before it earn
          // interest between the two (open borrows, such as the faucet's starter loans), so the change is the amount
          // plus that interest: the shares added before, priced at the supply block's index, less their assets before.
          // What remains is the share rounding of the supply (shares minted rounded down, assets rounded down twice):
          // 0 to 2 units below the amount while the index is below 2.
          const at = steps[2].receipt?.blockNumber;
          if (at === undefined) return { ok: false, detail: `${h.label} ${a.symbol}: supply ${steps[2].error}`, numbers };
          const readAt = (fn: string, args: readonly unknown[], blockNumber: bigint) =>
            client.readContract({ address: hub, abi: HUB, functionName: fn as any, args: args as any, blockNumber }) as Promise<bigint>;
          const before = await readAt("getAddedAssets", [assetId], at - 1n);
          const sharesBefore = await readAt("getAddedShares", [assetId], at - 1n);
          const after = await readAt("getAddedAssets", [assetId], at);
          const interest = (await readAt("previewRemoveByShares", [assetId, sharesBefore], at)) - before;
          const supplied = after - before - interest;
          // withdraw(amount) right after supply(amount) returns the whole amount; withdraw(max) is the fallback check.
          const exact = await send(ACTORS.lender!, lend, SPOKE, "withdraw", [reserveId, amount, ACTORS.lender]);
          const balBefore = (await read(token, ERC20, "balanceOf", [ACTORS.lender])) as bigint;
          const w = exact.ok ? exact : await send(ACTORS.lender!, lend, SPOKE, "withdraw", [reserveId, 2n ** 256n - 1n, ACTORS.lender]);
          const bal = (await read(token, ERC20, "balanceOf", [ACTORS.lender])) as bigint;
          const got = bal - balBefore + (exact.ok ? amount : 0n);
          numbers[`${h.label}.${a.symbol}`] =
            `added ${before} -> ${after} (blocks ${at - 1n}, ${at}); interest ${interest}; supplied ${supplied} of ${amount}; withdraw(amount) ${exact.ok ? "ok" : exact.error.slice(0, 60)}; withdraw(max) ${w.ok ? "ok" : w.error}; received ${got} of ${amount}`;
          const addedOk = supplied <= amount && supplied + 2n >= amount;
          if (!steps.every((s) => s.ok) || !w.ok || !addedOk || got + 1n < amount) {
            const why = addedOk ? "" : `added ${after - before} = interest ${interest} + ${supplied}, not the supplied ${amount}`;
            return { ok: false, detail: `${h.label} ${a.symbol}: ${why} ${steps.map((s) => s.error).join(" ")} ${w.error}`.trim(), numbers };
          }
        }
      }
      return { ok: true, detail: `${Object.keys(numbers).length} (Hub, asset) pairs`, numbers };
    },
  },
  {
    // The governance Safe schedules a governed call on the AccessManager (its execution delay applies); the DAO, the
    // manager's admin and the guardian of every role, can cancel it, and the Emergency Guardian cannot.
    name: "a governance operation scheduled on the AccessManager can be cancelled by the Aave governance executor, not by the Emergency Guardian",
    async run() {
      if (!riskModule) return { ok: false, detail: "no integration in the manifest" };
      const safe = ACTORS.governanceSafe!;
      const payload = encodeFunctionData({ abi: RISK_MODULE, functionName: "addKeeper", args: [ACTORS.attacker!] });
      const s = await send(safe, accessManager, ACCESS_MANAGER, "schedule", [riskModule, payload, 0]);
      const id = await read(accessManager, ACCESS_MANAGER, "hashOperation", [safe, riskModule, payload]);
      const at = await read(accessManager, ACCESS_MANAGER, "getSchedule", [id]);
      const byGuardian = await send(ACTORS.emergencyGuardian!, accessManager, ACCESS_MANAGER, "cancel", [safe, riskModule, payload]);
      const byDao = await send(ACTORS.aaveExecutor!, accessManager, ACCESS_MANAGER, "cancel", [safe, riskModule, payload]);
      const after = await read(accessManager, ACCESS_MANAGER, "getSchedule", [id]);
      const numbers = {
        schedule: s.ok ? `scheduled for ${at}` : s.error,
        guardianCancel: byGuardian.ok ? "SUCCEEDED" : "reverted",
        daoCancel: byDao.ok ? "ok" : byDao.error,
        scheduledAfter: String(after),
      };
      const ok = s.ok && Number(at) > 0 && !byGuardian.ok && byDao.ok && Number(after) === 0;
      return { ok, detail: ok ? "" : `${s.error} ${byDao.error}`.trim(), numbers };
    },
  },
  {
    name: "a Chainlink OCR2 feed moves only by a signed report; round ID and updatedAt follow, then age",
    async run() {
      const feeds = world.feeds?.WETH as Record<string, Address> | undefined;
      if (!feeds?.primaryAggregator) return { ok: false, detail: "no OCR2 feed in world.json" };
      const proxy = feeds.primary!;
      const before = (await read(proxy, OCR2_ABI, "latestRoundData")) as readonly [bigint, bigint, bigint, bigint, bigint];
      const crash = (before[1] * 4n) / 10n; // a 60 % crash
      const hash = await transmit(client, wallet, feeds.primaryAggregator, crash);
      const r = await client.waitForTransactionReceipt({ hash });
      const after = (await read(proxy, OCR2_ABI, "latestRoundData")) as readonly [bigint, bigint, bigint, bigint, bigint];
      await client.request({ method: "evm_increaseTime" as any, params: [90_000] as any });
      await client.request({ method: "evm_mine" as any, params: [] as any });
      const aged = (await read(proxy, OCR2_ABI, "latestRoundData")) as readonly [bigint, bigint, bigint, bigint, bigint];
      const now = (await client.getBlock()).timestamp;
      const numbers = {
        before: `round ${before[0]} answer ${before[1]} updatedAt ${before[3]}`,
        after: `round ${after[0]} answer ${after[1]} updatedAt ${after[3]} (transmit gas ${r.gasUsed})`,
        aged: `round ${aged[0]} age ${now - aged[3]} s`,
      };
      const ok = r.status === "success" && after[1] === crash && after[0] === before[0] + 1n && aged[3] === after[3] && now - aged[3] >= 90_000n;
      return { ok, detail: ok ? "WETH/USD primary: -60 % by report, then 25 h stale" : "unexpected round data", numbers };
    },
  },
  // The market scenarios (market.ts), each with `needs: "market"`.
  ...marketScenarios(ctx),
  // The exotic pass's two (exotic.ts), when its markets are listed.
  ...exoticScenarios(ctx),
];

async function main() {
  // Every scripted actor gets 1,000 ETH for gas (anvil's balance RPC; nothing else changes state).
  for (const a of Object.values(ACTORS)) {
    await client.request({ method: "anvil_setBalance" as any, params: [a, "0x3635C9ADC5DEA00000"] as any }).catch(() => undefined);
  }
  const results: Result[] = [];
  const marketsListed = (manifest.markets as unknown[]).length > 0;
  for (const s of scenarios) {
    if (only && !s.name.includes(only)) continue;
    if (s.needs === "market" && !marketsListed) {
      results.push({
        name: s.name,
        outcome: "not-run",
        detail: "no market listed in the manifest",
      });
      continue;
    }
    try {
      const r = await s.run();
      results.push({ name: s.name, outcome: r.ok ? "pass" : "fail", detail: r.detail, ...(r.numbers ? { numbers: r.numbers } : {}) });
    } catch (e) {
      results.push({ name: s.name, outcome: "fail", detail: (e as Error).message.split("\n")[0]! });
    }
  }
  writeFileSync(join(out, "scenarios.json"), `${JSON.stringify(results, null, 2)}\n`);
  const findings = process.env.E2E_FINDINGS;
  for (const r of results) {
    process.stdout.write(`${r.outcome.toUpperCase().padEnd(8)} ${r.name}${r.detail ? ` — ${r.detail}` : ""}\n`);
    if (r.numbers) for (const [k, v] of Object.entries(r.numbers)) process.stdout.write(`           ${k}: ${v}\n`);
    if (findings && r.outcome === "fail") {
      appendFileSync(findings, `\n### ${new Date().toISOString()} ${network}: ${r.name}\n\n- Outcome: fail — ${r.detail}\n${Object.entries(r.numbers ?? {}).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n`);
    }
  }
  const n = (o: Outcome) => results.filter((r) => r.outcome === o).length;
  process.stdout.write(`\n${n("pass")} passed, ${n("fail")} failed, ${n("not-run")} not run\n`);
  if (n("fail") > 0) process.exitCode = 1;
}

main().catch((e: unknown) => {
  process.stderr.write(`${(e as Error).message}\n`);
  process.exit(1);
});
