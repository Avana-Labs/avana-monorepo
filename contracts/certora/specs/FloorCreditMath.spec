/*
 * FloorCreditMath (src/libraries/FloorCreditMath.sol, proof in
 * contracts/design/vault.md#appendix-floor-credit-proof), through FloorCreditMathHarness
 * (test/utils/harness/FloorCreditMathHarness.sol), which wraps the internal `credit` in an external function.
 *
 * Notation: `x, y` are the position's and `X, Y` the band's square-root prices (any integers with
 * 0 < X <= x < y <= Y; the library takes them in Q64.96), `L >= 0` the liquidity, `d = y - x`, `D = Y - X`,
 * `Q = 2^96`, `U = 2^128 - 1`, `r1 = d / D` and `r0 = d * X * Y / (D * x * y)`. The library's credit is
 *
 *   a0 = floor(L * Q * d / (x * y))      u0 = ceil(U * Q * D / (X * Y))      side0 = floor(a0 * U / u0)
 *   a1 = floor(L * d / Q)                u1 = ceil(U * D / Q)                side1 = floor(a1 * U / u1)
 *   credit = min(side0, side1)
 *
 * (Uniswap v4-core SqrtPriceMath amounts of the position, rounded down, and of U band units, rounded up). That the
 * bytecode returns this value is the Halmos check `check_creditMatchesReference` (test/halmos/FloorCreditMath.halmos.t.sol).
 *
 * The rules below are over unbounded CVL integers, so they hold for every band and position:
 *
 *   creditAtMostToken1Ratio, creditAtMostToken0Ratio   credit <= L * r1 and credit <= L * r0: the position covers its
 *                                                      credit at the upper and the lower band edge (and beyond them)
 *   creditMonotoneInLiquidity                          the credit is non-decreasing in L
 *   creditSuperadditive                                credit(L1) + credit(L2) <= credit(L1 + L2), through
 *                                                      token0SideSuperadditive and token1SideSuperadditive (each from
 *                                                      floorSuperadditive and productDistributes): a top-up credited
 *                                                      alone keeps a record within the floor of its total
 *   creditValueCovered{Below,Inside,Above}Position     every credit c with 0 <= c, c <= L * r1 and c <= L * r0 (so the
 *                                                      library's, by the two edge rules) is worth at most the position
 *                                                      at every price s in the band: c * V_band(s) <= L * V_position(s)
 *                                                      (inside the position, through the lemmas before that rule)
 *
 * With V(s) the value in token1 of one unit of liquidity at square-root price s, inside the band
 * V_band(s) = (2 * s * Y - X * Y - s^2) / Y, and V_position(s) is s^2 * d / (x * y) below the position,
 * (2 * s * y - x * y - s^2) / y inside it and d above it; each rule clears the denominators.
 *
 * The edge and monotonicity rules take each nonlinear step from a lemma rule (floorDivLower, ceilDivUpper,
 * floorMonotone, productMonotone and the product sign rules), applied to their own terms as a `require` named on its
 * line, and assert only a linear step. In the other rules, the `assert` lines before the last one are proof steps:
 * each holds, and the prover takes each as known when it checks the next.
 *
 * One rule calls the harness: `credit` reverts for a position outside its band.
 */

definition Q() returns mathint = 2^96;
definition U() returns mathint = 2^128 - 1;

// Numerators of V_band(s) * Y and V_position(s) * y while the position is in range.
definition bandNum(mathint s, mathint X, mathint Y) returns mathint = 2 * s * Y - X * Y - s * s;
definition posNum(mathint s, mathint x, mathint y) returns mathint = 2 * s * y - x * y - s * s;

function requireShape(mathint L, mathint x, mathint y, mathint X, mathint Y) {
    require 0 < X && X <= x && x < y && y <= Y;
    require L >= 0;
}

// The band unit's amounts, rounded up, and their defining bounds.
function unit0(mathint X, mathint Y) returns mathint {
    return (U() * Q() * (Y - X) + X * Y - 1) / (X * Y);
}

function unit1(mathint X, mathint Y) returns mathint {
    return (U() * (Y - X) + Q() - 1) / Q();
}

// A credit at most L * r1 and L * r0: what creditAtMostToken1Ratio and creditAtMostToken0Ratio prove of the library's.
function requireEdgeBounds(mathint c, mathint L, mathint x, mathint y, mathint X, mathint Y) {
    require c >= 0;
    require c * (Y - X) <= L * (y - x);
    require c * (Y - X) * x * y <= L * (y - x) * X * Y;
}

