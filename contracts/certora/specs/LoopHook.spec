/*
 * LoopHook (src/hooks/LoopHook.sol, interface ILoopHook.sol, design design/loop-hook.md decisions 3, 9-11, 13 and 16),
 * verified through test/utils/harness/LoopHookHarness.sol: the v4 callbacks, the swap fee, the per-block fee state,
 * the band check and who may change what.
 *
 *   callbacksOnlyFromThePoolManager       a successful state-changing call came from the PoolManager, passed
 *                                         `restricted` for its caller, or is the AccessManager's setAuthority
 *   unimplementedCallbacksRevert          the seven callbacks LoopHook does not implement always revert
 *   quoteFeeWithinMaxFee                  quoteFee never exceeds Uniswap's MAX_FEE_E6 (999_998 pips), in either mode
 *   swapPaysTheQuotedFeeStable            a StablePair swap returns quoteFee for the same pool, direction and block,
 *                                         with the override flag, and no delta
 *   swapPaysTheQuotedFeeVolatile          the same for a VolatilePair pool
 *   stableFirstSwapOfABlockCachesThePrice the first swap of a block stores the pool price it read and the block
 *   stableSameBlockSwapKeepsTheCache      a later swap of the block leaves the StablePair state unchanged
 *   stableSameBlockFeeIgnoresThePoolPrice a later swap of the block pays the same fee whatever the pool price now is
 *   stableSecondSwapPaysTheFirstSwapsFee  final step: two same-direction swaps of one block pay the same fee, however
 *                                         far the price moved between them (decision 9, OpenZeppelin's finding)
 *   volatileFirstSwapOfABlockRecordsTheOpen
 *                                         the first swap of a block records the block's opening price and the block
 *   volatileSameBlockSwapKeepsTheBlockState
 *                                         a later swap of the block leaves the VolatilePair state unchanged
 *   addLiquidityOnlyInsideAnActiveBand    beforeAddLiquidity succeeds exactly when the pledged (or else routed) market
 *                                         is non-zero, active, of this exact pool and the ticks are eligible in it
 *   routedDebtAssetApprovalIsAuthorized   setRoutedDebtAssetApproval asks the AccessManager about its own selector
 *                                         and caller, sets exactly that asset, and refuses the zero address
 *   revokeOnlyTightens                    revokeRoutedDebtAsset asks about its own selector and caller, clears that
 *                                         asset and changes no other
 *   routedDebtAssetsChangeOnlyThroughTheirSetters
 *                                         the routed list changes only by the two setters; only the approval setter
 *                                         adds an asset
 *   feeConfigChangesOnlyByAnAuthorizedCaller
 *                                         a pool's fee mode or configuration changes only in a call the AccessManager
 *                                         authorized for its caller
 *   feeModeIsNeverRemoved                 a configured pool never returns to FeeMode.None (decision 11)
 *   observedLiquidityOnlyGrows            the transient record of the PositionManager's adds never falls within a
 *                                         transaction and changes only in a call from the PoolManager
 *
 * Assumptions (summaries):
 *  - The AccessManager's decision is the ghost AuthorityModel, bound at `AuthorityUtils.canCallWithDelay` and recorded
 *    with the caller, target and selector asked (as RiskModuleActivation.spec); `consumeScheduledOp` is NONDET. Which
 *    role the DAO maps to each selector (governance for the setters, tighten for revokeRoutedDebtAsset) is the
 *    AccessManager's configuration, set by 04_DeployLoopHook, outside the verified contract: the rules hold for every
 *    configuration.
 *  - The PoolManager's `extsload` is a ghost mapping of (PoolManager, slot), so the hook's price read and the harness's
 *    `poolPrice` agree within a call sequence; rules that move the price between two calls havoc it.
 *  - The LPVault's `getPosition`, the RiskModule's `routeOf`, `getMarket` and `isEligible` are ghost functions of their
 *    arguments (only the fields the hook reads are constrained): any RiskModule and LPVault behaviour is among them.
 *  - `StableFeeCalculation.calculateDecayingFee` is an uninterpreted function of its four arguments, bounded by
 *    ONE_E12 (1e12). The library returns `target + factor * (start - target) / 2^24` with `factor <= 2^24` and
 *    `start <= 1e12` (far boundary, adjusted or previous fee, each `1e12 - x`), so the bound removes no real value;
 *    test/halmos/LoopHookFee.halmos.t.sol checks `target <= fee <= start` on the library. Every other fee function
 *    (StableFeeCalculation, VolatileFeeCalculation, RelativeMoveLibrary, toFeeE6, clampToMaxFeeE6) runs unsummarized.
 *  - In the parametric rules the calls go through `calldataarg`, whose first four bytes the Prover leaves free, so
 *    `restricted` is asked about the calldata's selector and the rules can pin the caller and the target but not the
 *    selector. The two routed-asset setters, whose arguments are plain, are also called directly with their selector
 *    pinned. The fee setters take file-level structs (`UniswapV4PoolKey`, `StableFeeConfig`, `VolatileFeeConfig`),
 *    which this spec does not name.
 *  - The harness's self-call entries (`beforeSwapSelf`, `beforeAddSelf`) accept only the harness itself; LoopHook makes
 *    no call to itself, so no real caller has the hook's address. callbacksOnlyFromThePoolManager admits that caller.
 *  - Block numbers stay below 2^40, as in Uniswap's hooks (their `uint40` casts).
 */

