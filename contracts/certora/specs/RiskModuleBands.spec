/*
 * RiskModule bands (src/RiskModule.sol, band arithmetic in libraries/BandMath.sol, design in
 * design/risk.md decisions 1 and 3), through RiskModuleHarness
 * (test/utils/harness/RiskModuleHarness.sol), which adds `listingTickOf`: the tick of the Chainlink listing price that
 * `listPool` computes, by the same internal code path.
 *
 * `listPool` lists each pool as two band markets: Full range (the pool's usable tick range) and Custom range (a width
 * around the listing tick, from the Spoke kind's default or the listing's override). The rules:
 *
 *   marketsFromNextIdUnlisted                   no market at or past the next market ID is listed (so a listing never
 *                                               writes over a listed market)
 *   listedBandNeverChanges                      no function changes a listed market's pool or band ticks
 *   listPoolCustomBandContainsListingPrice      the Custom range band contains the tick of the Chainlink listing price
 *   listPoolCustomBandAtLeastMinWidth           the Custom range band spans at least MIN_BAND_SPACINGS (4) tick spacings
 *   listPoolCustomBandAroundListingTick         the Custom range band is the width around the listing tick, rounded
 *                                               outward: its lower edge within one tick spacing below
 *                                               listingTick - below, its upper edge within one above
 *                                               listingTick + above (the listing's width, or the Spoke kind's default
 *                                               when the listing gives none)
 *   listPoolCustomBandNarrowerThanFullRange     a pool's first listing: the Custom range band lies inside the Full
 *                                               range band and is not equal
 *   listPoolFullRangeIsUsableTicks              a pool's first listing: the Full range band is [MIN_TICK, MAX_TICK]
 *                                               rounded toward zero to the tick spacing: the pool's min and max usable
 *                                               ticks
 *   listPoolRelistingKeepsFullRange             a re-listing returns the pool's existing Full range market, keeps the
 *                                               pool's route on its current markets (until `activateMarket`), and lists
 *                                               a Custom range band inside the pool's usable ticks and not equal to them
 *
 * A re-listing reuses the Full range market of the first listing, whose band listedBandNeverChanges keeps; that band
 * is the usable tick range of the pool's tick spacing, which `listPool` reads from the LPVault (the pool key's own
 * spacing, fixed for the pool), so the Custom range band of a re-listing also lies inside the Full range band.
 *   onlyAuthorizedCallerSetsSpokeWidth          setSpokeWidth succeeds only for a caller the AccessManager authorizes
 *                                               (the DAO's role)
 *   spokeWidthsChangeOnlyBySetSpokeWidth        no other function changes a Spoke kind's default width
 *
 * Summaries:
 *  - The LPVault's `listMarket` is NONDET (it records the market in the LPVault, not here); its `getMarket` returns a
 *    ghost market per ID, each token's and oracle's `decimals` a ghost per address, and the reference Spoke's AaveOracle
 *    `getReservePrice` a ghost price per (oracle, reserve), so `listingTickOf` and `listPool` read the same listing
 *    price. The reference Spoke's `ORACLE` and the oracle's `spoke` are ghosts per address: both are immutable in Aave V4,
 *    and as unresolved calls `listingTickOf` and `listPool` could read two different oracles (and prices) from one
 *    Spoke. The Spoke's `getReserve` is an unresolved view call (any value): it only decides whether the reserve
 *    check reverts.
 *  - `ClTickMath.getTickAtSqrtPrice` is a ghost function of the square-root price, so both read the same listing
 *    tick; its fixed 14-step loop does not fit loop_iter 2 (the tick math is not what these rules check).
 *  - The LPVault's `tickSpacing` is a ghost per pool: the spacing of the pool's key, which never changes.
 *  - Other external reads (activation) are unresolved view calls: any return value.
 *  - The AccessManager's `canCall` decision is the ghost AuthorityModel (setup/AuthorityModel.spec), bound by sighash
 *    because the low-level STATICCALL of `restricted` has no resolvable target; `consumeScheduledOp` is NONDET.
 */

import "setup/AuthorityModel.spec";

