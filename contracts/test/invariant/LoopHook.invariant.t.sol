// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {AaveAdapter} from "../../src/AaveAdapter.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {LoopHook} from "../../src/hooks/LoopHook.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {LoopHookTestBase} from "../utils/LoopHookTestBase.sol";
import {V4PoolActor} from "../utils/fixtures/UniswapV4WorldFixture.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Test} from "forge-std/Test.sol";

/// @notice Drives loops, deleverages, outside swaps and block jumps on Alice's pledged NFT, and sums what the hook
/// reported borrowed and repaid.
contract LoopHookHandler is Test {
    AaveAdapter internal immutable ADAPTER;
    LoopHook internal immutable HOOK;
    V4PoolActor internal immutable ACTOR;
    address internal immutable ALICE;
    bytes32 internal immutable POSITION;
    uint256 internal immutable MARKET;
    uint256 internal immutable RESERVE;
    PoolKey internal pool;

    uint256 public borrowed;
    uint256 public repaid;
    uint256 public loops;
    uint256 public unwinds;

    constructor(
        AaveAdapter adapter,
        LoopHook hook,
        V4PoolActor actor,
        address alice,
        bytes32 position,
        uint256 marketId,
        uint256 reserveId,
        PoolKey memory key
    ) {
        (ADAPTER, HOOK, ACTOR, ALICE, POSITION, MARKET, RESERVE) =
        (adapter, hook, actor, alice, position, marketId, reserveId);
        pool = key;
    }

    function loop(
        uint128 borrow,
        uint16 swapBps,
        uint8 stepCount
    ) external {
        borrow = uint128(bound(borrow, 1e18, 600e18));
        uint128 swapAmount = uint128(uint256(borrow) * bound(swapBps, 3000, 7000) / 10_000);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](bound(stepCount, 1, 3));
        for (uint256 i; i < steps.length; ++i) {
            steps[i] = ILoopExecutor.Step(
                borrow, swapAmount, 1, TickMath.getSqrtPriceAtTick(-6000), 1, new ILoopExecutor.Leg[](0)
            );
        }
        vm.prank(ALICE);
        try ADAPTER.loop(
            POSITION,
            address(HOOK),
            MARKET,
            RESERVE,
            steps,
            ILoopExecutor.Limits(type(uint256).max, 1e18, 1, SafeCast.toUint48(block.timestamp))
        ) returns (
            ILoopExecutor.Totals memory t
        ) {
            borrowed += t.borrowed;
            repaid += t.repaid;
            ++loops;
        } catch {}
    }

    function deleverage(
        uint256 repay,
        uint128 liquidity,
        bool swaps
    ) external {
        ILoopExecutor.Unwind memory u;
        u.repayAmount = bound(repay, 1e18, 2000e18);
        u.liquidity = uint128(bound(liquidity, 1e18, 1500e18));
        u.minSwapOut = swaps ? 1 : 0;
        u.sqrtPriceLimitX96 = swaps ? TickMath.getSqrtPriceAtTick(6000) : 0;
        u.maxFinalDebt = type(uint256).max;
        u.minHealthFactor = 1e18;
        u.deadline = SafeCast.toUint48(block.timestamp);
        vm.prank(ALICE);
        try ADAPTER.deleverage(POSITION, address(HOOK), MARKET, RESERVE, u) returns (
            ILoopExecutor.UnwindTotals memory t
        ) {
            repaid += t.repaid;
            ++unwinds;
        } catch {}
    }

    function swapPool(
        bool zeroForOne,
        uint128 amount
    ) external {
        amount = uint128(bound(amount, 1e15, 2000e18));
        ACTOR.swap(
            pool,
            zeroForOne,
            -int256(uint256(amount)),
            zeroForOne ? TickMath.getSqrtPriceAtTick(-3000) : TickMath.getSqrtPriceAtTick(3000)
        );
    }

    function roll(
        uint8 blocks
    ) external {
        vm.roll(vm.getBlockNumber() + bound(blocks, 1, 50));
        vm.warp(block.timestamp + 12);
    }
}

