/*
 * BandMath (src/libraries/BandMath.sol, design design/risk.md decisions 1 and 3): the search for a market's unit
 * decimals and the ticks a refused Custom range band reports, through BandMathHarness
 * (test/utils/harness/BandMathHarness.sol), which wraps the library's internal functions and holds no RiskModule code.
 * The band's own placement and safety are proved through `listPool` in RiskModuleBands.spec.
 *
 *   unitDecimalsIsTheFewestWorthADollar    the decimals returned are the fewest in [6, 18] at which a whole vault
 *                                          token (10^d units of liquidity on the band) is worth at least $1, and 0
 *                                          only when none is
 *   rejectionReportsTicksAroundListingTick a band refused as not narrower than the full range reports a lower tick at
 *                                          or below the listing tick and an upper tick at or above it, also when the
 *                                          band runs past the int24 range
 *
 * Summaries: the square-root price of a tick, the token amounts of some liquidity and their USD value are ghost
 * functions of their inputs. The rule is about the search, not the price arithmetic (proved in LPOracle.spec and
 * LPOracleSummaries.spec); with the arithmetic free, the search must return the fewest decimals whatever the values,
 * and each power of ten is a constant once the loop is unrolled.
 */

methods {
    function ClTickMath.getSqrtPriceAtTick(int24 tick) internal returns (uint160) => sqrtPriceAt(tick);
    function LPPriceMath.amounts(uint160 s, uint160 sqrtLower, uint160 sqrtUpper, uint128 units) internal
        returns (uint256, uint256) => amountsOf(s, sqrtLower, sqrtUpper, units);
    function LPPriceMath.value(uint256 a0, uint256 a1, uint256 p0, uint256 p1, uint8 d0, uint8 d1) internal
        returns (uint256) => valueOf(a0, a1, p0, p1, d0, d1);
}

ghost sqrtPriceAt(int24) returns uint160;
ghost amount0Of(uint160, uint160, uint160, uint128) returns uint256;
ghost amount1Of(uint160, uint160, uint160, uint128) returns uint256;
ghost valueOf(uint256, uint256, uint256, uint256, uint8, uint8) returns uint256;

function amountsOf(uint160 s, uint160 sqrtLower, uint160 sqrtUpper, uint128 units) returns (uint256, uint256) {
    return (amount0Of(s, sqrtLower, sqrtUpper, units), amount1Of(s, sqrtLower, sqrtUpper, units));
}

// $1 in 8 decimals (BandMath.MIN_UNIT_VALUE).
definition MIN_UNIT_VALUE() returns mathint = 10^8;

// 10^d for d in [6, 18], the decimals the search tries.
definition pow10(mathint d) returns mathint =
    d == 6 ? 10^6 : d == 7 ? 10^7 : d == 8 ? 10^8 : d == 9 ? 10^9 : d == 10 ? 10^10 : d == 11 ? 10^11 :
    d == 12 ? 10^12 : d == 13 ? 10^13 : d == 14 ? 10^14 : d == 15 ? 10^15 : d == 16 ? 10^16 : d == 17 ? 10^17 :
    10^18;

// The USD value of a whole vault token at `d` unit decimals: 10^d units of liquidity on the band at price `s`.
function wholeTokenValue(uint160 s, int24 bandLower, int24 bandUpper, uint256 p0, uint256 p1, uint8 d0, uint8 d1,
    mathint d) returns mathint {
    uint160 sqrtLower = sqrtPriceAt(bandLower);
    uint160 sqrtUpper = sqrtPriceAt(bandUpper);
    uint128 units = require_uint128(pow10(d));
    return valueOf(amount0Of(s, sqrtLower, sqrtUpper, units), amount1Of(s, sqrtLower, sqrtUpper, units), p0, p1, d0, d1);
}

// ---------------------------------------------------------------------------------------------------------------------
// The unit decimals
// ---------------------------------------------------------------------------------------------------------------------

// `k` is any decimals below the result (or any in [6, 18] when the result is 0): none of them makes a whole token
// worth $1.
rule unitDecimalsIsTheFewestWorthADollar(uint160 s, int24 bandLower, int24 bandUpper, uint256 p0, uint256 p1,
    uint8 d0, uint8 d1, uint8 k) {
    env e;
    uint8 d = unitDecimals(e, s, bandLower, bandUpper, p0, p1, d0, d1);

    assert d == 0 || (6 <= d && d <= 18), "the unit decimals are outside [6, 18]";
    assert d != 0 => wholeTokenValue(s, bandLower, bandUpper, p0, p1, d0, d1, d) >= MIN_UNIT_VALUE(),
        "a whole token at the unit decimals is worth less than $1";
    assert (6 <= k && (d == 0 ? k <= 18 : k < d)) =>
        wholeTokenValue(s, bandLower, bandUpper, p0, p1, d0, d1, k) < MIN_UNIT_VALUE(),
        "fewer decimals already made a whole token worth $1";
}

// ---------------------------------------------------------------------------------------------------------------------
// The refused band's ticks
// ---------------------------------------------------------------------------------------------------------------------

rule rejectionReportsTicksAroundListingTick(int24 listingTick, IRiskModule.Width width, int24 spacing) {
    env e;
    require spacing > 0;
    bool rejected;
    int24 lower;
    int24 upper;
    rejected, lower, upper = customRangeRejection(e, listingTick, width, spacing);

    assert rejected => lower <= listingTick, "the refused band reports a lower tick above the listing tick";
    assert rejected => upper >= listingTick, "the refused band reports an upper tick below the listing tick";
}

// The refusal is reachable, also past the int24 range: the rule above is not vacuous on the clamped ticks.
rule rejectionPastInt24RangeIsReachable(int24 listingTick, IRiskModule.Width width, int24 spacing) {
    env e;
    require spacing > 0;
    require to_mathint(listingTick) - width.below < -8388608;
    bool rejected;
    int24 lower;
    int24 upper;
    rejected, lower, upper = customRangeRejection(e, listingTick, width, spacing);
    satisfy rejected;
}