// For X <= s <= Y: 0 <= bandNum(s) <= D * Y (V_band(s) <= D) and X * bandNum(s) <= s^2 * D (V_band(s) <= s^2 * (1/X - 1/Y)).
function assertBandValueBounds(mathint s, mathint X, mathint Y) {
    mathint b = bandNum(s, X, Y);
    assert b == (s - X) * (Y - s) + s * (Y - X);
    assert b >= 0;
    assert (Y - X) * Y - b == (Y - s) * (Y - s);
    assert b <= (Y - X) * Y;
    assert s * s * (Y - X) - X * b == Y * (s - X) * (s - X);
    assert X * b <= s * s * (Y - X);
}

// X <= s <= x: c * bandNum(s) * x * y <= L * s^2 * d * Y.
function assertCoveredBelow(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    mathint b = bandNum(s, X, Y);
    mathint d = y - x;
    mathint D = Y - X;
    assertBandValueBounds(s, X, Y);
    assert c * D * x * y * b <= L * d * X * Y * b;
    assert L * d * Y * (X * b) <= L * d * Y * (s * s * D);
    assert c * x * y * b * D <= L * d * Y * s * s * D;
    assert c * x * y * b <= L * d * Y * s * s;
}

// y <= s <= Y: c * bandNum(s) <= L * d * Y.
function assertCoveredAbove(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    mathint b = bandNum(s, X, Y);
    mathint D = Y - X;
    assertBandValueBounds(s, X, Y);
    assert c * b <= c * D * Y;
    assert c * D * Y <= L * (y - x) * Y;
    assert c * b <= L * (y - x) * Y;
}

// ---------------------------------------------------------------------------------------------------------------------
// Division and product lemmas, over fresh variables. The edge and monotonicity rules below apply each to their own
// terms as a `require`, named on its line, and assert only a linear step.
// ---------------------------------------------------------------------------------------------------------------------

// floor(n / q) * q <= n and floor(n / q) >= 0 when n >= 0 and q > 0.
rule floorDivLower(mathint n, mathint q) {
    require n >= 0 && q > 0;
    mathint f = n / q;
    assert f * q <= n && f >= 0, "the floor quotient is above n / q or negative";
}

// ceil(n / q) * q >= n when q > 0, with ceil(n / q) = (n + q - 1) / q.
rule ceilDivUpper(mathint n, mathint q) {
    require q > 0;
    assert ((n + q - 1) / q) * q >= n, "the ceiling quotient is below n / q";
}

// floor(n1 / q) <= floor(n2 / q) when 0 <= n1 <= n2 and q > 0.
rule floorMonotone(mathint n1, mathint n2, mathint q) {
    require 0 <= n1 && n1 <= n2 && q > 0;
    assertFloorMonotone(n1, n2, q);
    assert n1 / q <= n2 / q, "the floor quotient fell as the numerator grew";
}

// a * k <= b * k when a <= b and k >= 0.
rule productMonotone(mathint a, mathint b, mathint k) {
    require a <= b && k >= 0;
    assert a * k <= b * k, "a non-negative factor reversed an order";
}

// ---------------------------------------------------------------------------------------------------------------------
// Band edges
// ---------------------------------------------------------------------------------------------------------------------

// At or above the upper band edge both hold only token1, the value ratio is r1, and credit <= side1 <= L * r1.
rule creditAtMostToken1Ratio(mathint L, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L, x, y, X, Y);
    mathint d = y - x;
    mathint D = Y - X;
    mathint Ld = L * d;
    mathint a1 = Ld / Q();
    mathint u1 = unit1(X, Y);
    mathint side1 = a1 * U() / u1;

    // productNonNegative(L, d)
    require Ld >= 0;
    // floorDivLower(n = L * d, q = Q)
    require a1 * Q() <= Ld && a1 >= 0;
    // ceilDivUpper(n = U * D, q = Q)
    require u1 * Q() >= U() * D;
    // floorDivLower(n = a1 * U, q = u1), with u1 > 0 from the line above and D > 0
    require u1 > 0 => (side1 * u1 <= a1 * U() && side1 >= 0);
    // productMonotone(a = U * D, b = u1 * Q, k = side1)
    require (U() * D <= u1 * Q() && side1 >= 0) => (U() * D) * side1 <= (u1 * Q()) * side1;
    // productMonotone(a = side1 * u1, b = a1 * U, k = Q) and (a = a1 * Q, b = L * d, k = U): constant factors
    assert side1 * D <= Ld, "the token1 side exceeds L * r1";
}

