// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig,
    StableFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    StableFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/libraries/StableFeeCalculation.sol";
import {
    VolatileFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {LoopHookTestBase} from "../utils/LoopHookTestBase.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @title LoopHookStableDecayIntegrationTest
/// @notice The StablePair decaying fee outside the optimal range, block after block, against Uniswap's library: where
/// the decay starts when the price stays, moves further from the reference, moves back toward it or jumps across it,
/// and that every swap of a block pays the fee of the block's first swap.
/// @dev The price is pushed above the 1:1 reference, so a trade toward the reference sells token0.
contract LoopHookStableDecayIntegrationTest is LoopHookTestBase {
    uint160 internal constant MIN_LIMIT = TickMath.MIN_SQRT_PRICE + 1;
    uint160 internal constant MAX_LIMIT = TickMath.MAX_SQRT_PRICE - 1;
    uint256 internal constant REFERENCE = 1 << 96;

    /// @dev Pushes the price above the optimal range and lets the next block's first swap write the fee state.
    function _openOutside() internal returns (StableFeeState memory st) {
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        _beforeSwapFee(pool, true);
        (, st) = hook.stableFee(_poolId(pool));
        assertTrue(st.decayingFeeE12 != StableFeeCalculation.UNDEFINED_DECAYING_FEE_E12, "outside the optimal range");
    }

    /// @dev Uniswap's far boundary fee and target fee at `price`, with the suite's configuration.
    function _farAndTarget(
        uint256 price
    ) internal pure returns (uint256 far, uint256 target) {
        StableFeeConfig memory c = _stableConfig();
        uint256 ratio = StableFeeCalculation.calculatePriceRatioX96(price, REFERENCE);
        int256 close = StableFeeCalculation.calculateCloseBoundaryFee(ratio, c.optimalFeeE6);
        assertGt(close, 0, "outside the optimal range");
        far = StableFeeCalculation.calculateFarBoundaryFee(ratio, c.optimalFeeE6);
        target = far - uint256(close) * c.targetMultiplier / 100;
    }

    /// @dev Uniswap's decaying fee at `price`, `blocks` after a fee of `start`.
    function _decayed(
        uint256 price,
        uint256 start,
        uint256 blocks
    ) internal pure returns (uint256) {
        (, uint256 target) = _farAndTarget(price);
        return
            StableFeeCalculation.calculateDecayingFee(
                target, start < target ? target : start, _stableConfig().k, blocks
            );
    }

    /// @dev The next block's first swap, and the state it wrote.
    function _nextBlock(
        uint256 blocks,
        bool zeroForOne
    ) internal returns (StableFeeState memory st, uint24 fee) {
        vm.roll(vm.getBlockNumber() + blocks);
        fee = _beforeSwapFee(pool, zeroForOne);
        (, st) = hook.stableFee(_poolId(pool));
        assertEq(st.blockNumber, vm.getBlockNumber(), "written this block");
    }

    /// @notice Bug hunted: a trader who moves the price inside a block must not change the fee of the swaps that follow
    /// in that block. Outside the optimal range, later swaps reuse the price and the decaying fee of the first one.
    function test_stable_laterSwapsOfABlockPayTheFirstSwapsDecayingFee() public {
        StableFeeState memory st = _openOutside();
        uint24 toward = StableFeeCalculation.toFeeE6(st.decayingFeeE12);
        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        (uint160 moved,) = _slot0V4(pool);
        assertGt(moved, st.sqrtAmmPriceX96, "the pool moved inside the block");

        assertEq(hook.quoteFee(_poolId(pool), true), toward, "toward the reference: the block's fee");
        assertEq(hook.quoteFee(_poolId(pool), false), 0, "away from the reference pays nothing");
        assertEq(_beforeSwapFee(pool, true), toward);
        assertEq(_beforeSwapFee(pool, false), 0);
        (, StableFeeState memory later) = hook.stableFee(_poolId(pool));
        assertEq(later.sqrtAmmPriceX96, st.sqrtAmmPriceX96, "the block's price is kept");
        assertEq(later.decayingFeeE12, st.decayingFeeE12, "the block's fee is kept");
        assertEq(later.blockNumber, st.blockNumber);
    }

    /// @notice When the price moved further from the reference, the decay restarts from the previous fee raised by the
    /// move, so the price a returning trade gets before impact does not improve.
    function test_stable_priceFurtherFromTheReferenceRaisesTheDecayStart() public {
        StableFeeState memory st = _openOutside();
        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        (uint160 price,) = _slot0V4(pool);
        uint256 start = StableFeeCalculation.adjustPreviousFeeForPriceMovement(
            StableFeeCalculation.calculatePriceRatioX96(price, st.sqrtAmmPriceX96), st.decayingFeeE12
        );
        assertGt(start, st.decayingFeeE12, "the move is added to the fee");

        (StableFeeState memory next, uint24 fee) = _nextBlock(1, true);
        assertEq(next.sqrtAmmPriceX96, price);
        assertEq(next.decayingFeeE12, _decayed(price, start, 1));
        assertEq(fee, StableFeeCalculation.toFeeE6(next.decayingFeeE12));
    }

    /// @notice When the price came back toward the reference below what the previous fee would reach, the decay
    /// restarts from the new far boundary: the fee never prices a trade past the far edge of the optimal range.
    function test_stable_priceTowardTheReferenceCapsTheDecayStartAtTheFarBoundary() public {
        StableFeeState memory st = _openOutside();
        v4Actor.swap(pool, true, -int256(uint256(300e18)), MIN_LIMIT);
        (uint160 price,) = _slot0V4(pool);
        assertGt(price, REFERENCE, "still above the reference");
        (uint256 far,) = _farAndTarget(price);
        assertGt(st.decayingFeeE12, far, "the previous fee is above the new far boundary");

        (StableFeeState memory next, uint24 fee) = _nextBlock(1, true);
        assertEq(next.decayingFeeE12, _decayed(price, far, 1));
        assertLt(next.decayingFeeE12, st.decayingFeeE12);
        assertEq(fee, StableFeeCalculation.toFeeE6(next.decayingFeeE12));
    }

    /// @notice A small move toward the reference keeps the previous fee as the start of the decay.
    function test_stable_smallMoveTowardTheReferenceKeepsDecayingFromThePreviousFee() public {
        StableFeeState memory st = _openOutside();
        v4Actor.swap(pool, true, -int256(uint256(10e18)), MIN_LIMIT);
        (uint160 price,) = _slot0V4(pool);
        (uint256 far, uint256 target) = _farAndTarget(price);
        assertLe(st.decayingFeeE12, far, "the previous fee is inside the new far boundary");
        assertGt(st.decayingFeeE12, target);

        (StableFeeState memory next,) = _nextBlock(1, true);
        assertEq(next.decayingFeeE12, _decayed(price, st.decayingFeeE12, 1));
        assertLt(next.decayingFeeE12, st.decayingFeeE12, "it decays");
        assertGt(next.decayingFeeE12, target, "toward the target, not below it");
    }

    /// @notice After many quiet blocks the fee rests at the target of its price. A move toward the reference raises
    /// the target; the fee follows it up instead of staying below.
    function test_stable_feeNeverStartsBelowTheTargetOfTheNewPrice() public {
        StableFeeState memory st = _openOutside();
        (StableFeeState memory rested,) = _nextBlock(200, true);
        (, uint256 restingTarget) = _farAndTarget(st.sqrtAmmPriceX96);
        assertEq(rested.sqrtAmmPriceX96, st.sqrtAmmPriceX96, "the price did not move");
        assertEq(rested.decayingFeeE12, restingTarget, "fully decayed to the target");

        v4Actor.swap(pool, true, -int256(uint256(100e18)), MIN_LIMIT);
        (uint160 price,) = _slot0V4(pool);
        (uint256 far, uint256 target) = _farAndTarget(price);
        assertLe(rested.decayingFeeE12, far);
        assertLt(rested.decayingFeeE12, target, "the target rose above the resting fee");

        (StableFeeState memory next, uint24 fee) = _nextBlock(1, true);
        assertEq(next.decayingFeeE12, target);
        assertEq(fee, StableFeeCalculation.toFeeE6(target));
    }

    /// @notice Bug hunted: a swap in the block of a fee-config reset reads the reset's block as "blocks elapsed" and
    /// underflows, or decays a fee that has had no block to decay. It pays the far boundary fee, undecayed.
    function test_stable_swapInTheBlockOfAConfigResetPaysTheUndecayedFarBoundaryFee() public {
        _openOutside();
        vm.roll(vm.getBlockNumber() + 5);
        hook.setStableFeeConfig(_integrationKey(pool), _stableConfig());
        (, StableFeeState memory reset) = hook.stableFee(_poolId(pool));
        assertEq(reset.blockNumber, vm.getBlockNumber(), "the reset stamps its block");
        assertEq(reset.sqrtAmmPriceX96, 0, "no price recorded");

        uint24 fee = _beforeSwapFee(pool, true);
        (uint160 price,) = _slot0V4(pool);
        (uint256 far,) = _farAndTarget(price);
        (, StableFeeState memory st) = hook.stableFee(_poolId(pool));
        assertEq(st.decayingFeeE12, far, "far boundary fee, no decay");
        assertEq(fee, StableFeeCalculation.toFeeE6(far));
    }

    /// @notice A price that jumps across the reference starts again from the far boundary of its new side, and the
    /// directions swap: the trade that now moves away pays nothing.
    function test_stable_priceAcrossTheReferenceRestartsFromTheFarBoundary() public {
        _openOutside();
        v4Actor.swap(pool, true, -int256(uint256(1500e18)), MIN_LIMIT);
        (uint160 price,) = _slot0V4(pool);
        assertLt(price, REFERENCE, "now below the reference");
        (uint256 far,) = _farAndTarget(price);

        (StableFeeState memory next, uint24 fee) = _nextBlock(1, false);
        assertEq(next.decayingFeeE12, _decayed(price, far, 1));
        assertEq(fee, StableFeeCalculation.toFeeE6(next.decayingFeeE12), "buying token0 is toward the reference");
        assertEq(hook.quoteFee(_poolId(pool), true), 0, "selling token0 is away from it");
    }
}

/// @title LoopHookVolatileTempFeeIntegrationTest
/// @notice The VolatilePair one-block backrun charge lasts only while the pool trades in consecutive blocks: past the
/// hook's block gap it is dropped, and the permanent lean of the spread stays.
contract LoopHookVolatileTempFeeIntegrationTest is LoopHookTestBase {
    uint160 internal constant MAX_LIMIT = TickMath.MAX_SQRT_PRICE - 1;

    function _mode() internal pure override returns (ILoopHook.FeeMode) {
        return ILoopHook.FeeMode.Volatile;
    }

    function test_volatile_tempFeeIsDroppedPastTheBlockGap() public {
        assertEq(hook.MAX_TEMP_FEE_BLOCK_GAP(), 1);
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        uint256 blockNumber = vm.getBlockNumber();
        uint256 snapshot = vm.snapshotState();

        // The very next block: the move is charged back for one block.
        vm.roll(blockNumber + 1);
        _beforeSwapFee(pool, false);
        (, VolatileFeeState memory next) = hook.volatileFee(_poolId(pool));
        uint24 bidNext = hook.quoteFee(_poolId(pool), true);
        uint24 askNext = hook.quoteFee(_poolId(pool), false);
        assertGt(next.tempFeeE6, 0, "the backrun charge is on");
        assertTrue(next.askPermFeeE6 != 400, "the spread leans");

        // Two blocks later: the same lean, no charge.
        vm.revertToState(snapshot);
        vm.roll(blockNumber + 2);
        _beforeSwapFee(pool, false);
        (, VolatileFeeState memory late) = hook.volatileFee(_poolId(pool));
        assertEq(late.tempFeeE6, 0, "the backrun charge is dropped");
        assertEq(late.askPermFeeE6, next.askPermFeeE6, "the lean is the same");
        assertEq(late.blockNumber, blockNumber + 2);
        uint24 bidLate = hook.quoteFee(_poolId(pool), true);
        uint24 askLate = hook.quoteFee(_poolId(pool), false);
        assertEq(uint256(bidNext) + askNext, uint256(bidLate) + askLate + next.tempFeeE6, "only the charge differs");
    }
}
