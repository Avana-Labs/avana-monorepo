// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {Test} from "forge-std/Test.sol";

/// @title LPVaultUnwindHalmosTest
/// @notice Symbolic check of the arithmetic `LPVault.unwind` relies on (security review S-01): a liquidation that asks
/// `credit` of a record with credit `C` and liquidity `L` takes `t = floor(credit · L / C)` liquidity, and `_debit`
/// leaves `min(floor(C · (L − t) / L), floor)` credit, where `floor` is the floor credit of the liquidity left. Once
/// `_unwindLiquidity` has kept back enough liquidity that `floor >= C − credit`, the credit removed is at most `credit`.
/// Liquidity kept back only raises both terms (`L − t` grows), so the check covers every `t <= floor(credit · L / C)`.
/// @dev Stated over 64-bit `C`, `L` and `credit` (every product fits a word, so the arithmetic is exact) and split so
/// that no solver query multiplies or divides two symbolic values in the step that argues with the result; a single
/// query doing both did not finish within the 600 s budget. The `check_lemma*` functions prove the facts about products
/// the final steps use. The two `check_unwind*` steps take every product and quotient as a symbolic term, assume of
/// those terms only the instances named at each line, and reach the claim by linear arithmetic. A term `x·y` is written
/// `xy` in the comments; products commute (`check_lemmaProductCommutes`), so `c·l` and `l·c` are the same term `cl`.
/// The one fact not proven here is the EVM's definition of `DIV` and `MOD` (Yellow Paper, appendix H): for `d > 0`,
/// `q = a / d` and `r = a % d` satisfy `q · d + r = a` and `r < d`. A Halmos query proving it for a 128-bit `a` and a
/// 64-bit `d` did not finish within 300 s under Yices or Bitwuzla, so the final steps take it as the opcodes' semantics.
contract LPVaultUnwindHalmosTest is Test {
    /// @dev Every product and quotient below is under 2^192; terms are bounded so that no sum in the final steps wraps.
    uint256 internal constant TERM_BOUND = 2 ** 200;

    // ---------------------------------------------------------------- lemmas

    /// @notice A product distributes over a sum: `(a + b) · m = a · m + b · m`. With `b · m >= 0` it also gives
    /// monotonicity: `a <= a + b` implies `a · m <= (a + b) · m`.
    function check_lemmaProductDistributes(
        uint128 a,
        uint128 b,
        uint64 m
    ) public pure {
        assert((uint256(a) + b) * m == uint256(a) * m + uint256(b) * m);
    }

    /// @notice A product commutes: `a · m = m · a`.
    function check_lemmaProductCommutes(
        uint128 a,
        uint64 m
    ) public pure {
        assert(uint256(a) * m == uint256(m) * a);
    }

    // ---------------------------------------------------------------- final steps

    /// @dev The terms of `check_unwindRemovesAtMostTheCreditAsked`, with `c`, `l` the record's credit and liquidity.
    struct RemovalTerms {
        uint256 a; // credit · l
        uint256 t0; // floor(a / c): the liquidity the credit asked is worth
        uint256 r0; // a mod c
        uint256 t0c; // t0 · c
        uint256 tc; // t · c, where t = t0 − keptBack is the liquidity taken
        uint256 kc; // keptBack · c
        uint256 cl; // c · l
        uint256 credit1l; // (credit + 1) · l
        uint256 e1; // (c − credit − 1) · l
        uint256 e2; // (t0 − l) · c, read only when l <= t0
        uint256 x; // left · c, where left = l − t
        uint256 kl; // (c − credit) · l
        uint256 p; // floor(x / l): the record's proportional credit after the unwind
        uint256 rp; // x mod l
        uint256 pl; // p · l
        uint256 p1l; // (p + 1) · l
        uint256 e4; // (c − credit − p − 1) · l, read only when p < c − credit
    }

    /// @notice The credit removed never exceeds the credit asked.
    function check_unwindRemovesAtMostTheCreditAsked(
        uint64 c,
        uint64 l,
        uint64 credit,
        uint64 keptBack,
        uint64 floorLeft,
        RemovalTerms memory v
    ) public pure {
        vm.assume(c > 0 && l > 0 && credit > 0 && credit < c);
        _assumeBounded(v.a, v.t0, v.r0, v.t0c, v.tc, v.kc);
        _assumeBounded(v.cl, v.credit1l, v.e1, v.e2, v.x, v.kl);
        _assumeBounded(v.p, v.rp, v.pl, v.p1l, v.e4, 0);
        // DIV and MOD of a by c: t0 · c + r0 = a, r0 < c.
        vm.assume(v.t0c + v.r0 == v.a && v.r0 < c);
        // ProductDistributes(credit, 1, l): (credit + 1) · l = a + l.
        vm.assume(v.credit1l == v.a + l);
        // ProductDistributes(credit + 1, c − credit − 1, l): c · l = (credit + 1) · l + e1.
        vm.assume(v.cl == v.credit1l + v.e1);
        // ProductDistributes(l, t0 − l, c), when l <= t0: t0 · c = l · c + e2. With the lines above, t0 < l.
        vm.assume(l > v.t0 || v.t0c == v.cl + v.e2);
        vm.assume(keptBack <= v.t0);
        uint256 t = v.t0 - keptBack;
        // ProductDistributes(t, keptBack, c): t0 · c = t · c + keptBack · c.
        vm.assume(v.t0c == v.tc + v.kc);
        uint256 left = l - t;
        // ProductDistributes(left, t, c): l · c = left · c + t · c.
        vm.assume(v.cl == v.x + v.tc);
        // ProductDistributes(c − credit, credit, l): c · l = (c − credit) · l + credit · l.
        vm.assume(v.cl == v.kl + v.a);
        // DIV and MOD of x by l: p · l + rp = x, rp < l.
        vm.assume(v.pl + v.rp == v.x && v.rp < l);
        // ProductDistributes(p, 1, l) and, when p < c − credit, ProductDistributes(p + 1, c − credit − p − 1, l):
        // (p + 1) · l = p · l + l and (c − credit) · l = (p + 1) · l + e4. With the lines above, p >= c − credit.
        vm.assume(v.p1l == v.pl + l);
        vm.assume(v.p >= c - credit || v.kl == v.p1l + v.e4);
        // `_unwindLiquidity` stops once the floor credit of what is left covers the rest (or nothing is taken).
        vm.assume(floorLeft >= c - credit || t == 0);
        uint256 creditLeft = floorLeft < v.p ? floorLeft : v.p;
        if (t == 0) creditLeft = c;
        assert(left <= l && c - creditLeft <= credit);
    }

    /// @dev The terms of `check_unwindShortByLessThanOneLiquidityUnit`.
    struct ShortfallTerms {
        uint256 a; // credit · l
        uint256 t; // floor(a / c): the liquidity taken
        uint256 r; // a mod c
        uint256 tc; // t · c
        uint256 cl; // c · l
        uint256 credit1l; // (credit + 1) · l
        uint256 e1; // (c − credit − 1) · l
        uint256 e2; // (t − l) · c, read only when l <= t
        uint256 x; // left · c, where left = l − t
        uint256 kl; // (c − credit) · l
        uint256 k1l; // (c − credit + 1) · l
        uint256 q; // floor(x / l): the record's credit after the unwind
        uint256 rq; // x mod l
        uint256 ql; // q · l
        uint256 q1l; // (q + 1) · l
        uint256 e4; // (c − credit − q − 1) · l, read only when q < c − credit
        uint256 c1l; // (c + 1) · l
        uint256 e5; // (q − c − 1) · l, read only when q > c
        uint256 ml; // (credit − removed − 1) · l, where removed = c − q
    }

    /// @notice Without the floor credit's cap and liquidity kept back, the credit removed falls short of the credit asked
    /// by less than one liquidity unit's worth: the rounding gap the liquidator's payout absorbs.
    function check_unwindShortByLessThanOneLiquidityUnit(
        uint64 c,
        uint64 l,
        uint64 credit,
        ShortfallTerms memory v
    ) public pure {
        vm.assume(c > 0 && l > 0 && credit > 0 && credit < c);
        _assumeBounded(v.a, v.t, v.r, v.tc, v.cl, v.credit1l);
        _assumeBounded(v.e1, v.e2, v.x, v.kl, v.k1l, v.q);
        _assumeBounded(v.rq, v.ql, v.q1l, v.e4, v.c1l, v.e5);
        _assumeBounded(v.ml, 0, 0, 0, 0, 0);
        // DIV and MOD of a by c: t · c + r = a, r < c.
        vm.assume(v.tc + v.r == v.a && v.r < c);
        // ProductDistributes(credit, 1, l) and ProductDistributes(credit + 1, c − credit − 1, l):
        // (credit + 1) · l = a + l and c · l = (credit + 1) · l + e1.
        vm.assume(v.credit1l == v.a + l && v.cl == v.credit1l + v.e1);
        // ProductDistributes(l, t − l, c), when l <= t: t · c = l · c + e2. With the lines above, t < l.
        vm.assume(l > v.t || v.tc == v.cl + v.e2);
        uint256 left = l - v.t;
        // ProductDistributes(left, t, c): l · c = left · c + t · c.
        vm.assume(v.cl == v.x + v.tc);
        // ProductDistributes(c − credit, credit, l): c · l = (c − credit) · l + credit · l.
        vm.assume(v.cl == v.kl + v.a);
        // DIV and MOD of x by l: q · l + rq = x, rq < l.
        vm.assume(v.ql + v.rq == v.x && v.rq < l);
        // ProductDistributes(q, 1, l) and, when q < c − credit, ProductDistributes(q + 1, c − credit − q − 1, l):
        // (q + 1) · l = q · l + l and (c − credit) · l = (q + 1) · l + e4. With the lines above, q >= c − credit.
        vm.assume(v.q1l == v.ql + l);
        vm.assume(v.q >= c - credit || v.kl == v.q1l + v.e4);
        // ProductDistributes(c, 1, l) and, when q > c, ProductDistributes(c + 1, q − c − 1, l):
        // (c + 1) · l = c · l + l and q · l = (c + 1) · l + e5. With the lines above, q <= c.
        vm.assume(v.c1l == v.cl + l);
        vm.assume(v.q <= c || v.ql == v.c1l + v.e5);
        uint256 removed = c - v.q;
        assert(left <= l && removed <= credit);
        if (credit == removed) return;
        // credit − removed − 1 = q − (c − credit + 1); ProductDistributes(credit − removed − 1, c − credit + 1, l):
        // q · l = (credit − removed − 1) · l + (c − credit + 1) · l, and ProductDistributes(c − credit, 1, l):
        // (c − credit + 1) · l = (c − credit) · l + l.
        vm.assume(v.ql == v.ml + v.k1l && v.k1l == v.kl + l);
        // credit − removed < C / L + 1, written without division: (credit − removed − 1) · L < C.
        assert(v.ml < c);
    }

    /// @dev Bounds six terms below TERM_BOUND (a zero slot is unused).
    function _assumeBounded(
        uint256 p,
        uint256 q,
        uint256 r,
        uint256 s,
        uint256 u,
        uint256 w
    ) internal pure {
        vm.assume(
            p < TERM_BOUND && q < TERM_BOUND && r < TERM_BOUND && s < TERM_BOUND && u < TERM_BOUND && w < TERM_BOUND
        );
    }
}