import "setup/AuthorityModel.spec";

methods {
    function feeMode(bytes32) external returns (ILoopHook.FeeMode) envfree;
    function isRoutedDebtAsset(address) external returns (bool) envfree;
    function observedLiquidity(bytes32, bytes32) external returns (uint256) envfree;
    function quoteFee(bytes32, bool) external returns (uint24);
    function setRoutedDebtAssetApproval(address, bool) external;
    function revokeRoutedDebtAsset(address) external;

    // The AccessManager decision, bound at AccessManaged's own helper (as RiskModuleActivation.spec).
    function AuthorityUtils.canCallWithDelay(address, address caller, address target, bytes4 selector) internal
        returns (bool, uint32) => checkedCanCall(caller, target, selector);
    function _.consumeScheduledOp(address, bytes) external => NONDET;

    // PoolManager
    function _.extsload(bytes32 slot) external => managerWordOf(calledContract, slot) expect (bytes32);
    // LPVault
    function _.getPosition(bytes32 key) external => vaultPosition(key) expect (ILPVault.Position);
    // RiskModule
    function _.routeOf(bytes32 pool, int24 lower, int24 upper) external => routeOfGhost(pool, lower, upper) expect (uint256);
    function _.getMarket(uint256 id) external => riskMarket(id) expect (IRiskModule.Market);
    function _.isEligible(uint256 id, int24 lower, int24 upper) external => isEligibleGhost(id, lower, upper) expect (bool);

    // See the header: an uninterpreted decaying fee, at most ONE_E12.
    function StableFeeCalculation.calculateDecayingFee(uint256 target, uint256 start, uint256 k, uint256 blocks) internal
        returns (uint256) => decayingFeeOf(target, start, k, blocks);
}

/// `StableFeeCalculation.MAX_FEE_E6` and `VolatileFeeCalculation.MAX_FEE_E6`.
definition MAX_FEE() returns mathint = 999998;
/// `LPFeeLibrary.OVERRIDE_FEE_FLAG` (0x400000).
definition OVERRIDE_FEE_FLAG() returns mathint = 4194304;
definition ONE_E12() returns mathint = 1000000000000;
definition MAX_UINT40() returns mathint = 2^40 - 1;

/// beforeInitialize, afterInitialize, beforeRemoveLiquidity, afterRemoveLiquidity, afterSwap, beforeDonate,
/// afterDonate (`cast sig` of each IHooks signature): BaseHook's `HookNotImplemented`.
definition unimplementedCallback(method f) returns bool =
    f.selector == 0xdc98354e || f.selector == 0x6fe7e6eb || f.selector == 0x21d0ee70 || f.selector == 0x6c2bbe7e
    || f.selector == 0xb47b2fb1 || f.selector == 0xb6a8b0fa || f.selector == 0xe1b4af69;

// ─── AccessManager ───

// The decision `restricted` read in the current call, and for which caller, target and selector.
persistent ghost bool authChecked;
persistent ghost address checkedCaller;
persistent ghost address checkedTarget;
persistent ghost bytes4 checkedSelector;

function checkedCanCall(address caller, address target, bytes4 selector) returns (bool, uint32) {
    authChecked = true;
    checkedCaller = caller;
    checkedTarget = target;
    checkedSelector = selector;
    bool immediate;
    uint32 delay;
    immediate, delay = authorityCanCall(caller, target, selector);
    return (immediate, delay);
}

// ─── External state ───