// At or below the lower band edge both hold only token0, the value ratio is r0, and credit <= side0 <= L * r0.
rule creditAtMostToken0Ratio(mathint L, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L, x, y, X, Y);
    mathint d = y - x;
    mathint D = Y - X;
    mathint xy = x * y;
    mathint XY = X * Y;
    mathint Ld = L * d;
    mathint a0 = Ld * Q() / xy;
    mathint u0 = unit0(X, Y);
    mathint side0 = a0 * U() / u0;

    // productNonNegative(L, d), productPositive(x, y), productPositive(X, Y)
    require Ld >= 0 && xy > 0 && XY > 0;
    // floorDivLower(n = L * Q * d, q = x * y)
    require a0 * xy <= Ld * Q() && a0 >= 0;
    // ceilDivUpper(n = U * Q * D, q = X * Y)
    require u0 * XY >= U() * Q() * D;
    // productNonPositive(u0, X * Y): u0 > 0, since U * Q * D > 0
    require u0 <= 0 => u0 * XY <= 0;
    // floorDivLower(n = a0 * U, q = u0)
    require u0 > 0 => (side0 * u0 <= a0 * U() && side0 >= 0);
    // productNonNegative(side0, x * y) and productNonNegative(X * Y, x * y)
    require (side0 >= 0 && xy >= 0) => side0 * xy >= 0;
    require (XY >= 0 && xy >= 0) => XY * xy >= 0;
    // productMonotone(a = U * Q * D, b = u0 * X * Y, k = side0 * x * y)
    require (U() * Q() * D <= u0 * XY && side0 * xy >= 0) => (U() * Q() * D) * (side0 * xy) <= (u0 * XY) * (side0 * xy);
    // productMonotone(a = side0 * u0, b = a0 * U, k = X * Y * x * y)
    require (side0 * u0 <= a0 * U() && XY * xy >= 0) => (side0 * u0) * (XY * xy) <= (a0 * U()) * (XY * xy);
    // productMonotone(a = a0 * x * y, b = L * Q * d, k = U * X * Y)
    require (a0 * xy <= Ld * Q() && U() * XY >= 0) => (a0 * xy) * (U() * XY) <= (Ld * Q()) * (U() * XY);
    // cancelPositiveFactor(k = U * Q)
    require (side0 * D * xy) * (U() * Q()) <= (Ld * XY) * (U() * Q()) => side0 * D * xy <= Ld * XY;
    assert side0 * D * xy <= Ld * XY, "the token0 side exceeds L * r0";
}

// ---------------------------------------------------------------------------------------------------------------------
// Monotone in L
// ---------------------------------------------------------------------------------------------------------------------

// floor(n1 / q) <= floor(n2 / q) when 0 <= n1 <= n2 and q > 0.
function assertFloorMonotone(mathint n1, mathint n2, mathint q) {
    mathint f1 = n1 / q;
    mathint f2 = n2 / q;
    assert f1 * q <= n1 && n1 <= n2 && n2 < (f2 + 1) * q;
    assert f1 * q < (f2 + 1) * q;
    assert f1 <= f2;
}