/// @title LoopHookInvariantTest
/// @notice Across any sequence of loops, deleverages, outside swaps and block jumps: the hook ends every call holding
/// nothing and owing no allowance, the LPVault's record of the NFT matches the PoolManager, the account's Aave supply
/// never exceeds its credit, the debt is at least what the loops borrowed less what was repaid (the rest is interest), and the pool's fee quote
/// stays below the cap Uniswap's fee libraries clamp to.
contract LoopHookInvariantTest is LoopHookTestBase {
    LoopHookHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new LoopHookHandler(adapter, hook, v4Actor, alice, position, MARKET, debtReserve, pool);
        targetContract(address(handler));
    }

    /// forge-config: default.invariant.runs = 16
    /// forge-config: default.invariant.depth = 24
    function invariant_hookHoldsNothingAndOwesNoAllowance() public view {
        assertEq(token0.balanceOf(address(executor)) + token1.balanceOf(address(executor)), 0);
        assertEq(token0.balanceOf(address(hook)) + token1.balanceOf(address(hook)), 0);
        address[4] memory spenders = [address(adapter), address(vault), permit2, address(flashPool)];
        for (uint256 i; i < spenders.length; ++i) {
            assertEq(token0.allowance(address(executor), spenders[i]), 0);
            assertEq(token1.allowance(address(executor), spenders[i]), 0);
        }
        (uint160 allowed0,,) = IAllowanceTransfer(permit2).allowance(address(executor), address(token0), router);
        (uint160 allowed1,,) = IAllowanceTransfer(permit2).allowance(address(executor), address(token1), router);
        assertEq(allowed0 + allowed1, 0);
    }

    /// forge-config: default.invariant.runs = 16
    /// forge-config: default.invariant.depth = 24
    function invariant_recordMatchesThePoolAndSupplyStaysWithinCredit() public view {
        (,,, uint128 live) = vault.positionInfo(position);
        assertEq(vault.getPosition(position).liquidity, live);
        assertLe(
            IAaveV4Spoke(address(spoke)).getUserSuppliedAssets(collateralReserve, account),
            vault.getPosition(position).credit
        );
    }

    /// forge-config: default.invariant.runs = 16
    /// forge-config: default.invariant.depth = 24
    function invariant_debtIsAtLeastBorrowedLessRepaid() public view {
        uint256 debt = spoke.getUserTotalDebt(debtReserve, account);
        // Debt plus repayments exceed the loans by the interest accrued over the block jumps; a few units of share
        // rounding per call are allowed.
        uint256 slack = 4 * (handler.loops() + handler.unwinds() + 1);
        assertGe(debt + handler.repaid() + slack, handler.borrowed());
    }

    /// forge-config: default.invariant.runs = 16
    /// forge-config: default.invariant.depth = 24
    function invariant_quoteStaysBelowTheFeeCap() public view {
        // StableFeeCalculation.MAX_FEE_E6 and VolatileFeeCalculation.MAX_FEE_E6: 1e6 - 2.
        assertLe(hook.quoteFee(_poolId(pool), true), 999_998);
        assertLe(hook.quoteFee(_poolId(pool), false), 999_998);
    }

    /// @notice The campaign is not vacuous: a loop and a deleverage land from the set-up state, also after a swap and a
    /// few blocks. Both handler actions swallow every revert, so without this a campaign of refused calls would pass.
    function test_handlerLandsALoopAndAnUnwind() public {
        handler.loop(100e18, 5000, 2);
        assertEq(handler.loops(), 1, "no loop landed");
        handler.swapPool(true, 10e18);
        handler.roll(3);
        handler.deleverage(50e18, 40e18, true);
        assertEq(handler.unwinds(), 1, "no unwind landed");
        handler.loop(50e18, 4000, 1);
        assertEq(handler.loops(), 2, "no second loop landed");
    }
}
