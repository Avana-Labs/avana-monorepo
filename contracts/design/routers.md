# Routers design record

Avana Labs' decisions on how the app sends an action: through which contract, with how many wallet prompts, and how the front-end fee rides in the same transaction. The record gives the reasons, a worked example and Avana Labs' answer to each objection it considered.

## Thesis

Every app action except a swap is one call to one of Avana's two routers, signed by the wallet that acts:

- **`AvanaBorrowRouter`** ([`src/routers/AvanaBorrowRouter.sol`](../src/routers/AvanaBorrowRouter.sol)): pledge, add liquidity, withdraw collateral, borrow, repay, repay with collateral, LP fee claims, and the Loop product's loop, deleverage and close, all through the AaveAdapter.
- **`AvanaActionRouter`** ([`src/routers/AvanaActionRouter.sol`](../src/routers/AvanaActionRouter.sol)): Lend supply and withdraw, Umbrella stake, unstake and reward claims.

A swap is a CoW Protocol order, with the front-end fee as the order's partner fee (decision 12). No Avana contract takes part in it.

A wallet gives at most one signature and sends one transaction per action, and the fee is paid inside that transaction. This is the app's only path. It does not depend on EIP-5792 `wallet_sendCalls` or a smart-account multicall, and there is no step-by-step fallback that drops the fee. The routers hold no tokens and no approvals after a call, act only for `msg.sender`, and revert a fee above the listing ARFC's 25 bps ceiling.

## Decisions and reasons

1. **One path for every wallet.** Before, a wallet with atomic batches sent the action and a fee transfer together, and any other wallet sent each step alone without the fee. A MetaMask stake on the local chain took four transactions. One router call works the same in every wallet, so the app has one implementation, one simulation and one fee rule. The batch builder and the per-step fallbacks are removed from the app.
2. **Two routers, split by trust.** The AaveAdapter forwards only for the borrow router, the one contract that calls it. The action router never calls the adapter. A fault in Lend or Umbrella code cannot reach a borrower's collateral.
3. **The adapter forwards for its router, and a wallet still acts only for itself.** The AaveAdapter has an immutable `ROUTER`. On a call from it, the wallet is the address in the calldata's last 20 bytes (ERC-2771's layout), and its `multicall` passes that suffix on. The borrow router appends only its own `msg.sender` to every adapter call that acts for a wallet (its one plain call is the permissionless `repay`, which names the wallet explicitly), so pledge, borrow, withdraw, fee collection, `allowWithdraw` and the Loop calls still act only for the wallet that signed the transaction. A suffix from any other caller is ignored. Payers and recipients remain `msg.sender`: the router pays a repay or added liquidity and receives borrowed funds and LP fees to split. `03_DeployAvana` builds each adapter with the borrow router's CREATE3 address in its namespace and deploys the borrow router there in the same run, with every adapter, FlashloanRepay and NFT manager it registers, so the address an adapter trusts is never left empty for the deployer key to fill. `13_DeployRouters` deploys only the action router; it refuses to continue unless the code at the borrow router's address is the release's router built with this Permit2 and fee source, under Avana's AccessManager, with every adapter's `ROUTER` naming it, applies the same code check to a kept action router, and schedules any target added since.
4. **One signature takes every token.** A call's token legs (the amount and the fee, or token0, token1 and the fee) are one Permit2 `PermitBatchTransferFrom` signed for the router as spender. That works for any ERC-20, USDT included. For a token with EIP-2612, the wallet can sign the token's own `permit` for the router instead, for exactly the call's total, which needs no Permit2 approval. An allowance already given to the router works too. A pledge can carry the position manager's NFT permit for the LPVault (Uniswap v3, Slipstream and the v4 PositionManager). A permit that fails is skipped, because someone may have submitted it already. The call then needs the allowance in either case.
5. **The fee is the wallet's own signed amount, capped on chain (Q-231).** No contract sets a fee or takes one by itself. The app quotes the fee by its rules (`feeConfig`, 10 bps by default), and the wallet signs that amount. The router forwards it to the `feeRecipient` of the RiskModule it was built with, read in the call, and reverts `FeeAboveCap` if the fee exceeds 25 bps of the action's basis, measured on chain:

   | Action | Fee token | Basis the cap uses |
   |---|---|---|
   | Lend supply, Umbrella stake | the input token (hub asset for a stake) | amount in |
   | Lend withdraw, borrow, Umbrella unstake, reward claims, LP fee claims | each token received | amount received |
   | Repay | debt token | amount repaid, as the adapter returns it |
   | Repay with collateral | debt token | fall in the account's debt |
   | Pledge, add liquidity, withdraw collateral | a debt reserve of the market's Spoke | vault-token units moved, valued by the Spoke's AaveOracle |
   | Loop | debt token | `totals.borrowed` |
   | Deleverage, close | debt token | `totals.repaid` |

   LP fee claims pay their fee in each claimed token, not converted to the debt stablecoin, so the cap needs no price.