rule creditMonotoneInLiquidity(mathint L1, mathint L2, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L1, x, y, X, Y);
    require L1 <= L2;
    mathint d = y - x;
    mathint D = Y - X;
    mathint xy = x * y;
    mathint XY = X * Y;
    mathint L1d = L1 * d;
    mathint L2d = L2 * d;
    mathint u0 = unit0(X, Y);
    mathint u1 = unit1(X, Y);

    // productNonNegative(L1, d), productMonotone(a = L1, b = L2, k = d), productPositive(x, y), productPositive(X, Y)
    require L1d >= 0 && L1d <= L2d && xy > 0 && XY > 0;
    // ceilDivUpper(n = U * Q * D, q = X * Y) and productNonPositive(u0, X * Y): u0 > 0
    require u0 * XY >= U() * Q() * D;
    require u0 <= 0 => u0 * XY <= 0;
    // ceilDivUpper(n = U * D, q = Q): u1 > 0
    require u1 * Q() >= U() * D;

    mathint a01 = L1d * Q() / xy;
    mathint a02 = L2d * Q() / xy;
    // floorDivLower(n = L1 * Q * d, q = x * y) and floorMonotone(n1 = L1 * Q * d, n2 = L2 * Q * d, q = x * y)
    require a01 >= 0;
    require (0 <= L1d * Q() && L1d * Q() <= L2d * Q() && xy > 0) => a01 <= a02;
    // floorMonotone(n1 = a01 * U, n2 = a02 * U, q = u0)
    require (0 <= a01 * U() && a01 * U() <= a02 * U() && u0 > 0) => a01 * U() / u0 <= a02 * U() / u0;

    mathint a11 = L1d / Q();
    mathint a12 = L2d / Q();
    // floorDivLower(n = L1 * d, q = Q) and floorMonotone(n1 = L1 * d, n2 = L2 * d, q = Q)
    require a11 >= 0;
    require (0 <= L1d && L1d <= L2d) => a11 <= a12;
    // floorMonotone(n1 = a11 * U, n2 = a12 * U, q = u1)
    require (0 <= a11 * U() && a11 * U() <= a12 * U() && u1 > 0) => a11 * U() / u1 <= a12 * U() / u1;

    mathint s01 = a01 * U() / u0;
    mathint s02 = a02 * U() / u0;
    mathint s11 = a11 * U() / u1;
    mathint s12 = a12 * U() / u1;
    mathint c1 = s01 < s11 ? s01 : s11;
    mathint c2 = s02 < s12 ? s02 : s12;
    assert c1 <= c2, "more liquidity earned less credit";
}

// ---------------------------------------------------------------------------------------------------------------------
// Superadditive in L: the credit of two liquidities added is at least the sum of their credits
// ---------------------------------------------------------------------------------------------------------------------

// floor(n1 / q) + floor(n2 / q) <= floor((n1 + n2) / q) when n1, n2 >= 0 and q > 0.
function assertFloorSuperadditive(mathint n1, mathint n2, mathint q) {
    mathint f1 = n1 / q;
    mathint f2 = n2 / q;
    mathint f = (n1 + n2) / q;
    assert f1 * q <= n1 && f2 * q <= n2 && n1 + n2 < (f + 1) * q;
    assert (f1 + f2) * q < (f + 1) * q;
    assert f1 + f2 <= f;
}

function side0Of(mathint L, mathint x, mathint y, mathint X, mathint Y) returns mathint {
    return (L * Q() * (y - x) / (x * y)) * U() / unit0(X, Y);
}

function side1Of(mathint L, mathint x, mathint y, mathint X, mathint Y) returns mathint {
    return (L * (y - x) / Q()) * U() / unit1(X, Y);
}

// floor(n1 / q) + floor(n2 / q) <= floor((n1 + n2) / q) when n1, n2 >= 0 and q > 0, over fresh variables.
rule floorSuperadditive(mathint n1, mathint n2, mathint q) {
    require n1 >= 0 && n2 >= 0 && q > 0;
    assertFloorSuperadditive(n1, n2, q);
    assert n1 / q + n2 / q <= (n1 + n2) / q, "the floor quotients of two numerators exceed that of their sum";
}

// (a + b) * k == a * k + b * k, over fresh variables.
rule productDistributes(mathint a, mathint b, mathint k) {
    assert (a + b) * k == a * k + b * k, "a product did not distribute over a sum";
}