methods {
    function spokeWidth(IRiskModule.SpokeKind) external returns (IRiskModule.Width) envfree;
    function getMarket(uint256) external returns (IRiskModule.Market) envfree;
    function listPool(IRiskModule.ListPoolParams) external returns (uint256, uint256);
    function setSpokeWidth(IRiskModule.SpokeKind, IRiskModule.Width) external;

    function _.canCall(address caller, address target, bytes4 selector) external
        => authorityCanCall(caller, target, selector) expect (bool, uint32);
    function _.consumeScheduledOp(address, bytes) external => NONDET;
    function _.listMarket(uint256, bytes32, int24, int24) external => NONDET;
    function _.getMarket(uint256 id) external => vaultMarket(id) expect (ILPVault.Market);
    function _.tickSpacing(bytes32 pool) external => poolTickSpacing[pool] expect (int24);
    function _.decimals() external => decimalsOf(calledContract) expect (uint8);
    function _.getReservePrice(uint256 reserveId) external => reservePriceOf(calledContract, reserveId) expect (uint256);
    function _.ORACLE() external => spokeOracleGhost[calledContract] expect (address);
    function _.spoke() external => oracleSpokeGhost[calledContract] expect (address);

    // The tick of a square-root price is a ghost function of the price. ClTickMath.getTickAtSqrtPrice runs a
    // fixed 14-step loop (bits 63 to 50 of the logarithm), which loop_iter 2 with optimistic unrolling cuts: every
    // path through it would be assumed away and `listPool` would never return. The rules need only that `listPool`
    // and `listingTickOf` get the same tick for the same price, whatever the tick is.
    function ClTickMath.getTickAtSqrtPrice(uint160 sqrtPriceX96) internal returns (int24)
        => tickAtSqrtPrice(sqrtPriceX96);

    // The rest of the listing-price and decimals arithmetic, for the same two reasons: BandMath.unitDecimals searches
    // decimals 6 to 18 in a loop that loop_iter 2 cuts, and each call runs the band amounts and value through 512-bit
    // mulDiv twice per step; LPPriceMath.sqrtPriceX96 runs mulDiv and sqrt. No rule reads the decimals or the price
    // itself, only the tick, so both are over-approximated: any decimals, and a price that is a function of its inputs
    // (so `listPool` and `listingTickOf` agree). Every real behaviour is among the summarised ones.
    function BandMath.unitDecimals(uint160, int24, int24, uint256, uint256, uint8, uint8) internal returns (uint8)
        => NONDET;
    function LPPriceMath.sqrtPriceX96(uint256 p0, uint256 p1, uint8 d0, uint8 d1) internal returns (uint160)
        => sqrtPriceOf(p0, p1, d0, d1);
}

ghost sqrtPriceOf(uint256, uint256, uint8, uint8) returns uint160;

definition MAX_TICK() returns mathint = 887272;
definition MIN_SPACINGS() returns mathint = 4;

// The band ticks are read through getMarket, not by direct storage access: the Prover's type bounding fails on the
// packed int24 band fields ("Type Bounding failed for store ... of type int24"), and a direct read of a negative tick
// (every Full range lower edge) then contradicts the stored value, which made the rules on the Full range band vacuous.
function bandLowerOf(uint256 id) returns int24 {
    IRiskModule.Market m = getMarket(id);
    return m.bandLower;
}

function bandUpperOf(uint256 id) returns int24 {
    IRiskModule.Market m = getMarket(id);
    return m.bandUpper;
}
definition poolOf(uint256 id) returns bytes32 = currentContract._markets[id].pool;
definition firstListing(bytes32 pool) returns bool = currentContract._poolMarkets[pool].fullRange == 0;

// ---------------------------------------------------------------------------------------------------------------------
// External reads, fixed per input so two reads of the listing price agree
// ---------------------------------------------------------------------------------------------------------------------

ghost mapping(uint256 => address) vaultToken0;
ghost mapping(uint256 => address) vaultToken1;
ghost mapping(address => uint8) decimalsGhost;
ghost mapping(address => mapping(uint256 => uint256)) reservePriceGhost;
ghost mapping(address => address) spokeOracleGhost;
ghost mapping(address => address) oracleSpokeGhost;
ghost tickAtSqrtPrice(uint160) returns int24;
ghost mapping(bytes32 => int24) poolTickSpacing;

function vaultMarket(uint256 id) returns ILPVault.Market {
    ILPVault.Market m;
    require m.token0 == vaultToken0[id] && m.token1 == vaultToken1[id];
    return m;
}

function decimalsOf(address target) returns uint8 {
    return decimalsGhost[target];
}

function reservePriceOf(address oracle, uint256 reserveId) returns uint256 {
    return reservePriceGhost[oracle][reserveId];
}

// ---------------------------------------------------------------------------------------------------------------------
// A listed band is immutable
// ---------------------------------------------------------------------------------------------------------------------

invariant marketsFromNextIdUnlisted(uint256 id)
    id >= currentContract._nextMarketId => poolOf(id) == to_bytes32(0)
    filtered { f -> f.contract == currentContract }

rule listedBandNeverChanges(method f, uint256 id) filtered { f -> f.contract == currentContract && !f.isView } {
    env e;
    calldataarg args;
    requireInvariant marketsFromNextIdUnlisted(id);
    bytes32 pool = poolOf(id);
    int24 lower = bandLowerOf(id);
    int24 upper = bandUpperOf(id);
    require pool != to_bytes32(0);

    f(e, args);

    assert poolOf(id) == pool, "a listed market's pool changed";
    assert bandLowerOf(id) == lower && bandUpperOf(id) == upper, "a listed market's band moved";
}

// ---------------------------------------------------------------------------------------------------------------------
// The listing checks
// ---------------------------------------------------------------------------------------------------------------------