6. **Results go straight to the wallet.** Lend supply, stake and pledge credit or mint to the wallet. Proceeds the fee comes out of (borrow, Lend withdraw, unstake, reward claims, LP fees) reach the router only for the length of the call: it pays the fee and sends the rest to the wallet. Collateral withdrawals go to the wallet directly. Every approval the router gives is reset to zero before the call returns.
7. **Only registered contracts are called.** Each router keeps a registry of adapters, `allowWithdraw` operators (FlashloanRepay), NFT managers, Lend Spokes and Umbrellas. `setTarget` is restricted to the governance role, and the revoke-only `removeTarget` to the tighten role, through Avana's AccessManager. A stake token is accepted when its owner is a registered Umbrella that lists it. No function takes an arbitrary target or calldata.
8. **Lend uses Aave's position-manager model.** An Aave V4 Spoke lets a contract supply or withdraw for a user only as an active position manager the user approved. Aave governance activates the action router on each Lend Spoke, as it does the AaveAdapter on each CDP Spoke. The wallet approves the router once on that Spoke, either by transaction or with the Spoke's `setUserPositionManagersWithSig` signature, which the router submits in the same call.
9. **Tokens that take a fee on transfer are not supported.** Aave V4 and the Umbrella do not list them. If a pull arrives short, the next step finds too little and the whole call reverts.
10. **Cooldown stays a direct call.** It moves no tokens and pays no fee, and it is already one transaction to the stake token.
11. **Immutable and guarded.** The routers are not upgradeable and have no pause or rescue function: nothing stays in them to rescue. Every entry point is `nonReentrant`.
12. **Swaps go through CoW Protocol, with the fee in the order's appData.** The swap page quotes and sends CoW Protocol orders only, on the chains CoW serves; a chain it does not serve, such as a local node, has no swap. The order is a market sell order whose appData carries the front-end fee as CoW's partner fee (`metadata.partnerFee { volumeBps, recipient }`, the swap rate of the fee rules and the manifest's `feeRecipient`), its order class and its slippage. CoW's solvers compete to fill it at the best price across every venue they reach, with surplus to the wallet and protection from sandwiching, which a route through one AMM's SwapRouter cannot match. The settlement takes the partner fee from the filled amount and pays it to the recipient, so no Avana contract holds or moves swap funds, and the action router has no swap function and no SwapRouter targets.
    - An ERC-20 input needs the CoW VaultRelayer's allowance. A wallet that signs EIP-712 gives it for a token with EIP-2612 by a `permit` the order runs as a pre-hook (appData `metadata.hooks.pre`), so the swap is two signatures and no transaction; otherwise the wallet approves the VaultRelayer once per token. The order itself is an EIP-712 signature (`eth_signTypedData_v4`), or a PRESIGN order and one `setPreSignature` transaction from a smart-contract wallet.
    - Native ETH is sold through CoW's EthFlow contract: one `createOrder` transaction with the amount as value.
    - Slippage is CoW's suggestion for the pair and amount, at least the app's 50 bps, and 100 bps when CoW suggests none.

## Worked example

A wallet stakes 1,000 USDC in the Umbrella at the default 10 bps fee (1 USDC).

| | Prompts | Fee |
|---|---|---|
| Before, wallet without EIP-5792 | approve USDC, TokenizationSpoke `deposit`, approve shares, stake-token `deposit`: 4 transactions | dropped |
| After | 1 signature (USDC's EIP-2612 permit for 1,001 USDC, or a Permit2 batch of 1,000 + 1) and 1 transaction: `stake(stakeToken, false, 1000e6, 1e6, pull)` | 1 USDC to `feeRecipient` in the same transaction |

Every action, for a wallet without EIP-5792, first time / repeat:

| Action | Before | After |
|---|---|---|
| Swap (CoW order) | 2 / 1, fee dropped | EIP-2612 token: 2 signatures (permit pre-hook + order); other token: 1 approval tx + 1 signature / 1 signature; native input: 1 tx |
| Lend supply | 2 / 2, fee dropped | 2 signatures (Spoke approval + token) + 1 tx / 1 signature + 1 tx |
| Lend withdraw | 1 per reserve, fee dropped | 1 signature + 1 tx / 1 tx |
| Pledge | 2 / 2, fee dropped | 2 signatures (NFT permit + fee) + 1 tx; with the LPVault approved once, 1 signature + 1 tx |
| Borrow | 1 / 1, fee dropped | 1 tx |
| Repay | 2 / 2, fee dropped | 1 signature + 1 tx |
| Repay with collateral | not in the app | 1 signature + 1 tx |
| Withdraw collateral | 1 / 1, fee dropped | 1 signature + 1 tx |
| Add liquidity | up to 3 / 3 | 1 signature + 1 tx |
| Claim LP fees | 1 / 1, fee dropped | 1 tx |
| Loop, deleverage, close | 1 / 1, fee dropped | 1 signature + 1 tx |
| Umbrella stake | 4 (up to 6) / 2, fee dropped | 1 signature + 1 tx |
| Umbrella cooldown | 1 | 1 tx (no fee) |
| Umbrella unstake | 2 / 2, fee dropped | 1 signature + 1 tx |
| Umbrella reward claim | 1, fee dropped | 1 signature + 1 tx |

A token without EIP-2612 (USDT) needs one Permit2 approval transaction the first time it is used with Permit2, and never again on that chain. A zero fee drops the fee leg, and an action with no other leg then needs no signature.

The unit suites (`test/unit/AvanaBorrowRouter.unit.t.sol`, `test/unit/AvanaActionRouter.unit.t.sol`) run every function on the real AaveAdapter, LPVault and Permit2. `test/integration/AvanaRouters.AaveV4.integration.t.sol` runs pledge (with the real Uniswap v3 NFPM permit), borrow, repay, withdraw, fee claims and Lend supply and withdraw on the pinned Aave V4.

## Objections considered

- **"Forwarding weakens the AaveAdapter's access control."** The set of who can act for a wallet is unchanged: only the wallet. The router is immutable, appends only its caller, and is the one forwarder the adapter accepts. `test_forwarding_onlyFromTheRouter` shows a suffix from any other caller is ignored. A new router means new adapters, as with any Avana version.
- **"A router that users approve becomes a target."** It holds nothing between calls. A Permit2 signature transfer leaves no allowance, its nonce cannot be replayed, and it is bound to the router as spender and the signer as owner. An EIP-2612 permit must equal the pull, so it leaves no allowance either. The router pulls only from `msg.sender`, so no one else can spend a wallet's signature.
- **"The app could charge more than it shows."** The wallet signs the exact amount, and the router reverts anything above 25 bps of a basis it measures itself. A front end that inflates the fee or the action's parameters gets a reverted transaction, not the money.
- **"Charging the fee in a contract contradicts Q-231."** Q-231 rules out a protocol-level fee. Users who call the AaveAdapter, the Spokes or the stake tokens directly pay nothing. The routers set no rate and keep nothing. They move a fee the wallet signed, the same transfer the batch used to make, now in the same call.
- **"Permit2 needs an approval first."** Only for tokens without EIP-2612, once per token and chain. USDC, GHO and Avana's stake tokens take the router's EIP-2612 path with no prior approval.
- **"A first pledge or Lend supply still asks for two signatures."** Each signature belongs to a different contract's EIP-712 domain: the NFT manager, or the Spoke's position-manager approval. Neither can be folded into the Permit2 signature. Both happen only once per position or Spoke, both go in the same single transaction, and approving the LPVault once removes the NFT permit.
- **"Routing LP fee claims in kind differs from the stablecoin rule."** Taking the fee in the tokens claimed needs no price to cap it and cannot over-charge. The app shows the fee in each token.
- **"A swap's fee is not capped by an Avana contract."** The wallet signs the order, and the order's appData hash commits to the partner fee's rate and recipient, so the fee cannot change after the signature. CoW's settlement caps a partner fee at 100 bps, and the app sends at most the fee rules' 25 bps ceiling, which the swap review shows before the wallet signs.
- **"Swaps should stay inside the routers, like every other action."** A router swap could only reach the SwapRouters registered on it and gave the wallet that route's price less its fee. A CoW order reaches every venue CoW's solvers use, settles at the best price they find with surplus to the wallet, and is filled by the settlement contract without passing funds through an Avana contract. One path remains: the app has no second swap route to maintain or audit.