// Each `require` below is a proven rule applied to this rule's terms, named on its line; the rule asserts only the
// claim, which is linear in the named terms. (Checked as one chain of asserted steps, each side rule ran past 20
// minutes.)
rule token0SideSuperadditive(mathint L1, mathint L2, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L1, x, y, X, Y);
    require L2 >= 0;
    mathint d = y - x;
    mathint D = Y - X;
    mathint xy = x * y;
    mathint XY = X * Y;
    mathint u0 = unit0(X, Y);
    mathint A1 = L1 * Q();
    mathint A2 = L2 * Q();
    mathint n1 = A1 * d;
    mathint n2 = A2 * d;
    mathint n = (L1 + L2) * Q() * d;

    // productDistributes(a = L1 * Q, b = L2 * Q, k = d); (L1 + L2) * Q == L1 * Q + L2 * Q is linear
    require (A1 + A2) * d == n1 + n2;
    // productNonNegative(L1 * Q, d), productNonNegative(L2 * Q, d), productPositive(x, y), productPositive(X, Y)
    require n1 >= 0 && n2 >= 0 && xy > 0 && XY > 0;
    // ceilDivUpper(n = U * Q * D, q = X * Y) and productNonPositive(u0, X * Y): u0 > 0
    require u0 * XY >= U() * Q() * D;
    require u0 <= 0 => u0 * XY <= 0;

    mathint a1 = n1 / xy;
    mathint a2 = n2 / xy;
    mathint a = n / xy;
    // floorSuperadditive(n1, n2, q = x * y)
    require a1 + a2 <= (n1 + n2) / xy;
    // floorDivLower(n1, x * y) and floorDivLower(n2, x * y)
    require a1 >= 0 && a2 >= 0;
    // productMonotone(a = a1 + a2, b = a, k = U) is linear (U is a constant); so is (a1 + a2) * U == a1 * U + a2 * U
    // floorSuperadditive(n1 = a1 * U, n2 = a2 * U, q = u0)
    require u0 > 0 => a1 * U() / u0 + a2 * U() / u0 <= (a1 * U() + a2 * U()) / u0;
    // floorMonotone(n1 = a1 * U + a2 * U, n2 = a * U, q = u0)
    require (0 <= a1 * U() + a2 * U() && a1 * U() + a2 * U() <= a * U() && u0 > 0)
        => (a1 * U() + a2 * U()) / u0 <= a * U() / u0;
    assert side0Of(L1, x, y, X, Y) + side0Of(L2, x, y, X, Y) <= side0Of(L1 + L2, x, y, X, Y),
        "the token0 side of two liquidities exceeds that of their sum";
}

rule token1SideSuperadditive(mathint L1, mathint L2, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L1, x, y, X, Y);
    require L2 >= 0;
    mathint d = y - x;
    mathint D = Y - X;
    mathint u1 = unit1(X, Y);
    mathint n1 = L1 * d;
    mathint n2 = L2 * d;
    mathint n = (L1 + L2) * d;

    // productDistributes(a = L1, b = L2, k = d)
    require n == n1 + n2;
    // productNonNegative(L1, d) and productNonNegative(L2, d)
    require n1 >= 0 && n2 >= 0;
    // ceilDivUpper(n = U * D, q = Q): u1 > 0
    require u1 * Q() >= U() * D;

    mathint a1 = n1 / Q();
    mathint a2 = n2 / Q();
    mathint a = n / Q();
    // floorSuperadditive(n1, n2, q = Q)
    require a1 + a2 <= (n1 + n2) / Q();
    // floorDivLower(n1, Q) and floorDivLower(n2, Q)
    require a1 >= 0 && a2 >= 0;
    // floorSuperadditive(n1 = a1 * U, n2 = a2 * U, q = u1)
    require u1 > 0 => a1 * U() / u1 + a2 * U() / u1 <= (a1 * U() + a2 * U()) / u1;
    // floorMonotone(n1 = a1 * U + a2 * U, n2 = a * U, q = u1)
    require (0 <= a1 * U() + a2 * U() && a1 * U() + a2 * U() <= a * U() && u1 > 0)
        => (a1 * U() + a2 * U()) / u1 <= a * U() / u1;
    assert side1Of(L1, x, y, X, Y) + side1Of(L2, x, y, X, Y) <= side1Of(L1 + L2, x, y, X, Y),
        "the token1 side of two liquidities exceeds that of their sum";
}

// The credit is the lesser side; requires the two side rules at its own terms, then one linear step. LPVaultV3.spec
// requires this at a record's ticks and band for a top-up (the credit of the added liquidity alone).
rule creditSuperadditive(mathint L1, mathint L2, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L1, x, y, X, Y);
    require L2 >= 0;
    mathint s01 = side0Of(L1, x, y, X, Y);
    mathint s02 = side0Of(L2, x, y, X, Y);
    mathint s0 = side0Of(L1 + L2, x, y, X, Y);
    mathint s11 = side1Of(L1, x, y, X, Y);
    mathint s12 = side1Of(L2, x, y, X, Y);
    mathint s1 = side1Of(L1 + L2, x, y, X, Y);
    // token0SideSuperadditive and token1SideSuperadditive
    require s01 + s02 <= s0;
    require s11 + s12 <= s1;
    mathint c1 = s01 < s11 ? s01 : s11;
    mathint c2 = s02 < s12 ? s02 : s12;
    mathint c = s0 < s1 ? s0 : s1;
    assert c1 + c2 <= c, "the credit of two liquidities exceeds the credit of their sum";
}