ghost mapping(address => mapping(bytes32 => bytes32)) managerWord;

function managerWordOf(address manager, bytes32 slot) returns bytes32 {
    return managerWord[manager][slot];
}

ghost mapping(bytes32 => uint96) pledgedMarketOf;
ghost routeOfGhost(bytes32, int24, int24) returns uint256;
ghost mapping(uint256 => bytes32) marketPoolOf;
ghost mapping(uint256 => bool) marketActiveOf;
ghost isEligibleGhost(uint256, int24, int24) returns bool;
ghost decayingFeeGhost(uint256, uint256, uint256, uint256) returns uint256;

function vaultPosition(bytes32 key) returns ILPVault.Position {
    ILPVault.Position p;
    require p.marketId == pledgedMarketOf[key];
    return p;
}

function riskMarket(uint256 id) returns IRiskModule.Market {
    IRiskModule.Market m;
    require m.pool == marketPoolOf[id];
    require m.active == marketActiveOf[id];
    return m;
}

function decayingFeeOf(uint256 target, uint256 start, uint256 k, uint256 blocks) returns uint256 {
    uint256 fee = decayingFeeGhost(target, start, k, blocks);
    require fee <= ONE_E12();
    return fee;
}

// ---------------------------------------------------------------------------------------------------------------------
// Callbacks
// ---------------------------------------------------------------------------------------------------------------------

rule callbacksOnlyFromThePoolManager(method f) filtered { f -> !f.isView && !unimplementedCallback(f) } {
    env e;
    calldataarg args;
    require !authChecked;
    address manager = poolManager(e);
    address accessManager = authority(e);
    f(e, args);
    assert e.msg.sender == manager
        || (authChecked && checkedCaller == e.msg.sender && checkedTarget == currentContract
            && authorized(e.msg.sender, currentContract, checkedSelector))
        || (f.selector == sig:setAuthority(address).selector && e.msg.sender == accessManager)
        || e.msg.sender == currentContract,
        "a state-changing call succeeded for a caller other than the PoolManager or an authorized one";
}

rule unimplementedCallbacksRevert(method f) filtered { f -> unimplementedCallback(f) } {
    env e;
    calldataarg args;
    f@withrevert(e, args);
    assert lastReverted;
}

// ---------------------------------------------------------------------------------------------------------------------
// Swap fee
// ---------------------------------------------------------------------------------------------------------------------

rule quoteFeeWithinMaxFee(env e, bytes32 pool, bool zeroForOne) {
    uint24 fee = quoteFee(e, pool, zeroForOne);
    assert fee <= MAX_FEE();
}

rule swapPaysTheQuotedFeeStable(
    env e, env eq, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Stable;
    require eq.block.number == e.block.number;
    uint24 quoted = quoteFee(eq, pool, zeroForOne);
    // quoteFeeWithinMaxFee: below the flag bit, so `fee | OVERRIDE_FEE_FLAG == fee + OVERRIDE_FEE_FLAG`.
    require quoted <= MAX_FEE();
    bytes4 selector;
    int256 delta;
    uint24 returned;
    selector, delta, returned = swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);
    assert to_mathint(returned) == quoted + OVERRIDE_FEE_FLAG();
    assert delta == 0;
    assert selector == to_bytes4(0x575e24b4);
}

rule swapPaysTheQuotedFeeVolatile(
    env e, env eq, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Volatile;
    require eq.block.number == e.block.number;
    uint24 quoted = quoteFee(eq, pool, zeroForOne);
    // quoteFeeWithinMaxFee.
    require quoted <= MAX_FEE();
    bytes4 selector;
    int256 delta;
    uint24 returned;
    selector, delta, returned = swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);
    assert to_mathint(returned) == quoted + OVERRIDE_FEE_FLAG();
    assert delta == 0;
    assert selector == to_bytes4(0x575e24b4);
}

// ---------------------------------------------------------------------------------------------------------------------
// Per-block fee state
// ---------------------------------------------------------------------------------------------------------------------

rule stableFirstSwapOfABlockCachesThePrice(
    env e, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Stable;
    require e.block.number <= MAX_UINT40();
    uint40 decay0;
    uint160 cached0;
    uint40 block0;
    decay0, cached0, block0 = stableStateOf(e, pool);
    require e.block.number > block0 || cached0 == 0;
    uint160 price = poolPrice(e, pool);

    swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);

    uint40 decay1;
    uint160 cached1;
    uint40 block1;
    decay1, cached1, block1 = stableStateOf(e, pool);
    assert cached1 == price && to_mathint(block1) == to_mathint(e.block.number);
}

