/*
 * LiquidationMath (src/libraries/LiquidationMath.sol, design design/liquidation.md): the arithmetic steps of a
 * liquidation, through LiquidationMathHarness (test/utils/harness/LiquidationMathHarness.sol), which wraps the
 * library's internal functions and holds no LiquidationModule code. The rules of `liquidate` are in
 * LiquidationModule.spec.
 *
 *   unwindCreditAtMostSeizedUnits  a partial unwind removes at most the units seized from a position, and at most its
 *                                  credit: the borrower loses no more credit than Aave took from the supply, so the
 *                                  liquidation's health gain is Aave's (repaid debt against seized collateral) and the
 *                                  unwind never undoes it
 *   feeIsShareOfBonus              feeUnits = floor(floor(seized * (bonus - 1) / bonus) * share), and none without a
 *                                  bonus; at share 20% it is at most 20% of the bonus units
 *   feePartAtMostAmount            the fee recipient's part of each unwound token is at most the amount
 *   valueOfWholeTokensIsTheirPrice, debtValueOfWholeTokensIsItsPrice
 *                                  one whole token of each side (18 and 6 decimals) is worth its 8-decimal price in 18
 *                                  decimals, and so is one whole debt token at an 8-decimal Aave price; at fixed
 *                                  decimals so every power of ten is a constant
 *   floorDivAtMost, productMonotone, cancelPositiveFactor
 *                                  one nonlinear step each over fresh integers; the rules above require them at their
 *                                  own terms (named on each line) and assert only the linear step
 *
 * Summaries: OpenZeppelin `Math.mulDiv` is floor(x * y / den), proved against the library bytecode in
 * LPOracleSummaries.spec (ozMulDivIsFloor). Without it the Prover's model of the 512-bit code returned wrong quotients,
 * the false counterexamples of the 19-Nov run. Nothing else is summarized: the harness calls only the library.
 */

methods {
    // Proven against the library bytecode in LPOracleSummaries.spec (ozMulDivIsFloor).
    function Math.mulDiv(uint256 x, uint256 y, uint256 den) internal returns (uint256) => mulDivFloor(x, y, den);
}

definition BPS() returns mathint = 10000;

// floor(x * y / den); the library reverts when den is 0 or the quotient is not a word, so those paths are dropped.
function mulDivFloor(uint256 x, uint256 y, uint256 den) returns uint256 {
    require den > 0;
    mathint q = (x * y) / den;
    require q <= max_uint256;
    return require_uint256(q);
}

// ---------------------------------------------------------------------------------------------------------------------
// The partial unwind
// ---------------------------------------------------------------------------------------------------------------------

// With the Math.mulDiv summary, creditFor is q = floor(units * credit / cap).
rule unwindCreditAtMostSeizedUnits(uint256 units, uint256 credit, uint256 cap) {
    env e;
    require 0 < cap && units <= cap && credit <= cap;
    uint256 c = creditFor(e, units, credit, cap);
    mathint n = units * credit;
    mathint q = n / cap;

    // floorDivAtMost(n, cap)
    require (n >= 0 && cap > 0) => q * cap <= n;
    // productMonotone(a = credit, b = cap, k = units) and productMonotone(a = units, b = cap, k = credit)
    require (credit <= cap && units >= 0) => credit * units <= cap * units;
    require (units <= cap && credit >= 0) => units * credit <= cap * credit;
    // cancelPositiveFactor(p = q, q = units, k = cap) and cancelPositiveFactor(p = q, q = credit, k = cap)
    require (cap > 0 && q * cap <= units * cap) => q <= units;
    require (cap > 0 && q * cap <= credit * cap) => q <= credit;

    assert c <= units, "the unwind removes more credit than the units seized";
    assert c <= credit, "the unwind removes more than the position's credit";
}

// ---------------------------------------------------------------------------------------------------------------------
// The fee
// ---------------------------------------------------------------------------------------------------------------------

rule feeIsShareOfBonus(uint256 seized, uint256 bonusBps, uint256 shareBps) {
    env e;
    require to_mathint(shareBps) <= BPS();
    mathint fee = feeUnits(e, seized, bonusBps, shareBps);
    mathint bonusUnits = bonusBps > BPS() ? (seized * (bonusBps - BPS())) / bonusBps : 0;
    assert fee == (bonusUnits * shareBps) / BPS(), "the fee is not the share of the bonus units";
    assert to_mathint(bonusBps) <= BPS() => fee == 0, "a fee was taken without a bonus";
    assert shareBps == 2000 => fee * 5 <= bonusUnits, "at 20% the fee exceeds a fifth of the bonus";
}

// With the Math.mulDiv summary, feePart is q = floor(amount * fee / seized).
rule feePartAtMostAmount(uint256 amount, uint256 fee, uint256 seized) {
    env e;
    require 0 < seized && fee <= seized;
    uint256 part = feePart(e, amount, fee, seized);
    mathint n = amount * fee;
    mathint q = n / seized;

    // floorDivAtMost(n, seized)
    require (n >= 0 && seized > 0) => q * seized <= n;
    // productMonotone(a = fee, b = seized, k = amount)
    require (fee <= seized && amount >= 0) => fee * amount <= seized * amount;
    // cancelPositiveFactor(p = q, q = amount, k = seized)
    require (seized > 0 && q * seized <= amount * seized) => q <= amount;

    assert part <= amount, "the fee part exceeds the unwound amount";
}

// ---------------------------------------------------------------------------------------------------------------------
// The USD values
// ---------------------------------------------------------------------------------------------------------------------

// A whole token0 (18 decimals) and a whole token1 (6 decimals) are worth their 8-decimal prices with ten more
// decimals, summed. Prices at most 1e20 (8 decimals), above any LPOracle answer.
rule valueOfWholeTokensIsTheirPrice(uint256 price0, uint256 price1) {
    env e;
    require price0 <= 10^20 && price1 <= 10^20;
    mathint v = value(e, 1000000000000000000, 1000000, price0, price1, 18, 6);
    assert v == price0 * 10^10 + price1 * 10^10, "whole tokens are not worth their prices";
}

// A whole debt token is worth its Aave price in 18 decimals: 18 token decimals and an 8-decimal price, then 6 token
// decimals and the same price.
rule debtValueOfWholeTokensIsItsPrice(uint256 price) {
    env e;
    require price <= 10^20;
    assert debtValue(e, 1000000000000000000, price, 18, 8) == price * 10^10,
        "a whole 18-decimal debt token is not worth its price";
    assert debtValue(e, 1000000, price, 6, 8) == price * 10^10, "a whole 6-decimal debt token is not worth its price";
}

// ---------------------------------------------------------------------------------------------------------------------
// Lemmas: one nonlinear step each, over fresh integers. The rules above require them at their own terms.
// ---------------------------------------------------------------------------------------------------------------------

rule floorDivAtMost(mathint n, mathint q) {
    require n >= 0 && q > 0;
    assert (n / q) * q <= n, "floor(n / q) * q exceeds n";
}

rule productMonotone(mathint a, mathint b, mathint k) {
    require a <= b && k >= 0;
    assert a * k <= b * k, "multiplying by a non-negative reversed an order";
}

rule cancelPositiveFactor(mathint p, mathint q, mathint k) {
    require k > 0 && p * k <= q * k;
    assert p <= q, "a positive factor did not cancel";
}