// ---------------------------------------------------------------------------------------------------------------------
// Value at every price in the band
// ---------------------------------------------------------------------------------------------------------------------

// X <= s <= x: the position holds only token0.
rule creditValueCoveredBelowPosition(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L, x, y, X, Y);
    requireEdgeBounds(c, L, x, y, X, Y);
    require X <= s && s <= x;
    assertCoveredBelow(c, L, s, x, y, X, Y);
    assert c * bandNum(s, X, Y) * x * y <= L * s * s * (y - x) * Y, "the credit is worth more than the position";
}

// y <= s <= Y: the position holds only token1.
rule creditValueCoveredAbovePosition(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L, x, y, X, Y);
    requireEdgeBounds(c, L, x, y, X, Y);
    require y <= s && s <= Y;
    assertCoveredAbove(c, L, s, x, y, X, Y);
    assert c * bandNum(s, X, Y) <= L * (y - x) * Y, "the credit is worth more than the position";
}

// x < s < y: f(s) = L * posNum(s) * Y - c * bandNum(s) * y is a quadratic in s with leading coefficient
// lead = c * y - L * Y <= 0, non-negative at s = x and s = y (the two rules above at those prices), so non-negative
// between them. As one rule the chain timed out (RUNS.md, 2026-11-19), so it is split into lemmas, each one polynomial
// identity or one product sign over fresh variables. With fx = f(x), fy = f(y), fs = f(s), d = y - x, D = Y - X:
//
//   fx >= 0    creditValueCoveredBelowPosition at s = x gives (c * bandNum(x) * y) * x <= (L * x * d * Y) * x;
//              cancelPositiveFactor (k = x) and positionEdgeValues (posNum(x) = x * d) give fx >= 0
//   fy >= 0    creditValueCoveredAbovePosition at s = y gives L * d * Y - c * bandNum(y) >= 0; positionEdgeValues
//              (posNum(y) = y * d) gives fy = y * (L * d * Y - c * bandNum(y)), >= 0 by productNonNegative
//   lead <= 0  productNonNegative gives L * (D - d) >= 0, so c * D <= L * d <= L * D (edge bound) and c <= L by
//              cancelPositiveFactor (k = D); productNonNegative on (L - c) * y and L * (Y - y) gives c * y <= L * Y
//   signs      A = (y - s) * fx >= 0 and B = (s - x) * fy >= 0 (productNonNegative); (s - x) * (y - s) * d > 0
//              (productPositive twice), so C = lead * ((s - x) * (y - s) * d) <= 0 (productNonPositive)
//   identity   insideQuadraticIdentity: fs * d == A + B - C
//   combine    insideCombination: fs >= 0
//
// creditValueCoveredInsidePosition applies each of these to its own terms as a `require` and checks the claim.

definition fOf(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) returns mathint =
    L * posNum(s, x, y) * Y - c * bandNum(s, X, Y) * y;

// The quadratic f through its values at x and y (Lagrange form), with leading coefficient c * y - L * Y.
rule insideQuadraticIdentity(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    mathint lead = c * y - L * Y;
    assert fOf(c, L, s, x, y, X, Y) * (y - x)
        == (y - s) * fOf(c, L, x, x, y, X, Y) + (s - x) * fOf(c, L, y, x, y, X, Y) - lead * (s - x) * (y - s) * (y - x),
        "f is not the quadratic through f(x) and f(y)";
}

// The position's value numerator at its own edges.
rule positionEdgeValues(mathint x, mathint y) {
    assert posNum(x, x, y) == x * (y - x) && posNum(y, x, y) == y * (y - x), "posNum at the position edges";
}

rule productNonNegative(mathint a, mathint b) {
    require a >= 0 && b >= 0;
    assert a * b >= 0, "a product of non-negatives is negative";
}

rule productPositive(mathint a, mathint b) {
    require a > 0 && b > 0;
    assert a * b > 0, "a product of positives is not positive";
}

rule productNonPositive(mathint a, mathint b) {
    require a <= 0 && b >= 0;
    assert a * b <= 0, "a non-positive times a non-negative is positive";
}

rule cancelPositiveFactor(mathint p, mathint q, mathint k) {
    require k > 0 && p * k <= q * k;
    assert p <= q, "a positive factor did not cancel";
}