// The listing price is read for the Custom range market's ID (the LPVault's market of that ID names the tokens), which
// is the next ID on a re-listing and the one after it on a first listing; `listPool` does not change what
// `listingTickOf` reads.
rule listPoolCustomBandContainsListingPrice(IRiskModule.ListPoolParams p) {
    env e;
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    int24 tick = listingTickOf(e, p, customRange);
    assert bandLowerOf(customRange) <= tick && tick < bandUpperOf(customRange),
        "the Custom range band excludes the listing price";
}

rule listPoolCustomBandAtLeastMinWidth(IRiskModule.ListPoolParams p) {
    env e;
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    assert bandUpperOf(customRange) - bandLowerOf(customRange) >= MIN_SPACINGS() * p.tickSpacing,
        "the Custom range band spans fewer than MIN_BAND_SPACINGS tick spacings";
}

// The band's placement, which the rules above do not fix: `listPool` reverts unless the band contains the listing
// price, so a band computed off the listing tick could still pass them.
rule listPoolCustomBandAroundListingTick(IRiskModule.ListPoolParams p) {
    env e;
    mathint below;
    mathint above;
    if (p.width.below == 0 && p.width.above == 0) {
        IRiskModule.Width d = spokeWidth(currentContract._spokes[p.spoke].kind);
        below = d.below;
        above = d.above;
    } else {
        below = p.width.below;
        above = p.width.above;
    }
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    mathint lo = bandLowerOf(customRange);
    mathint hi = bandUpperOf(customRange);
    mathint s = p.tickSpacing;
    assert lo <= p.listingTick - below && p.listingTick - below < lo + s,
        "the Custom range band's lower edge is not listingTick - below rounded down to the spacing";
    assert hi >= p.listingTick + above && hi - s < p.listingTick + above,
        "the Custom range band's upper edge is not listingTick + above rounded up to the spacing";
}

rule listPoolCustomBandNarrowerThanFullRange(IRiskModule.ListPoolParams p) {
    env e;
    require firstListing(p.pool);
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    assert bandLowerOf(fullRange) <= bandLowerOf(customRange) && bandUpperOf(customRange) <= bandUpperOf(fullRange),
        "the Custom range band leaves the Full range band";
    assert bandLowerOf(customRange) != bandLowerOf(fullRange) || bandUpperOf(customRange) != bandUpperOf(fullRange),
        "the Custom range band is the full range";
}

// MIN_TICK = -MAX_TICK and Solidity's division truncates toward zero, so the usable ticks are -/+ (MAX_TICK / s) * s.
rule listPoolFullRangeIsUsableTicks(IRiskModule.ListPoolParams p) {
    env e;
    require firstListing(p.pool);
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    assert p.tickSpacing > 0, "listed with a non-positive tick spacing";
    mathint usable = (MAX_TICK() / p.tickSpacing) * p.tickSpacing;
    assert bandLowerOf(fullRange) == -usable && bandUpperOf(fullRange) == usable,
        "the Full range band is not the pool's usable tick range";
}

rule listPoolRelistingKeepsFullRange(IRiskModule.ListPoolParams p) {
    env e;
    uint256 existingFull = currentContract._poolMarkets[p.pool].fullRange;
    uint256 existingCustom = currentContract._poolMarkets[p.pool].customRange;
    require existingFull != 0;
    uint256 fullRange;
    uint256 customRange;
    fullRange, customRange = listPool(e, p);
    assert fullRange == existingFull, "a re-listing did not return the pool's Full range market";
    assert currentContract._poolMarkets[p.pool].fullRange == existingFull
        && currentContract._poolMarkets[p.pool].customRange == existingCustom,
        "a re-listing moved the pool's route before activation";
    mathint usable = (MAX_TICK() / p.tickSpacing) * p.tickSpacing;
    assert -usable <= bandLowerOf(customRange) && bandUpperOf(customRange) <= usable,
        "a re-listing's Custom range band leaves the pool's usable ticks";
    assert bandLowerOf(customRange) != -usable || bandUpperOf(customRange) != usable,
        "a re-listing's Custom range band is the full range";
}

// ---------------------------------------------------------------------------------------------------------------------
// Only the DAO changes the Spoke widths
// ---------------------------------------------------------------------------------------------------------------------

rule onlyAuthorizedCallerSetsSpokeWidth(IRiskModule.SpokeKind kind, IRiskModule.Width width) {
    env e;
    bytes4 selector = to_bytes4(sig:setSpokeWidth(IRiskModule.SpokeKind, IRiskModule.Width).selector);

    setSpokeWidth@withrevert(e, kind, width);

    assert !lastReverted => authorized(e.msg.sender, currentContract, selector),
        "a caller the AccessManager does not authorize set a width";
}

rule spokeWidthsChangeOnlyBySetSpokeWidth(method f, IRiskModule.SpokeKind kind)
    filtered { f -> f.contract == currentContract && !f.isView } {
    env e;
    calldataarg args;
    IRiskModule.Width before = spokeWidth(kind);

    f(e, args);

    IRiskModule.Width after = spokeWidth(kind);
    assert (after.below != before.below || after.above != before.above)
        => f.selector == sig:setSpokeWidth(IRiskModule.SpokeKind, IRiskModule.Width).selector,
        "a Spoke width changed outside setSpokeWidth";
}
