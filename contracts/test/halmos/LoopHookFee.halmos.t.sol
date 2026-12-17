// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    StableFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/libraries/StableFeeCalculation.sol";
import {
    VolatileFeeConfig,
    VolatileFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {
    RelativeMove,
    RelativeMoveLibrary
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/RelativeMoveLibrary.sol";
import {
    VolatileFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/VolatileFeeCalculation.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {
    LoopHookAdapterMock,
    LoopHookAuthorityMock,
    LoopHookExecutorMock,
    LoopHookManagerMock,
    LoopHookVaultMock
} from "../utils/harness/LoopHookDepsMock.sol";
import {LoopHookHarness} from "../utils/harness/LoopHookHarness.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Test} from "forge-std/Test.sol";

/// @title LoopHookFeeHalmosTest
/// @notice Bounded symbolic checks of LoopHook's fee path (contracts/design/loop-hook.md decisions 9-11): Uniswap's fee
/// functions stay within `[floor, MAX_FEE_E6]` and move in the direction their design states, and the fee `beforeSwap`
/// returns is `quoteFee` with the override flag, for StablePair and VolatilePair pools.
/// @dev Library checks call Uniswap's libraries (v4-hooks-public `d75a8bf`) directly. Hook checks deploy
/// `LoopHookHarness` against the mocks of `LoopHookDepsMock.sol` with Uniswap Labs' Ethereum parameters (the suite's
/// `_stableConfig` and `_volatileConfig`) and a symbolic pool price.
/// Bounds, each to keep every division by a constant or a power of two:
///  - A RelativeMove's denominator is `Q96`, the denominator of every down move; an up move's denominator is the
///    symbolic `ratioX96` and is left to the fuzz and unit suites.
///  - Decay factors use Uniswap's two published `k` (0.7 and 0.99 in Q24) and 0 to 6 blocks, so both the fast path
///    (0 to 4) and the `expWad` path (5 and 6) run on concrete exponents.
///  - The backrun and continuing fees' monotonicity checks fix the rate (the smallest, Uniswap Labs' Ethereum value and
///    the largest), so no query multiplies two symbolic values; their bounds checks keep the rate symbolic. For a rate
///    that is not 1, the check proves the fee equals its ceiling formula for one move, and the formula's monotonicity is
///    stated in its comment (no query holds two of `mulDivUp`'s divisions by the rate).
///  - StablePair hook checks keep the reference at `2^96`; the price below it divides by the reference (a shift), the
///    price above it divides by the symbolic price (the slow check of the file).
///  - The VolatilePair hook check opens one block at `2^96` and the next at a symbolic lower price within the
///    temporary-fee gap, so the top-of-block skew and temporary fee run; a later in-block move divides by the symbolic
///    open and is left to the fuzz and unit suites.
/// There are no loops on these paths.
contract LoopHookFeeHalmosTest is Test {
    uint256 internal constant MAX_FEE_E6 = 999_998;
    uint256 internal constant Q96 = 2 ** 96;
    uint24 internal constant OVERRIDE = LPFeeLibrary.OVERRIDE_FEE_FLAG;
    /// @dev Uniswap's USDC/USDT `k` (0.7) and a slow decay (0.99), Q24.
    uint256 internal constant K_FAST = 11_744_051;
    uint256 internal constant K_SLOW = 16_609_443;
    uint256 internal constant CONFIG_BLOCK = 1000;
    address internal constant SWAPPER = address(0xBEEF);

    LoopHookManagerMock internal manager;
    LoopHookHarness internal hook;
    PoolKey internal stableKey;
    PoolKey internal volatileKey;

    function setUp() public {
        vm.roll(CONFIG_BLOCK);
        manager = new LoopHookManagerMock();
        LoopHookVaultMock vault = new LoopHookVaultMock(address(manager), address(0xB0B));
        LoopHookAdapterMock adapter = new LoopHookAdapterMock(address(0xA11CE), address(vault));
        LoopHookExecutorMock executor = new LoopHookExecutorMock(address(adapter));
        LoopHookAuthorityMock authority = new LoopHookAuthorityMock();
        hook = new LoopHookHarness(
            IPoolManager(address(manager)), address(adapter), address(executor), 1, address(authority)
        );

        stableKey = _poolKey(address(0x1000), address(0x2000));
        volatileKey = _poolKey(address(0x3000), address(0x4000));
        hook.setStableFeeConfig(
            _integrationKey(stableKey),
            StableFeeConfig({
                k: uint24(K_FAST), optimalFeeE6: 7, targetMultiplier: 100, referenceSqrtPriceX96: uint160(Q96)
            })
        );
        hook.setVolatileFeeConfig(
            _integrationKey(volatileKey),
            VolatileFeeConfig({
                restingSpreadE6: 800,
                backrunCaptureFractionE6: 500_000,
                midFadeRateE6: 4_000_000,
                maxMidFadeE6: 200,
                skewRateE6: 1_000_000,
                maxSkewStepE6: 300,
                maxSkewE6: 800,
                backrunThresholdE6: 500,
                restoreFractionE6: 1_000_000,
                restoreThresholdE6: 500
            })
        );
    }

    // ─── Library: StablePair ───

    /// @notice `toFeeE6` never exceeds MAX_FEE_E6 and is zero only for a zero fee.
    /// @dev `toFeeE6` is split in four checks so that no solver query holds more than one division, and none a
    /// division over a wide input: bounds (this one), the exact ceiling below 2^40 (which is above the clamp,
    /// MAX_FEE_E6 * 1e6 < 2^40), the clamp from 2^40 up, and monotonicity from the ceiling alone.
    function check_toFeeE6Bounded(
        uint64 a
    ) public pure {
        uint256 fee = StableFeeCalculation.toFeeE6(a);
        assert(fee <= MAX_FEE_E6);
        assert((fee == 0) == (a == 0));
    }

    /// @notice Below 2^40, `toFeeE6` is exactly the ceiling of `feeE12 / 1e6`, clamped at MAX_FEE_E6.
    /// @dev Bitwuzla: the query sets a division against a product, which Yices does not settle in the budget.
    /// @custom:halmos --solver bitwuzla
    function check_toFeeE6IsTheClampedCeilingBelowTwoPow40(
        uint40 a
    ) public pure {
        assert(_isClampedCeiling(a, StableFeeCalculation.toFeeE6(a)));
    }

    /// @notice From 2^40 up, `toFeeE6` is the clamp.
    function check_toFeeE6IsTheClampFromTwoPow40(
        uint64 a
    ) public pure {
        vm.assume(a >= 1 << 40);
        assert(StableFeeCalculation.toFeeE6(a) == MAX_FEE_E6);
    }

    /// @notice `toFeeE6` never falls as the fee rises. Below 2^40 any two values that are the clamped ceilings of
    /// `a <= b` are ordered (this check, no division); from 2^40 up the larger one is the clamp, which bounds the
    /// other (the two checks above).
    /// @dev Bitwuzla: Yices does not settle the two products in the budget.
    /// @custom:halmos --solver bitwuzla
    function check_toFeeE6MonotoneFromTheCeiling(
        uint40 a,
        uint40 b,
        uint24 feeA,
        uint24 feeB
    ) public pure {
        vm.assume(a <= b);
        vm.assume(_isClampedCeiling(a, feeA) && _isClampedCeiling(b, feeB));
        assert(feeA <= feeB);
    }

    /// @dev `fee` is `min(ceil(x / 1e6), MAX_FEE_E6)`.
    function _isClampedCeiling(
        uint256 x,
        uint256 fee
    ) private pure returns (bool) {
        if (fee > MAX_FEE_E6) return false;
        if (fee == MAX_FEE_E6) return x > (MAX_FEE_E6 - 1) * 1e6;
        // Unchecked: `fee < MAX_FEE_E6`, so no product overflows, and a checked product would put a division by the
        // symbolic `fee` in the query.
        unchecked {
            return fee * 1e6 >= x && (fee == 0 || (fee - 1) * 1e6 < x);
        }
    }

    /// @notice The decaying fee stays between the target and the start fee and never rises with the blocks passed,
    /// across the fast path's switch to `expWad` at five blocks (StableFeeCalculation.deriveLogK).
    /// @dev In two checked steps and one stated one. With `k` and the block count `b` fixed, the fee is
    /// `target + (F_b * (start - target)) >> 24` for a constant factor `F_b` (check_decayFeeIsFactorFormula*, one per
    /// `k` and `b` from 0 to 6). The factors satisfy `F_6 <= ... <= F_0 <= 2^24` for both `k`
    /// (check_decayFactorsFallAndStayAtMostOne, concrete). Then, for `D = start - target >= 0`,
    /// `0 <= (F_b2 * D) >> 24 <= (F_b1 * D) >> 24 <= D` for `b1 <= b2`, so `target <= fee(b2) <= fee(b1) <= start`. That
    /// last step is stated, not checked: comparing two 256-bit products of `D` did not finish within 5 minutes.
    function check_decayFactorsFallAndStayAtMostOne() public pure {
        _decayFactorsFall(K_FAST);
        _decayFactorsFall(K_SLOW);
    }

    function check_decayFeeIsFactorFormulaFastK0(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 0);
    }

    function check_decayFeeIsFactorFormulaFastK1(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 1);
    }

    function check_decayFeeIsFactorFormulaFastK2(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 2);
    }

    function check_decayFeeIsFactorFormulaFastK3(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 3);
    }

    function check_decayFeeIsFactorFormulaFastK4(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 4);
    }

    function check_decayFeeIsFactorFormulaFastK5(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 5);
    }

    function check_decayFeeIsFactorFormulaFastK6(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_FAST, 6);
    }

    function check_decayFeeIsFactorFormulaSlowK0(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 0);
    }

    function check_decayFeeIsFactorFormulaSlowK1(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 1);
    }

    function check_decayFeeIsFactorFormulaSlowK2(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 2);
    }

    function check_decayFeeIsFactorFormulaSlowK3(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 3);
    }

    function check_decayFeeIsFactorFormulaSlowK4(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 4);
    }

    function check_decayFeeIsFactorFormulaSlowK5(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 5);
    }

    function check_decayFeeIsFactorFormulaSlowK6(
        uint40 target,
        uint40 start
    ) public pure {
        _decayIsFactorFormula(target, start, K_SLOW, 6);
    }

    // ─── Library: VolatilePair ───

    /// @notice A side's baseline is its permanent fee, plus the temporary fee on the backrun side, and never exceeds
    /// MAX_FEE_E6 for a state the configuration allows (both permanent fees at most maxSkewE6 <= MAX_FEE_E6).
    function check_baselineFeeBounded(
        uint24 restingSpread,
        uint24 maxSkew,
        uint24 askPerm,
        uint24 temp,
        bool tempOnBid,
        bool zeroForOne
    ) public pure {
        vm.assume(maxSkew <= MAX_FEE_E6 && maxSkew <= restingSpread && 2 * uint256(maxSkew) >= restingSpread);
        vm.assume(askPerm <= maxSkew && restingSpread - askPerm <= maxSkew);
        VolatileFeeState memory state = VolatileFeeState({
            blockNumber: 0, sqrtPriceTopX96: 0, askPermFeeE6: askPerm, tempFeeE6: temp, tempOnBid: tempOnBid
        });
        uint24 perm = zeroForOne ? restingSpread - askPerm : askPerm;
        uint24 baseline = VolatileFeeCalculation.baselineFee(state, restingSpread, zeroForOne);
        assert(perm <= baseline && baseline <= MAX_FEE_E6);
        if (zeroForOne != tempOnBid) assert(baseline == perm);
    }

    /// @notice A backrun pays at least its baseline and at most MAX_FEE_E6, for any capture fraction.
    function check_backrunFeeBounded(
        uint24 baseline,
        uint128 n,
        uint24 captureFraction,
        bool increased
    ) public pure {
        vm.assume(baseline <= MAX_FEE_E6 && captureFraction <= 1e6 && n < Q96);
        uint24 fee = VolatileFeeCalculation.displacementBackrunFee(baseline, _move(n, increased), captureFraction);
        assert(baseline <= fee && fee <= MAX_FEE_E6);
    }

    /// @notice A backrun pays more for a larger displacement: one check per capture fraction (the smallest, Uniswap
    /// Labs' Ethereum value and the largest). A symbolic fraction times two symbolic moves did not finish within the
    /// 1-hour budget; other fractions are left to the fuzz and unit suites.
    function check_backrunFeeMonotoneFractionOne(
        uint24 baseline,
        uint128 n1,
        uint128 n2,
        bool increased
    ) public pure {
        _backrunMonotone(baseline, n1, n2, 1, increased);
    }

    /// @notice For the Uniswap and largest capture fractions, the library's fee is
    /// `min(baseline + ceil(fraction * n / Q96), MAX_FEE_E6)` for one move. That formula never falls as `n` grows (with
    /// `fraction >= 0`, `fraction * n` does not fall, and neither do the ceiling, the sum and the minimum), so the fee
    /// does not fall: `fee(n1) <= fee(n2)` for `n1 <= n2`. The formula's monotonicity is stated, not checked: comparing
    /// two 256-bit products did not finish within 10 minutes, and the check with fraction 1 above proves it directly.
    function check_backrunFeeIsCeilingFractionUniswap(
        uint24 baseline,
        uint128 n,
        bool increased
    ) public pure {
        _backrunIsCeiling(baseline, n, 500_000, increased);
    }

    function check_backrunFeeIsCeilingFractionMax(
        uint24 baseline,
        uint128 n,
        bool increased
    ) public pure {
        _backrunIsCeiling(baseline, n, 1e6, increased);
    }

    /// @notice A continuation pays at least its baseline, at most the baseline plus maxMidFadeE6 and MAX_FEE_E6, for
    /// any fade rate.
    function check_continuingFeeBounded(
        uint24 baseline,
        uint128 n,
        uint24 midFadeRate,
        uint24 maxMidFade,
        bool increased
    ) public pure {
        vm.assume(baseline <= MAX_FEE_E6 && maxMidFade <= MAX_FEE_E6 && n < Q96);
        uint24 fee =
            VolatileFeeCalculation.displacementContinuingFee(baseline, _move(n, increased), midFadeRate, maxMidFade);
        assert(baseline <= fee && fee <= MAX_FEE_E6);
        assert(uint256(fee) <= uint256(baseline) + maxMidFade);
    }

    /// @notice A continuation pays more for a larger displacement: one check per fade rate (the smallest, Uniswap Labs'
    /// Ethereum value and the largest a uint24 holds), for the same reason as the backrun checks.
    function check_continuingFeeMonotoneRateOne(
        uint24 baseline,
        uint128 n1,
        uint128 n2,
        uint24 maxMidFade,
        bool increased
    ) public pure {
        _continuingMonotone(baseline, n1, n2, 1, maxMidFade, increased);
    }

    /// @notice For the Uniswap and largest fade rates, the library's fee is
    /// `min(baseline + min(ceil(rate * n / Q96), maxMidFade), MAX_FEE_E6)` for one move; that formula never falls as `n`
    /// grows, for the same reasons as the backrun formula.
    function check_continuingFeeIsCeilingRateUniswap(
        uint24 baseline,
        uint128 n,
        uint24 maxMidFade,
        bool increased
    ) public pure {
        _continuingIsCeiling(baseline, n, 4_000_000, maxMidFade, increased);
    }

    function check_continuingFeeIsCeilingRateMax(
        uint24 baseline,
        uint128 n,
        uint24 maxMidFade,
        bool increased
    ) public pure {
        _continuingIsCeiling(baseline, n, type(uint24).max, maxMidFade, increased);
    }

    /// @notice The leaning side's permanent fee never falls in a block and never exceeds maxSkewE6.
    function check_newPermanentFeeWithinMaxSkew(
        uint24 oldPerm,
        uint128 n,
        uint24 skewRate,
        uint24 maxStep,
        uint24 maxSkew,
        bool increased
    ) public pure {
        // maxSkewStepE6 <= 2 * maxSkewE6 - restingSpreadE6 <= maxSkewE6 (VolatileFeeConfiguration's checks).
        vm.assume(oldPerm <= maxSkew && maxSkew <= MAX_FEE_E6 && maxStep <= maxSkew && n < Q96);
        uint24 newPerm =
            VolatileFeeCalculation.newPermanentFee(oldPerm, _move(n, increased), skewRate, maxStep, maxSkew);
        assert(oldPerm <= newPerm && newPerm <= maxSkew);
        assert(uint256(newPerm) <= uint256(oldPerm) + maxStep);
    }

    // ─── Hook: StablePair ───

    /// @notice The first swap after configuration, at a price at or below the reference and 0 to 4 blocks later, returns
    /// `quoteFee` with the override flag, within MAX_FEE_E6.
    function check_stableSwapPaysTheQuotedFeeBelowReference(
        uint160 price,
        uint8 i,
        bool zeroForOne
    ) public {
        vm.assume(price >= TickMath.MIN_SQRT_PRICE && price <= Q96 && i <= 4);
        _stableQuoteIsSwapFee(price, i, zeroForOne);
    }

    /// @notice The same above the reference (divides by the symbolic price).
    function check_stableSwapPaysTheQuotedFeeAboveReference(
        uint160 price,
        uint8 i,
        bool zeroForOne
    ) public {
        vm.assume(price > Q96 && price < TickMath.MAX_SQRT_PRICE && i <= 4);
        _stableQuoteIsSwapFee(price, i, zeroForOne);
    }

    /// @notice A second swap in the same block and direction pays the first swap's fee whatever the pool price moved to,
    /// and the quote then is that fee (decision 9: the block's first price is cached).
    function check_stableSameBlockSwapsPayTheSameFee(
        uint160 price1,
        uint160 price2,
        bool zeroForOne
    ) public {
        vm.assume(price1 >= TickMath.MIN_SQRT_PRICE && price1 <= Q96);
        vm.roll(CONFIG_BLOCK + 1);
        manager.setPrice(price1);
        uint24 fee1 = _swap(stableKey, zeroForOne);
        manager.setPrice(price2);
        uint24 quoted = hook.quoteFee(_id(stableKey), zeroForOne);
        uint24 fee2 = _swap(stableKey, zeroForOne);
        assert(fee2 == fee1);
        assert(fee2 == (quoted | OVERRIDE));
    }

    // ─── Hook: VolatilePair ───

    /// @notice At the open of a block after a down move from the previous open, within the temporary-fee gap, the swap
    /// returns `quoteFee` with the override flag, within MAX_FEE_E6.
    function check_volatileSwapPaysTheQuotedFeeAfterAMove(
        uint160 price,
        bool zeroForOne
    ) public {
        vm.assume(price >= TickMath.MIN_SQRT_PRICE && price <= Q96);
        // Block one opens at 2^96 (concrete).
        vm.roll(CONFIG_BLOCK + 1);
        manager.setPrice(uint160(Q96));
        _swap(volatileKey, zeroForOne);
        // Block two opens at the symbolic price.
        vm.roll(CONFIG_BLOCK + 2);
        manager.setPrice(price);
        uint24 quoted = hook.quoteFee(_id(volatileKey), zeroForOne);
        uint24 returned = _swap(volatileKey, zeroForOne);
        assert(quoted <= MAX_FEE_E6);
        assert(returned == (quoted | OVERRIDE));
    }

    // ─── Helpers ───

    function _stableQuoteIsSwapFee(
        uint160 price,
        uint8 i,
        bool zeroForOne
    ) internal {
        vm.roll(CONFIG_BLOCK + _blocks(i));
        manager.setPrice(price);
        uint24 quoted = hook.quoteFee(_id(stableKey), zeroForOne);
        uint24 returned = _swap(stableKey, zeroForOne);
        assert(quoted <= MAX_FEE_E6);
        assert(returned == (quoted | OVERRIDE));
    }

    function _swap(
        PoolKey memory key,
        bool zeroForOne
    ) internal returns (uint24 lpFeeOverride) {
        vm.prank(address(manager));
        (,, lpFeeOverride) = hook.beforeSwap(
            SWAPPER,
            key,
            IPoolManager.SwapParams({zeroForOne: zeroForOne, amountSpecified: -1e18, sqrtPriceLimitX96: 0}),
            ""
        );
    }

    /// @dev The backrun fee as a formula: `min(baseline + ceil(fraction * n / Q96), MAX_FEE_E6)`.
    function _backrunFormula(
        uint256 baseline,
        uint256 n,
        uint256 fraction
    ) internal pure returns (uint256) {
        // Unchecked: fraction * n < 2^24 * 2^96, so nothing wraps, and Solidity's overflow check would add a division by
        // `fraction` to the query.
        unchecked {
            uint256 raw = baseline + (fraction * n + Q96 - 1) / Q96;
            return raw < MAX_FEE_E6 ? raw : MAX_FEE_E6;
        }
    }

    /// @dev The continuing fee as a formula: `min(baseline + min(ceil(rate * n / Q96), maxMidFade), MAX_FEE_E6)`.
    function _continuingFormula(
        uint256 baseline,
        uint256 n,
        uint256 rate,
        uint256 maxMidFade
    ) internal pure returns (uint256) {
        // Unchecked for the same reason as `_backrunFormula` (rate * n < 2^24 * 2^96).
        unchecked {
            uint256 fade = (rate * n + Q96 - 1) / Q96;
            if (fade > maxMidFade) fade = maxMidFade;
            uint256 raw = baseline + fade;
            return raw < MAX_FEE_E6 ? raw : MAX_FEE_E6;
        }
    }

    function _backrunIsCeiling(
        uint24 baseline,
        uint128 n,
        uint24 fraction,
        bool increased
    ) internal pure {
        vm.assume(baseline <= MAX_FEE_E6 && n < Q96);
        uint24 fee = VolatileFeeCalculation.displacementBackrunFee(baseline, _move(n, increased), fraction);
        assert(fee == _backrunFormula(baseline, n, fraction));
    }

    function _continuingIsCeiling(
        uint24 baseline,
        uint128 n,
        uint24 rate,
        uint24 maxMidFade,
        bool increased
    ) internal pure {
        vm.assume(baseline <= MAX_FEE_E6 && maxMidFade <= MAX_FEE_E6 && n < Q96);
        uint24 fee = VolatileFeeCalculation.displacementContinuingFee(baseline, _move(n, increased), rate, maxMidFade);
        assert(fee == _continuingFormula(baseline, n, rate, maxMidFade));
    }

    /// @dev With the capture fraction concrete, `fee(n1) <= fee(n2)` for `n1 <= n2`.
    function _backrunMonotone(
        uint24 baseline,
        uint128 n1,
        uint128 n2,
        uint24 captureFraction,
        bool increased
    ) internal pure {
        vm.assume(baseline <= MAX_FEE_E6 && n1 <= n2 && n2 < Q96);
        uint24 fee1 = VolatileFeeCalculation.displacementBackrunFee(baseline, _move(n1, increased), captureFraction);
        uint24 fee2 = VolatileFeeCalculation.displacementBackrunFee(baseline, _move(n2, increased), captureFraction);
        assert(fee1 <= fee2);
    }

    /// @dev With the fade rate concrete, `fee(n1) <= fee(n2)` for `n1 <= n2`.
    function _continuingMonotone(
        uint24 baseline,
        uint128 n1,
        uint128 n2,
        uint24 midFadeRate,
        uint24 maxMidFade,
        bool increased
    ) internal pure {
        vm.assume(baseline <= MAX_FEE_E6 && maxMidFade <= MAX_FEE_E6 && n1 <= n2 && n2 < Q96);
        uint24 fee1 =
            VolatileFeeCalculation.displacementContinuingFee(baseline, _move(n1, increased), midFadeRate, maxMidFade);
        uint24 fee2 =
            VolatileFeeCalculation.displacementContinuingFee(baseline, _move(n2, increased), midFadeRate, maxMidFade);
        assert(fee1 <= fee2);
    }

    /// @dev The decay factor `F_b` in Q24: the fee from 0 toward 2^24 is exactly `(F_b * 2^24) >> 24`.
    function _decayFactor(
        uint256 k,
        uint256 b
    ) internal pure returns (uint256) {
        return StableFeeCalculation.calculateDecayingFee(0, 1 << 24, k, b);
    }

    function _decayFactorsFall(
        uint256 k
    ) internal pure {
        uint256 previous = _decayFactor(k, 0);
        assert(previous <= 1 << 24);
        for (uint256 b = 1; b <= 6; ++b) {
            uint256 factor = _decayFactor(k, b);
            assert(factor <= previous);
            previous = factor;
        }
    }

    /// @dev With `k` and `b` concrete, the library's fee is `target + (F_b * (start - target)) >> 24`.
    function _decayIsFactorFormula(
        uint40 target,
        uint40 start,
        uint256 k,
        uint256 b
    ) internal pure {
        vm.assume(target <= start && start <= StableFeeCalculation.ONE_E12);
        uint256 factor = _decayFactor(k, b);
        uint256 fee = StableFeeCalculation.calculateDecayingFee(target, start, k, b);
        // Unchecked: factor <= 2^24 and start - target <= 1e12, so nothing wraps.
        unchecked {
            assert(fee == uint256(target) + ((factor * (uint256(start) - target)) >> 24));
        }
    }

    /// @dev A concrete block count for each index, so `fastPow`'s switch and `expWad` see constants.
    function _blocks(
        uint256 i
    ) internal pure returns (uint256) {
        if (i == 0) return 0;
        if (i == 1) return 1;
        if (i == 2) return 2;
        if (i == 3) return 3;
        if (i == 4) return 4;
        if (i == 5) return 5;
        return 6;
    }

    /// @dev A move of `n / Q96` (a down move's shape; see the contract's `@dev`).
    function _move(
        uint256 n,
        bool increased
    ) internal pure returns (RelativeMove) {
        return RelativeMoveLibrary.pack(n, Q96, increased);
    }

    function _poolKey(
        address currency0,
        address currency1
    ) internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(currency0),
            currency1: Currency.wrap(currency1),
            fee: LPFeeLibrary.DYNAMIC_FEE_FLAG,
            tickSpacing: 1,
            hooks: IHooks(address(hook))
        });
    }

    function _integrationKey(
        PoolKey memory key
    ) internal pure returns (UniswapV4PoolKey memory) {
        return UniswapV4PoolKey({
            currency0: Currency.unwrap(key.currency0),
            currency1: Currency.unwrap(key.currency1),
            fee: key.fee,
            tickSpacing: key.tickSpacing,
            hooks: address(key.hooks)
        });
    }

    function _id(
        PoolKey memory key
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(key));
    }
}