// fs * d == A + B - C with d > 0, A >= 0, B >= 0 and C <= 0.
rule insideCombination(mathint fs, mathint d, mathint A, mathint B, mathint C) {
    require d > 0 && A >= 0 && B >= 0 && C <= 0;
    require fs * d == A + B - C;
    assert fs >= 0, "the combination is negative";
}

// x < s < y. Each `require` below is a proven rule applied to this rule's terms (a rule proved for all values holds at
// these), named on its line; the rule itself asserts only the claim, which is linear in the named terms.
rule creditValueCoveredInsidePosition(mathint c, mathint L, mathint s, mathint x, mathint y, mathint X, mathint Y) {
    requireShape(L, x, y, X, Y);
    requireEdgeBounds(c, L, x, y, X, Y);
    require x < s && s < y;
    mathint d = y - x;
    mathint D = Y - X;
    mathint bx = bandNum(x, X, Y);
    mathint by = bandNum(y, X, Y);
    mathint fx = fOf(c, L, x, x, y, X, Y);
    mathint fy = fOf(c, L, y, x, y, X, Y);
    mathint fs = fOf(c, L, s, x, y, X, Y);
    mathint lead = c * y - L * Y;
    mathint A = (y - s) * fx;
    mathint B = (s - x) * fy;
    mathint P = (s - x) * (y - s);
    mathint C = lead * (P * d);

    // positionEdgeValues
    require posNum(x, x, y) == x * d && posNum(y, x, y) == y * d;

    // f(x) >= 0
    // creditValueCoveredBelowPosition at s = x (X <= x <= x), factors regrouped
    require (c * bx * y) * x <= (L * x * d * Y) * x;
    // cancelPositiveFactor(p = c * bx * y, q = L * x * d * Y, k = x)
    require (x > 0 && (c * bx * y) * x <= (L * x * d * Y) * x) => c * bx * y <= L * x * d * Y;
    // with posNum(x, x, y) == x * d, fx = L * x * d * Y - c * bx * y
    require fx == L * x * d * Y - c * bx * y;

    // f(y) >= 0
    // creditValueCoveredAbovePosition at s = y (y <= y <= Y)
    require c * by <= L * d * Y;
    // with posNum(y, x, y) == y * d, fy = y * (L * d * Y - c * by)
    require fy == y * (L * d * Y - c * by);
    // productNonNegative(y, L * d * Y - c * by)
    require (y >= 0 && L * d * Y - c * by >= 0) => y * (L * d * Y - c * by) >= 0;

    // lead <= 0
    // productNonNegative(L, D - d)
    require (L >= 0 && D - d >= 0) => L * (D - d) >= 0;
    // cancelPositiveFactor(p = c, q = L, k = D), with c * D <= L * d (requireEdgeBounds) and L * d <= L * D
    require (D > 0 && c * D <= L * D) => c <= L;
    // productNonNegative(L - c, y) and productNonNegative(L, Y - y)
    require (L - c >= 0 && y >= 0) => (L - c) * y >= 0;
    require (L >= 0 && Y - y >= 0) => L * (Y - y) >= 0;

    // signs
    // productNonNegative(y - s, fx) and productNonNegative(s - x, fy)
    require (y - s >= 0 && fx >= 0) => A >= 0;
    require (s - x >= 0 && fy >= 0) => B >= 0;
    // productPositive(s - x, y - s), productPositive(P, d), productNonPositive(lead, P * d)
    require (s - x > 0 && y - s > 0) => P > 0;
    require (P > 0 && d > 0) => P * d > 0;
    require (lead <= 0 && P * d >= 0) => C <= 0;

    // insideQuadraticIdentity
    require fs * d == A + B - C;
    // insideCombination(fs, d, A, B, C)
    require (d > 0 && A >= 0 && B >= 0 && C <= 0 && fs * d == A + B - C) => fs >= 0;

    assert c * bandNum(s, X, Y) * y <= L * posNum(s, x, y) * Y, "the credit is worth more than the position";
}

// ---------------------------------------------------------------------------------------------------------------------
// Domain (the harness, on the library's bytecode)
// ---------------------------------------------------------------------------------------------------------------------

rule creditRevertsOutsideTheBand(int24 a, int24 b, int24 bandA, int24 bandB, uint128 L) {
    env e;
    credit@withrevert(e, a, b, bandA, bandB, L);
    bool reverted = lastReverted;
    assert !(bandA <= a && a < b && b <= bandB) => reverted, "a position outside its band got a credit";
}