rule stableSameBlockSwapKeepsTheCache(
    env e, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Stable;
    uint40 decay0;
    uint160 cached0;
    uint40 block0;
    decay0, cached0, block0 = stableStateOf(e, pool);
    require to_mathint(block0) == to_mathint(e.block.number) && cached0 != 0;

    swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);

    uint40 decay1;
    uint160 cached1;
    uint40 block1;
    decay1, cached1, block1 = stableStateOf(e, pool);
    assert decay1 == decay0 && cached1 == cached0 && block1 == block0;
}

rule stableSameBlockFeeIgnoresThePoolPrice(
    env e1, env e2, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e1, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Stable;
    require e2.block.number == e1.block.number;
    uint40 decay0;
    uint160 cached0;
    uint40 block0;
    decay0, cached0, block0 = stableStateOf(e1, pool);
    require to_mathint(block0) == to_mathint(e1.block.number) && cached0 != 0;

    bytes4 s1;
    int256 d1;
    uint24 fee1;
    s1, d1, fee1 = swapFee(e1, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);
    havoc managerWord;
    bytes4 s2;
    int256 d2;
    uint24 fee2;
    s2, d2, fee2 = swapFee(e2, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);

    assert fee2 == fee1;
}

rule stableSecondSwapPaysTheFirstSwapsFee(
    env e1, env e2, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount1, uint160 limit1, int256 amount2, uint160 limit2
) {
    bytes32 pool = poolIdOf(e1, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Stable;
    require e2.block.number == e1.block.number && e1.block.number <= MAX_UINT40();
    uint40 decay0;
    uint160 cached0;
    uint40 block0;
    decay0, cached0, block0 = stableStateOf(e1, pool);
    require e1.block.number > block0 || cached0 == 0;
    // An initialized pool: a zero price is not cached (StablePairHook reads the pool again).
    require poolPrice(e1, pool) != 0;

    bytes4 s1;
    int256 d1;
    uint24 fee1;
    s1, d1, fee1 = swapFee(e1, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount1, limit1);
    // The first swap, or anything else in the block, moved the pool.
    havoc managerWord;
    bytes4 s2;
    int256 d2;
    uint24 fee2;
    s2, d2, fee2 = swapFee(e2, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount2, limit2);

    assert fee2 == fee1;
}

rule volatileFirstSwapOfABlockRecordsTheOpen(
    env e, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Volatile;
    require e.block.number <= MAX_UINT40();
    uint40 block0;
    uint160 top0;
    uint24 ask0;
    uint24 temp0;
    bool onBid0;
    block0, top0, ask0, temp0, onBid0 = volatileStateOf(e, pool);
    require e.block.number > block0;
    uint160 price = poolPrice(e, pool);

    swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);

    uint40 block1;
    uint160 top1;
    uint24 ask1;
    uint24 temp1;
    bool onBid1;
    block1, top1, ask1, temp1, onBid1 = volatileStateOf(e, pool);
    assert top1 == price && to_mathint(block1) == to_mathint(e.block.number);
}

