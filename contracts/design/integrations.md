# AMM parts

Each AMM part is a thin contract on the shared [`LPVault`](../src/LPVault.sol) base; the lifecycle of a
pledged position is in [the LPVault lifecycle](vault.md#lifecycle).

- [`NfpmLPVault.sol`](../src/integrations/NfpmLPVault.sol): shared by the NonfungiblePositionManager AMMs (Uniswap v3, Slipstream):
  `increaseLiquidity`, `decreaseLiquidity` then `collect` capped at the principal, `collect` for fees, and the fee view
  from the pool's fee growth.
- [`UniswapV3Integration.sol`](../src/integrations/UniswapV3Integration.sol): the canonical NFPM and factory; a pool is its address as a word.
- [`SlipstreamIntegration.sol`](../src/integrations/SlipstreamIntegration.sol): four position-manager generations; the generation is the key's high byte.
- [`UniswapV4Integration.sol`](../src/integrations/UniswapV4Integration.sol): the PositionManager of hookless pools and of pools whose hook is on
  the governance-approved list; a pool is its `PoolId`, registered first: a hookless key by anyone with `registerPool(key)`, a hooked key by
  governance with `registerHookedPool(key)`. Fees are taken in their own batch before each liquidity change.
- [`UniswapV2Integration.sol`](../src/integrations/UniswapV2Integration.sol): Uniswap v2 LP tokens, wrapped one pair per NFT by
  [`UniswapV2Positions.sol`](../src/integrations/UniswapV2Positions.sol); full range with liquidity `lp · √k / supply`, Full range markets only. Fees
  compound into the LP; `mint` and `burn` move liquidity. See [the v2 design record](uniswap-v2.md).

## Approved hooks

A hook runs inside every add, swap and donation of its pool, so a hooked pool is collateral only when governance has approved its hook
(`setHookApproval`, the governance role) and registered its exact key. The list starts with one entry,
[`LoopHook`](../src/hooks/LoopHook.sol), whose loops run in the [`LoopExecutor`](../src/hooks/LoopExecutor.sol) it names ([design record](loop-hook.md)); more hooks can be approved later under the same rules:

- **No remove-liquidity callback and no returned delta.** Approval and registration refuse a hook whose address flags set before or after remove
  liquidity, or any returns-delta flag. Withdrawals, releases and a liquidation's unwind of a pledged NFT never run hook code, and no hook can take
  tokens from a swap or an add.
- **A hooked pool has a dynamic fee and registers only with it.** `registerHookedPool` refuses a fixed-fee key and asks the hook to quote the
  pool's fee (`ILoopHook.quoteFee`), reverting without one, so a listed hooked pool always swaps. LoopHook prices it with Uniswap Labs'
  StablePair or VolatilePair fee, set per pool.
- **Removal stops new use, not exits.** Removing a hook stops new registrations and every `AaveAdapter.loop`, `deleverage` and `close` through it;
  pledged positions keep their withdraw, repay and liquidation paths.
- **Removal is fast; approval is not.** Governance removes a hook with `setHookApproval(hook, false)`, and the risk steward can remove one at once
  with the revoke-only `revokeHook` (the tighten role, like the RiskModule's other risk-reducing calls). Adding a hook stays a governance call.