rule volatileSameBlockSwapKeepsTheBlockState(
    env e, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, bool zeroForOne,
    int256 amount, uint160 limit
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    require feeMode(pool) == ILoopHook.FeeMode.Volatile;
    require e.block.number <= MAX_UINT40();
    uint40 block0;
    uint160 top0;
    uint24 ask0;
    uint24 temp0;
    bool onBid0;
    block0, top0, ask0, temp0, onBid0 = volatileStateOf(e, pool);
    require e.block.number <= block0;

    swapFee(e, sender, c0, c1, fee, spacing, hooks, zeroForOne, amount, limit);

    uint40 block1;
    uint160 top1;
    uint24 ask1;
    uint24 temp1;
    bool onBid1;
    block1, top1, ask1, temp1, onBid1 = volatileStateOf(e, pool);
    assert block1 == block0 && top1 == top0 && ask1 == ask0 && temp1 == temp0 && onBid1 == onBid0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Band check
// ---------------------------------------------------------------------------------------------------------------------

rule addLiquidityOnlyInsideAnActiveBand(
    env e, address sender, address c0, address c1, uint24 fee, int24 spacing, address hooks, int24 lower, int24 upper,
    int256 liquidity, bytes32 salt
) {
    bytes32 pool = poolIdOf(e, c0, c1, fee, spacing, hooks);
    address positionManager = POSITION_MANAGER(e);
    require e.msg.sender == poolManager(e) && e.msg.value == 0;
    // A pledged NFT tops up in its own market; any other add goes to the market routeOf picks.
    uint256 pledged = 0;
    if (sender == positionManager) {
        pledged = pledgedMarketOf[salt];
    }
    uint256 market = pledged;
    if (pledged == 0) {
        market = routeOfGhost(pool, lower, upper);
    }
    bool admitted = market != 0 && marketActiveOf[market] && marketPoolOf[market] == pool
        && isEligibleGhost(market, lower, upper);

    addCheck@withrevert(e, sender, c0, c1, fee, spacing, hooks, lower, upper, liquidity, salt);

    assert !lastReverted <=> admitted;
}

// ---------------------------------------------------------------------------------------------------------------------
// Who may change what
// ---------------------------------------------------------------------------------------------------------------------

rule routedDebtAssetApprovalIsAuthorized(env e, address asset, bool approved, address other) {
    require !authChecked;
    require other != asset;
    bool otherBefore = isRoutedDebtAsset(other);

    setRoutedDebtAssetApproval(e, asset, approved);

    assert authChecked && checkedCaller == e.msg.sender && checkedTarget == currentContract
        && checkedSelector == to_bytes4(sig:setRoutedDebtAssetApproval(address, bool).selector),
        "the AccessManager was not asked about this call";
    assert authorized(e.msg.sender, currentContract, checkedSelector), "an unauthorized caller changed the list";
    assert asset != 0 && isRoutedDebtAsset(asset) == approved;
    assert isRoutedDebtAsset(other) == otherBefore;
}

rule revokeOnlyTightens(env e, address asset, address other) {
    require !authChecked;
    require other != asset;
    bool otherBefore = isRoutedDebtAsset(other);

    revokeRoutedDebtAsset(e, asset);

    assert authChecked && checkedCaller == e.msg.sender && checkedTarget == currentContract
        && checkedSelector == to_bytes4(sig:revokeRoutedDebtAsset(address).selector),
        "the AccessManager was not asked about this call";
    assert authorized(e.msg.sender, currentContract, checkedSelector), "an unauthorized caller revoked";
    assert !isRoutedDebtAsset(asset);
    assert isRoutedDebtAsset(other) == otherBefore;
}

rule routedDebtAssetsChangeOnlyThroughTheirSetters(method f, address asset)
    filtered { f -> !f.isView && !unimplementedCallback(f) }
{
    env e;
    calldataarg args;
    bool before = isRoutedDebtAsset(asset);
    f(e, args);
    bool after = isRoutedDebtAsset(asset);
    assert after != before => (f.selector == sig:setRoutedDebtAssetApproval(address, bool).selector
        || f.selector == sig:revokeRoutedDebtAsset(address).selector);
    assert (after && !before) => f.selector == sig:setRoutedDebtAssetApproval(address, bool).selector;
}

rule feeConfigChangesOnlyByAnAuthorizedCaller(method f, bytes32 pool)
    filtered { f -> !f.isView && !unimplementedCallback(f) }
{
    env e;
    calldataarg args;
    require !authChecked;
    bytes32 before = feeConfigOf(e, pool);
    f(e, args);
    assert feeConfigOf(e, pool) != before
        => (authChecked && checkedCaller == e.msg.sender && checkedTarget == currentContract
            && authorized(e.msg.sender, currentContract, checkedSelector));
}

rule feeModeIsNeverRemoved(method f, bytes32 pool) filtered { f -> !f.isView && !unimplementedCallback(f) } {
    env e;
    calldataarg args;
    require feeMode(pool) != ILoopHook.FeeMode.None;
    f(e, args);
    assert feeMode(pool) != ILoopHook.FeeMode.None;
}

// ---------------------------------------------------------------------------------------------------------------------
// Transient record of the PositionManager's adds
// ---------------------------------------------------------------------------------------------------------------------

rule observedLiquidityOnlyGrows(method f, bytes32 pool, bytes32 positionKey)
    filtered { f -> !f.isView && !unimplementedCallback(f) }
{
    env e;
    calldataarg args;
    address manager = poolManager(e);
    uint256 before = observedLiquidity(pool, positionKey);
    f(e, args);
    uint256 after = observedLiquidity(pool, positionKey);
    assert after >= before;
    assert after != before => e.msg.sender == manager;
}
