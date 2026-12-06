// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {
    IStableFeeConfiguration,
    StableFeeConfig,
    StableFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    StableFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/libraries/StableFeeCalculation.sol";
import {
    IVolatileFeeConfiguration,
    VolatileFeeConfig,
    VolatileFeeState
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {
    IVolatilePairHook
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatilePairHook.sol";
import {
    RelativeMove
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/RelativeMoveLibrary.sol";
import {
    VolatileFeeCalculation
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/libraries/VolatileFeeCalculation.sol";
import {UniversalRouterStandIn} from "../../script/deploy/local/UniversalRouterStandIn.sol";
import {AaveAdapter} from "../../src/AaveAdapter.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {LoopHook} from "../../src/hooks/LoopHook.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {LoopHookTestBase} from "../utils/LoopHookTestBase.sol";
import {ClTestToken} from "../utils/fixtures/ClPoolFixture.sol";
import {LoopScopeProbe} from "../utils/mocks/LoopHookMocks.sol";
import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {CustomRevert} from "@uniswap/v4-core/src/libraries/CustomRevert.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Vm} from "forge-std/Vm.sol";

/// @notice The PoolManager's protocol-fee admin calls (v4-core `IProtocolFees`).
interface IProtocolFeeAdmin {
    function setProtocolFeeController(
        address controller
    ) external;

    function setProtocolFee(
        PoolKey memory key,
        uint24 newProtocolFee
    ) external;
}

/// @notice The LoopHook end to end on the real PoolManager, PositionManager, Permit2 and Aave V4: loops, one-token
/// top-ups, deleverage and close, the adapter's authorization, the step and quote rules, the approved-hook list and the
/// StablePair fee.
abstract contract LoopHookIntegrationTest is LoopHookTestBase {
    bytes32 internal constant SWAP_TOPIC =
        keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)");
    uint160 internal constant MIN_LIMIT = TickMath.MIN_SQRT_PRICE + 1;
    uint160 internal constant MAX_LIMIT = TickMath.MAX_SQRT_PRICE - 1;
    /// @dev Aave V4 `ISpoke.HealthFactorBelowThreshold()`.
    bytes4 internal constant HEALTH_FACTOR_BELOW_THRESHOLD = bytes4(keccak256("HealthFactorBelowThreshold()"));

    // ─── Loop ───

    /// @notice Two steps on one NFT: the second draw fits only on the first step's collateral; the event carries the
    /// totals the call returns, and each total matches the chain.
    function test_loop_topsUpSameNftEmitsTotalsAndLeavesNothingBehind() public {
        token0.mint(address(executor), 1e18);
        token1.mint(address(executor), 2e18);
        uint256 alice0 = token0.balanceOf(alice);
        uint256 alice1 = token1.balanceOf(alice);
        ILoopExecutor.Step[] memory steps = _steps();
        assertGt(uint256(steps[0].borrowAmount) + steps[1].borrowAmount, 1600e18);

        uint256 snap = vm.snapshotState();
        ILoopExecutor.Totals memory expected = _loopAsAlice();
        vm.revertToState(snap);
        vm.expectEmit(true, true, true, true, address(executor));
        emit ILoopExecutor.LoopExecuted(alice, position, MARKET, debtReserve, expected);
        ILoopExecutor.Totals memory t = _loopAsAlice();

        ILPVault.Position memory updated = vault.getPosition(position);
        (,,, uint128 liveLiquidity) = vault.positionInfo(position);
        assertEq(t.borrowed, 2000e18, "borrowed");
        assertEq(t.swappedIn, 1000e18, "swapped in");
        assertGe(t.swappedOut, 960e18, "swapped out");
        assertEq(updated.liquidity, INITIAL_LIQUIDITY + t.liquidityAdded, "liquidity");
        assertEq(liveLiquidity, updated.liquidity, "live liquidity");
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), address(vault));
        assertEq(spoke.getUserSuppliedAssets(collateralReserve, account), updated.credit, "supply");
        assertEq(spoke.getUserTotalDebt(debtReserve, account), t.finalDebt, "final debt");
        assertApproxEqAbs(t.finalDebt, t.borrowed - t.repaid, 2, "debt is borrowed less repaid");
        assertEq(t.healthFactor, spoke.getUserAccountData(account).healthFactor, "health factor");
        assertGe(t.healthFactor, 1.1e18);
        assertEq(token0.balanceOf(alice) - alice0, t.refundedDebt, "debt refund");
        assertEq(token1.balanceOf(alice) - alice1, t.refundedOther, "other refund");
        _assertHookClean(1e18, 2e18);
    }

    function test_loop_secondStepFailureRollsBackLiquidityDebtAndPrice() public {
        ILoopExecutor.Step[] memory steps = _steps();
        steps[1].sqrtPriceLimitX96 = TickMath.getSqrtPriceAtTick(0);
        (uint160 startingPrice,) = _slot0V4(pool);
        vm.expectRevert(ILoopExecutor.SwapOutsideLimits.selector);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, _limits());
        _assertUntouched(startingPrice);
    }

    function test_loop_canBorrowTheOtherPoolCurrency() public {
        uint256 otherReserve = _configureDebt(token1);
        ILoopExecutor.Step[] memory steps = _steps();
        steps[0].sqrtPriceLimitX96 = TickMath.getSqrtPriceAtTick(600);
        steps[1].sqrtPriceLimitX96 = steps[0].sqrtPriceLimitX96;
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(position, address(hook), MARKET, otherReserve, steps, _limits());
        assertEq(vault.getPosition(position).liquidity, INITIAL_LIQUIDITY + t.liquidityAdded);
        assertEq(spoke.getUserTotalDebt(otherReserve, account), t.finalDebt);
        assertEq(spoke.getUserTotalDebt(debtReserve, account), 0);
        (uint160 price,) = _slot0V4(pool);
        assertGt(price, TickMath.getSqrtPriceAtTick(0));
    }

    function test_loop_enforcesFinalHealthFactorDebtAndLiquidity() public {
        ILoopExecutor.Limits memory limits = _limits();
        (uint160 startingPrice,) = _slot0V4(pool);
        limits.minHealthFactor = 100e18;
        vm.expectPartialRevert(ILoopExecutor.FinalLimits.selector);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), limits);
        limits = _limits();
        limits.maxFinalDebt = 1e18;
        vm.expectPartialRevert(ILoopExecutor.FinalLimits.selector);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), limits);
        limits = _limits();
        limits.minTotalLiquidityAdded = 10_000e18;
        vm.expectPartialRevert(ILoopExecutor.FinalLimits.selector);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), limits);
        _assertUntouched(startingPrice);
    }

    function test_loop_enforcesQuoteExpirationStepCapAndMinimumTopUp() public {
        ILoopExecutor.Limits memory limits = _limits();
        (uint160 startingPrice,) = _slot0V4(pool);
        vm.warp(uint256(limits.deadline) + 1);
        _expectLoopRevert(_steps(), limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector));
        limits = _limits();
        _expectLoopRevert(
            new ILoopExecutor.Step[](0), limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector)
        );
        ILoopExecutor.Step[] memory nine = new ILoopExecutor.Step[](executor.MAX_STEPS() + 1);
        _expectLoopRevert(nine, limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector));
        limits.minHealthFactor = 1e18 - 1;
        _expectLoopRevert(_steps(), limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector));
        limits = _limits();
        limits.minTotalLiquidityAdded = 0;
        _expectLoopRevert(_steps(), limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector));
        limits = _limits();
        limits.maxFinalDebt = 0;
        _expectLoopRevert(_steps(), limits, abi.encodeWithSelector(ILoopExecutor.InvalidLimits.selector));
        ILoopExecutor.Step[] memory steps = _steps();
        steps[1].minLiquidityAdded = 10_000e18;
        vm.expectPartialRevert(ILoopExecutor.TopUpMismatch.selector);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, _limits());
        _assertUntouched(startingPrice);
    }

    /// @notice Each step rule: a loan, a swap no larger than it, a minimum top-up, and the output minimum and price
    /// limit present exactly when the step swaps.
    function test_loop_rejectsMalformedSteps() public {
        bytes memory invalid = abi.encodeWithSelector(ILoopExecutor.InvalidStep.selector);
        ILoopExecutor.Step[] memory steps = _steps();
        steps[0].borrowAmount = 0;
        _expectLoopRevert(steps, _limits(), invalid);
        steps = _steps();
        steps[0].swapAmount = steps[0].borrowAmount + 1;
        _expectLoopRevert(steps, _limits(), invalid);
        steps = _steps();
        steps[0].minLiquidityAdded = 0;
        _expectLoopRevert(steps, _limits(), invalid);
        steps = _steps();
        steps[0].minSwapOut = 0;
        _expectLoopRevert(steps, _limits(), invalid);
        steps = _steps();
        steps[0].sqrtPriceLimitX96 = TickMath.MIN_SQRT_PRICE;
        _expectLoopRevert(steps, _limits(), invalid);
        steps[0].sqrtPriceLimitX96 = TickMath.MAX_SQRT_PRICE;
        _expectLoopRevert(steps, _limits(), invalid);
        steps = _steps();
        steps[0].swapAmount = 0;
        _expectLoopRevert(steps, _limits(), invalid);
        steps[0].minSwapOut = 0;
        _expectLoopRevert(steps, _limits(), invalid);
    }

    /// @notice An NFT above the price needs only token0: a step without a swap tops it up with the loan alone.
    function test_loop_topsUpAnOutOfRangeNftWithoutASwap() public {
        bytes32 nft = _customRangeNft(60, 600);
        uint256 alice1 = token1.balanceOf(alice);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = ILoopExecutor.Step(100e18, 0, 0, 0, 1, _noLegs());
        ILoopExecutor.Limits memory limits =
            ILoopExecutor.Limits(100e18, 1e18, 1, SafeCast.toUint48(block.timestamp + 60));
        uint128 before = vault.getPosition(nft).liquidity;
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(nft, address(hook), CUSTOM_MARKET, debtReserve, steps, limits);
        assertEq(t.swappedIn, 0);
        assertEq(t.swappedOut, 0);
        assertGt(t.liquidityAdded, 0);
        assertEq(vault.getPosition(nft).liquidity, before + t.liquidityAdded);
        assertEq(token1.balanceOf(alice), alice1);
        _assertHookClean(0, 0);
    }

    /// @notice An NFT below the price needs only token1: a step swapping its whole loan tops it up with the output alone.
    function test_loop_topsUpAnOutOfRangeNftWithItsWholeLoanSwapped() public {
        bytes32 nft = _customRangeNft(-600, -60);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = ILoopExecutor.Step(100e18, 100e18, 90e18, TickMath.getSqrtPriceAtTick(-600), 1, _noLegs());
        ILoopExecutor.Limits memory limits =
            ILoopExecutor.Limits(100e18, 1e18, 1, SafeCast.toUint48(block.timestamp + 60));
        uint128 before = vault.getPosition(nft).liquidity;
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(nft, address(hook), CUSTOM_MARKET, debtReserve, steps, limits);
        assertEq(t.swappedIn, 100e18);
        assertGt(t.liquidityAdded, 0);
        assertEq(vault.getPosition(nft).liquidity, before + t.liquidityAdded);
        assertEq(t.repaid, 0, "the whole loan was swapped");
        _assertHookClean(0, 0);
    }

    /// @notice A one-token top-up of an NFT in range adds no liquidity, which the LPVault refuses.
    function test_loop_oneTokenTopUpOfAnInRangeNftFailsItsMinimum() public {
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = ILoopExecutor.Step(100e18, 0, 0, 0, 1, _noLegs());
        vm.expectRevert(abi.encodeWithSelector(ILPVault.InvalidAmount.selector, position, 0));
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, _limits());
    }

    function test_loop_usesOldPledgedMarketWhenNewDepositsRouteElsewhere() public {
        _setMarket(_poolId(pool), SECOND_MARKET, false, IRiskModule.MarketKind.FullRange, LOWER, UPPER);
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        this.mintForRangeTest(pool, LOWER, UPPER);
        ILoopExecutor.Totals memory t = _loopAsAlice();
        assertGt(t.liquidityAdded, 940e18);
        assertEq(vault.getPosition(position).marketId, MARKET);
    }

    // ─── Authorization ───

    function test_loop_requiresAdapterOwnerMarketAndApprovedHook() public {
        ILoopExecutor.Step[] memory steps = _steps();
        ILoopExecutor.Limits memory limits = _limits();
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.loop(alice, position, MARKET, debtReserve, steps, limits);
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.unwind(alice, position, MARKET, debtReserve, _unwindQuote(1, 1), false);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotPositionOwner.selector, position, bob));
        vm.prank(bob);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, limits);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.UnexpectedLoopMarket.selector, 2, MARKET));
        vm.prank(alice);
        adapter.loop(position, address(hook), 2, debtReserve, steps, limits);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, _poolId(pool), bob));
        vm.prank(alice);
        adapter.loop(position, bob, MARKET, debtReserve, steps, limits);
        vault.setHookApproval(address(hook), false);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, _poolId(pool), address(hook)));
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, limits);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, _poolId(pool), address(hook)));
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(1, 1));
    }

    function test_loop_refusesAnInactiveMarket() public {
        _setMarket(_poolId(pool), MARKET, false, IRiskModule.MarketKind.FullRange, LOWER, UPPER);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.MarketNotActive.selector, MARKET));
        _loopAsAlice();
    }

    function test_loop_refusesDebtReservesOffTheSpokeHubOrThePair() public {
        ClTestToken stranger = new ClTestToken("DAI", 18);
        uint256 strangerReserve = _configureDebt(stranger);
        vm.expectRevert(
            abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, strangerReserve, address(stranger))
        );
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, strangerReserve, _steps(), _limits());
        risk.setDebtReserve(
            address(spoke), debtReserve, IRiskModule.DebtReserve(makeAddr("otherHub"), address(token0), 0)
        );
        vm.expectRevert(
            abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, debtReserve, address(token0))
        );
        _loopAsAlice();
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, 99, address(0)));
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, 99, _steps(), _limits());
    }

    /// @notice The borrow gate is the RiskModule's own: no keeper, no loan.
    function test_loop_stopsWhenTheRiskModuleStopsBorrowing() public {
        risk.setKeeperCount(0);
        vm.expectRevert(IRiskModule.NoActiveKeeper.selector);
        _loopAsAlice();
    }

    /// @notice Outside the wallet's open call, and inside it for another kind of call, every hook entry point of the
    /// adapter is refused.
    function test_forLoopCallsNeedTheOpenCallOfTheirKind() public {
        bytes memory refused = abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor));
        vm.startPrank(address(executor));
        vm.expectRevert(refused);
        adapter.borrowForLoop(alice, position, debtReserve, 1);
        vm.expectRevert(refused);
        adapter.addForLoop(alice, position, debtReserve, 1, 1);
        vm.expectRevert(refused);
        adapter.repayForLoop(alice, position, debtReserve, 1);
        vm.expectRevert(refused);
        adapter.withdrawForLoop(alice, position, debtReserve, 1, 0, 0);
        vm.stopPrank();

        _loopAsAlice();
        vm.etch(address(executor), address(new LoopScopeProbe(address(adapter), address(hook), 0)).code);
        vm.expectRevert(refused);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), _limits());
        vm.expectRevert(refused);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(1, 1));
        vm.etch(address(executor), address(new LoopScopeProbe(address(adapter), address(hook), 1)).code);
        vm.expectRevert(refused);
        vm.prank(alice);
        adapter.close(position, address(hook), MARKET, debtReserve, _unwindQuote(1, 1));
    }

    /// @notice Only a close may release the NFT: the adapter refuses a release asked inside a deleverage.
    function test_withdrawForLoop_releasesOnlyInsideAClose() public {
        _loopAsAlice();
        vm.etch(address(executor), address(new LoopScopeProbe(address(adapter), address(hook), 2)).code);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor)));
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(1, 1));
    }

    // ─── Deleverage and close ───

    /// @notice Repays 500 first with the flash loan, removes 300 liquidity, swaps the token1 into token0, pays the loan
    /// and its premium, repays more with what is left; the event carries the totals and the totals match the chain.
    function test_deleverage_repaysFirstAndAccountsForEveryToken() public {
        _loopAsAlice();
        uint256 debtBefore = spoke.getUserTotalDebt(debtReserve, account);
        uint256 hfBefore = spoke.getUserAccountData(account).healthFactor;
        uint128 liquidityBefore = vault.getPosition(position).liquidity;
        uint256 alice0 = token0.balanceOf(alice);
        uint256 alice1 = token1.balanceOf(alice);
        ILoopExecutor.Unwind memory u = _unwindQuote(500e18, 300e18);

        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory expected = adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        vm.revertToState(snap);
        vm.expectEmit(true, true, true, true, address(executor));
        emit ILoopExecutor.UnwindExecuted(alice, position, MARKET, debtReserve, expected);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.deleverage(position, address(hook), MARKET, debtReserve, u);

        assertEq(t.flashed, 500e18);
        assertEq(t.premium, (uint256(500e18) * 5 + 9999) / 10_000);
        assertGt(t.repaid, t.flashed, "the proceeds left after the loan repaid more");
        assertEq(t.liquidityRemoved, 300e18);
        assertGt(t.swappedIn, 290e18);
        assertGt(t.swappedOut, 280e18);
        assertEq(t.refundedDebt, 0);
        assertEq(t.refundedOther, 0);
        assertFalse(t.closed);
        assertApproxEqAbs(t.finalDebt, debtBefore - t.repaid, 2);
        assertEq(t.finalDebt, spoke.getUserTotalDebt(debtReserve, account));
        assertGt(t.healthFactor, hfBefore);
        assertEq(vault.getPosition(position).liquidity, liquidityBefore - 300e18);
        assertEq(spoke.getUserSuppliedAssets(collateralReserve, account), vault.getPosition(position).credit);
        assertEq(token0.balanceOf(alice), alice0);
        assertEq(token1.balanceOf(alice), alice1);
        assertEq(token0.allowance(address(executor), address(flashPool)), 0);
        _assertHookClean(0, 0);
    }

    /// @notice Without a swap the other token removed goes to the wallet, and the debt token covers the loan.
    function test_deleverage_withoutSwapRefundsTheOtherToken() public {
        _loopAsAlice();
        uint256 alice1 = token1.balanceOf(alice);
        ILoopExecutor.Unwind memory u = _unwindQuote(200e18, 300e18);
        u.minSwapOut = 0;
        u.sqrtPriceLimitX96 = 0;
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        assertEq(t.swappedIn, 0);
        assertGt(t.refundedOther, 290e18);
        assertEq(token1.balanceOf(alice) - alice1, t.refundedOther);
        _assertHookClean(0, 0);
    }

    /// @notice A repayment larger than the debt is capped at it; what the proceeds leave is refunded.
    function test_deleverage_capsTheRepaymentAtTheDebtAndRefundsTheRest() public {
        _loopAsAlice();
        uint256 debt = spoke.getUserTotalDebt(debtReserve, account);
        uint256 alice0 = token0.balanceOf(alice);
        ILoopExecutor.Unwind memory u = _unwindQuote(type(uint256).max, 1100e18);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        assertEq(t.flashed, debt);
        assertEq(t.finalDebt, 0);
        assertGt(t.refundedDebt, 0);
        assertEq(token0.balanceOf(alice) - alice0, t.refundedDebt);
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), address(vault), "deleverage keeps the NFT pledged");
    }

    /// @notice Close repays the whole debt and releases the NFT with its remaining liquidity to the wallet.
    function test_close_repaysAllAndReturnsTheNft() public {
        _loopAsAlice();
        uint128 liquidityBefore = vault.getPosition(position).liquidity;
        uint256 alice0 = token0.balanceOf(alice);
        ILoopExecutor.Unwind memory u = _unwindQuote(type(uint256).max, 1100e18);
        u.maxFinalDebt = 0;
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.close(position, address(hook), MARKET, debtReserve, u);
        assertTrue(t.closed);
        assertEq(t.finalDebt, 0);
        assertEq(spoke.getUserTotalDebt(debtReserve, account), 0);
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), alice);
        assertEq(vault.getPosition(position).account, address(0));
        (,,, uint128 live) = vault.positionInfo(position);
        assertEq(live, liquidityBefore - 1100e18);
        // The release also pays the NFT's held fees to the wallet.
        assertGe(token0.balanceOf(alice) - alice0, t.refundedDebt);
        assertEq(spoke.getUserSuppliedAssets(collateralReserve, account), 0);
        _assertHookClean(0, 0);
    }

    /// @notice Closing one of two NFTs repays only the quote's amount: the other NFT keeps backing the rest, the closed
    /// NFT's proceeds are not spent on it, and the release passes Aave's health check.
    function test_close_repaysOnlyItsQuoteAndLeavesTheRestOnTheOtherNft() public {
        bytes32 second = _pledged(alice, pool, LOWER, UPPER, INITIAL_LIQUIDITY);
        _loopAsAlice();
        uint256 debtBefore = spoke.getUserTotalDebt(debtReserve, account);
        uint256 alice0 = token0.balanceOf(alice);
        ILoopExecutor.Unwind memory u = _unwindQuote(600e18, 400e18);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.close(second, address(hook), MARKET, debtReserve, u);
        assertTrue(t.closed);
        assertEq(t.flashed, 600e18);
        assertEq(t.repaid, 600e18, "no more than the quote");
        assertApproxEqAbs(t.finalDebt, debtBefore - 600e18, 2);
        assertGt(t.refundedDebt, 150e18, "the proceeds above the quote go to the wallet");
        assertGe(token0.balanceOf(alice) - alice0, t.refundedDebt);
        assertEq(IERC721(address(posm)).ownerOf(uint256(second)), alice);
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), address(vault), "the other NFT stays pledged");
        assertEq(spoke.getUserSuppliedAssets(collateralReserve, account), vault.getPosition(position).credit);
        _assertHookClean(0, 0);
    }

    /// @notice A close's quote bounds the health factor after the release too.
    function test_close_enforcesTheQuotedHealthFactor() public {
        bytes32 second = _pledged(alice, pool, LOWER, UPPER, INITIAL_LIQUIDITY);
        _loopAsAlice();
        ILoopExecutor.Unwind memory u = _unwindQuote(600e18, 400e18);
        u.minHealthFactor = 100e18;
        vm.expectPartialRevert(ILoopExecutor.FinalLimits.selector);
        vm.prank(alice);
        adapter.close(second, address(hook), MARKET, debtReserve, u);
    }

    /// @notice A deleverage that would remove all the liquidity is a close and is refused.
    function test_deleverage_refusesRemovingAllTheLiquidity() public {
        _loopAsAlice();
        uint128 all = vault.getPosition(position).liquidity;
        _expectDeleverageRevert(_unwindQuote(500e18, all), abi.encodeWithSelector(ILoopExecutor.InvalidUnwind.selector));
        _expectDeleverageRevert(
            _unwindQuote(500e18, all + 1), abi.encodeWithSelector(ILoopExecutor.InvalidUnwind.selector)
        );
    }

    /// @notice Unwinding is allowed on an inactive market: it only lowers risk.
    function test_deleverage_worksOnAnInactiveMarket() public {
        _loopAsAlice();
        _setMarket(_poolId(pool), MARKET, false, IRiskModule.MarketKind.FullRange, LOWER, UPPER);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t =
            adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(500e18, 300e18));
        assertGt(t.repaid, 0);
    }

    function test_unwind_rejectsMalformedQuotes() public {
        _loopAsAlice();
        bytes memory invalid = abi.encodeWithSelector(ILoopExecutor.InvalidUnwind.selector);
        ILoopExecutor.Unwind memory u = _unwindQuote(500e18, 300e18);
        u.deadline = SafeCast.toUint48(block.timestamp - 1);
        _expectDeleverageRevert(u, invalid);
        u = _unwindQuote(500e18, 0);
        _expectDeleverageRevert(u, invalid);
        u = _unwindQuote(500e18, 300e18);
        u.minHealthFactor = 1e18 - 1;
        _expectDeleverageRevert(u, invalid);
        u = _unwindQuote(500e18, 300e18);
        u.sqrtPriceLimitX96 = 0;
        _expectDeleverageRevert(u, invalid);
        u = _unwindQuote(500e18, 300e18);
        u.minSwapOut = 0;
        _expectDeleverageRevert(u, invalid);
        u = _unwindQuote(0, 300e18);
        _expectDeleverageRevert(u, invalid);
    }

    function test_unwind_refusesWithoutDebt() public {
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.NothingToRepay.selector, account, debtReserve));
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(1, 1));
    }

    function test_unwind_revertsWhenProceedsMissTheLoanTheSwapOrTheLimits() public {
        _loopAsAlice();
        uint256 debtBefore = spoke.getUserTotalDebt(debtReserve, account);
        vm.expectPartialRevert(ILoopExecutor.InsufficientProceeds.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(500e18, 100e18));
        ILoopExecutor.Unwind memory u = _unwindQuote(500e18, 300e18);
        u.minSwapOut = 1000e18;
        vm.expectPartialRevert(UniversalRouterStandIn.V4TooLittleReceived.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        u = _unwindQuote(500e18, 300e18);
        (u.sqrtPriceLimitX96,) = _slot0V4(pool);
        vm.expectRevert(ILoopExecutor.SwapOutsideLimits.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        u = _unwindQuote(500e18, 300e18);
        u.maxFinalDebt = 1e18;
        vm.expectPartialRevert(ILoopExecutor.FinalLimits.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
        // A close of the account's only NFT that leaves debt fails Aave's health check on the release.
        vm.expectRevert(HEALTH_FACTOR_BELOW_THRESHOLD);
        vm.prank(alice);
        adapter.close(position, address(hook), MARKET, debtReserve, _unwindQuote(500e18, 300e18));
        assertEq(spoke.getUserTotalDebt(debtReserve, account), debtBefore);
    }

    /// @notice An NFT whose removal returns no token1 cannot fund a quoted swap.
    function test_unwind_refusesASwapWithNothingToSwap() public {
        bytes32 nft = _customRangeNft(60, 600);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](1);
        steps[0] = ILoopExecutor.Step(100e18, 0, 0, 0, 1, _noLegs());
        vm.prank(alice);
        adapter.loop(
            nft,
            address(hook),
            CUSTOM_MARKET,
            debtReserve,
            steps,
            ILoopExecutor.Limits(100e18, 1e18, 1, SafeCast.toUint48(block.timestamp + 60))
        );
        vm.expectRevert(ILoopExecutor.SwapOutsideLimits.selector);
        vm.prank(alice);
        adapter.deleverage(nft, address(hook), CUSTOM_MARKET, debtReserve, _unwindQuote(10e18, 10e18));
    }

    /// @notice The flash-loan callback takes only the Pool's call for this hook's own open loan.
    function test_unwind_flashCallbackRefusesForeignCalls() public {
        address[] memory assets = new address[](1);
        assets[0] = address(token0);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = 1;
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        executor.executeOperation(assets, amounts, amounts, address(executor), "");
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        vm.prank(address(flashPool));
        executor.executeOperation(assets, amounts, amounts, bob, "");
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        flashPool.flashLoan(address(executor), assets, amounts, new uint256[](1), bob, "", 0);
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        vm.prank(address(flashPool));
        executor.executeOperation(new address[](2), amounts, amounts, address(executor), "");
    }

    /// @notice A Pool that lends without calling back leaves the context open, which the unwind refuses.
    function test_unwind_refusesALoanWithoutItsCallback() public {
        _loopAsAlice();
        flashPool.setSkipCallback(true);
        vm.expectRevert(ILoopExecutor.InvalidFlashCallback.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, _unwindQuote(500e18, 300e18));
    }

    // ─── Approved hooks and registration ───

    function test_hookApproval_listAndRegistrationRules() public {
        address offList = address(uint160(0x5555) << 144 | HOOK_FLAGS);
        LoopExecutor offListExecutor =
            new LoopExecutor(offList, address(adapter), router, IAllowanceTransfer(permit2), address(flashPool));
        deployCodeTo(
            "LoopHook.sol:LoopHook",
            abi.encode(pm, address(adapter), address(offListExecutor), uint256(1), address(manager)),
            offList
        );
        assertTrue(vault.isApprovedHook(address(hook)));
        assertFalse(vault.isApprovedHook(offList));
        PoolKey memory key = _key(address(token0), address(token1), LPFeeLibrary.DYNAMIC_FEE_FLAG, 10);
        key.hooks = IHooks(offList);
        pm.initialize(key, TickMath.getSqrtPriceAtTick(0));
        LoopHook(offList).setStableFeeConfig(_integrationKey(key), _stableConfig());
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, _poolId(key)));
        vault.registerHookedPool(_integrationKey(key));
        vm.expectEmit(true, false, false, true, address(vault));
        emit IUniswapV4Integration.HookApprovalSet(offList, true);
        vault.setHookApproval(offList, true);
        assertEq(vault.registerHookedPool(_integrationKey(key)), _poolId(key));
        vm.expectEmit(true, false, false, true, address(vault));
        emit IUniswapV4Integration.HookApprovalSet(offList, false);
        vault.setHookApproval(offList, false);
        assertFalse(vault.isApprovedHook(offList));

        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, bob));
        vault.setHookApproval(bob, true);
        address removes = address(uint160(0x6666) << 144 | HOOK_FLAGS | uint160(Hooks.BEFORE_REMOVE_LIQUIDITY_FLAG));
        vm.etch(removes, hex"00");
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, removes));
        vault.setHookApproval(removes, true);
        address returnsDelta =
            address(uint160(0x7777) << 144 | HOOK_FLAGS | uint160(Hooks.AFTER_ADD_LIQUIDITY_RETURNS_DELTA_FLAG));
        vm.etch(returnsDelta, hex"00");
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, returnsDelta));
        vault.setHookApproval(returnsDelta, true);

        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        vault.setHookApproval(offList, true);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        vault.registerHookedPool(_integrationKey(key));
    }

    /// @notice A hookless key goes through `registerPool`, a hooked one never; an uninitialized hooked pool is refused.
    function test_registration_keepsHooklessAndHookedPathsApart() public {
        PoolKey memory hooked = _createHookedPool(10);
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, _poolId(hooked)));
        vault.registerPool(_integrationKey(hooked));
        PoolKey memory uninitialized = _key(address(token0), address(token1), LPFeeLibrary.DYNAMIC_FEE_FLAG, 1);
        uninitialized.hooks = IHooks(address(hook));
        _configureFee(uninitialized);
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, _poolId(uninitialized)));
        vault.registerHookedPool(_integrationKey(uninitialized));
    }

    /// @notice A pool registers only after its fee mode is set, so a listed pool always swaps.
    function test_registration_needsTheFeeModeFirst() public {
        PoolKey memory unconfigured = _createUnconfiguredPool(LPFeeLibrary.DYNAMIC_FEE_FLAG, 10);
        vm.expectRevert(abi.encodeWithSelector(ILoopHook.InvalidFeePolicy.selector, _poolId(unconfigured)));
        vault.registerHookedPool(_integrationKey(unconfigured));
        _configureFee(unconfigured);
        assertEq(vault.registerHookedPool(_integrationKey(unconfigured)), _poolId(unconfigured));
    }

    function test_poolAndRangeChecksUseExactPoolIdAndAvanaMarket() public {
        PoolKey memory secondPool = _createHookedPool(10);
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        this.mintForRangeTest(secondPool, LOWER, UPPER);
        _list(secondPool, SECOND_MARKET, false);
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        this.mintForRangeTest(secondPool, LOWER, UPPER);
        _setMarket(_poolId(secondPool), SECOND_MARKET, true, IRiskModule.MarketKind.FullRange, LOWER, UPPER);
        vm.expectPartialRevert(CustomRevert.WrappedError.selector);
        this.mintForRangeTest(secondPool, -120, 120);
        uint256 secondNft = _mintV4(alice, secondPool, LOWER, UPPER, INITIAL_LIQUIDITY);
        assertEq(IERC721(address(posm)).ownerOf(secondNft), alice);
    }

    function mintForRangeTest(
        PoolKey calldata key,
        int24 lower,
        int24 upper
    ) external {
        _mintV4(alice, key, lower, upper, INITIAL_LIQUIDITY);
    }

    // ─── Fees (both modes) ───

    /// @notice The suite's pool carries the suite's fee mode, and only that mode's configuration.
    function test_fee_poolIsInTheSuiteMode() public view {
        assertEq(uint8(hook.feeMode(_poolId(pool))), uint8(_mode()));
        (StableFeeConfig memory stable,) = hook.stableFee(_poolId(pool));
        (VolatileFeeConfig memory volatile_,) = hook.volatileFee(_poolId(pool));
        assertEq(stable.k != 0, _mode() == ILoopHook.FeeMode.Stable);
        assertEq(volatile_.restingSpreadE6 != 0, _mode() == ILoopHook.FeeMode.Volatile);
    }

    /// @notice The loop's own swap, and each later swap of the same block, pays exactly the fee `quoteFee` showed.
    function test_quoteFee_equalsTheChargedFee() public {
        uint24 quoted = hook.quoteFee(_poolId(pool), true);
        vm.recordLogs();
        _loopAsAlice();
        assertEq(_firstSwapFee(), quoted, "the loop's first swap");
        for (uint256 i; i < 2; ++i) {
            bool zeroForOne = i == 0;
            quoted = hook.quoteFee(_poolId(pool), zeroForOne);
            vm.recordLogs();
            v4Actor.swap(pool, zeroForOne, -int256(uint256(50e18)), zeroForOne ? MIN_LIMIT : MAX_LIMIT);
            assertEq(_lastSwapFee(), quoted, "a later swap of the block");
        }
        vm.roll(vm.getBlockNumber() + 1);
        quoted = hook.quoteFee(_poolId(pool), false);
        vm.recordLogs();
        v4Actor.swap(pool, false, -int256(uint256(50e18)), MAX_LIMIT);
        assertEq(_lastSwapFee(), quoted, "the first swap of the next block");
    }

    /// @notice `quoteFee` is the LP fee alone: with a v4 protocol fee on, the swap pays both and the quote stays the
    /// LP fee `beforeSwap` applies.
    function test_quoteFee_isTheLpFeeWithoutTheProtocolFee() public {
        IProtocolFeeAdmin(address(pm)).setProtocolFeeController(address(this));
        IProtocolFeeAdmin(address(pm)).setProtocolFee(pool, 100 | (100 << 12));
        uint24 quoted = hook.quoteFee(_poolId(pool), true);
        vm.recordLogs();
        v4Actor.swap(pool, true, -int256(uint256(50e18)), MIN_LIMIT);
        // v4-core `ProtocolFeeLibrary.calculateSwapFee`: the protocol fee plus the LP fee, less their product.
        uint256 swapFee = 100 + uint256(quoted) - (100 * uint256(quoted)) / 1e6;
        assertGt(swapFee, quoted);
        assertEq(_lastSwapFee(), swapFee);
    }

    /// @notice Every Loop pool has a dynamic fee: a fixed-fee key of the hook is refused by both setters and by the
    /// LPVault.
    function test_fee_fixedFeePoolsAreRefused() public {
        PoolKey memory fixedPool = _createUnconfiguredPool(500, 10);
        bytes memory refused = abi.encodeWithSelector(ILoopHook.InvalidFeePolicy.selector, _poolId(fixedPool));
        vm.expectRevert(refused);
        hook.setStableFeeConfig(_integrationKey(fixedPool), _stableConfig());
        vm.expectRevert(refused);
        hook.setVolatileFeeConfig(_integrationKey(fixedPool), _volatileConfig());
        vault.setHookApproval(address(hook), true);
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.UnsupportedPool.selector, _poolId(fixedPool)));
        vault.registerHookedPool(_integrationKey(fixedPool));
        vm.expectRevert(refused);
        hook.quoteFee(_poolId(fixedPool), true);
    }

    /// @notice A pool without a fee mode quotes nothing and swaps nothing.
    function test_fee_unconfiguredPoolRefusesSwapsAndQuotes() public {
        PoolKey memory unconfigured = _createUnconfiguredPool(LPFeeLibrary.DYNAMIC_FEE_FLAG, 10);
        bytes memory refused = abi.encodeWithSelector(ILoopHook.InvalidFeePolicy.selector, _poolId(unconfigured));
        vm.expectRevert(refused);
        hook.quoteFee(_poolId(unconfigured), true);
        vm.expectRevert(refused);
        vm.prank(address(pm));
        hook.beforeSwap(router, unconfigured, IPoolManager.SwapParams(true, -1, 0), "");
        PoolKey memory hookless = unconfigured;
        hookless.hooks = IHooks(address(0));
        vm.expectRevert(abi.encodeWithSelector(ILoopHook.InvalidFeePolicy.selector, _poolId(hookless)));
        hook.setStableFeeConfig(_integrationKey(hookless), _stableConfig());
    }

    /// @notice Each setter checks its configuration as Uniswap's `StableFeeConfiguration` and
    /// `VolatileFeeConfiguration` do, with their errors, and only governance may call it.
    function test_fee_settersCheckUniswapsRulesAndAccess() public {
        UniswapV4PoolKey memory key = _integrationKey(_createUnconfiguredPool(LPFeeLibrary.DYNAMIC_FEE_FLAG, 10));
        StableFeeConfig memory sc = _stableConfig();
        sc.k = 0;
        _expectStable(key, sc, abi.encodeWithSelector(IStableFeeConfiguration.InvalidK.selector, 0));
        sc = _stableConfig();
        sc.optimalFeeE6 = 10_001;
        _expectStable(key, sc, abi.encodeWithSelector(IStableFeeConfiguration.InvalidOptimalFeeE6.selector, 10_001));
        sc = _stableConfig();
        sc.targetMultiplier = 101;
        _expectStable(key, sc, abi.encodeWithSelector(IStableFeeConfiguration.InvalidTargetMultiplier.selector, 101));
        sc = _stableConfig();
        sc.referenceSqrtPriceX96 = 0;
        _expectStable(key, sc, abi.encodeWithSelector(IStableFeeConfiguration.InvalidReferenceSqrtPriceX96.selector, 0));
        sc.referenceSqrtPriceX96 = TickMath.MAX_SQRT_PRICE;
        _expectStable(
            key,
            sc,
            abi.encodeWithSelector(
                IStableFeeConfiguration.InvalidReferenceSqrtPriceX96.selector, TickMath.MAX_SQRT_PRICE
            )
        );

        VolatileFeeConfig memory vc = _volatileConfig();
        vc.restingSpreadE6 = 0;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.RestingSpreadCannotBeZero.selector));
        vc = _volatileConfig();
        vc.restingSpreadE6 = 1_999_997;
        _expectVolatile(
            key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.RestingSpreadTooLarge.selector, 1_999_997)
        );
        vc = _volatileConfig();
        vc.maxSkewE6 = 801;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.MaxSkewTooLarge.selector, 801, 800));
        vc.maxSkewE6 = 399;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.MaxSkewTooSmall.selector, 399, 800));
        vc = _volatileConfig();
        (vc.restingSpreadE6, vc.maxSkewE6, vc.maxSkewStepE6) = (1_999_996, 999_999, 0);
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.MaxSkewAboveMaxFee.selector, 999_999));
        vc = _volatileConfig();
        vc.maxSkewStepE6 = 801;
        _expectVolatile(
            key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.MaxSkewStepTooLarge.selector, 801, 800, 800)
        );
        vc = _volatileConfig();
        vc.maxMidFadeE6 = 999_999;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.MaxMidFadeTooLarge.selector, 999_999));
        vc = _volatileConfig();
        vc.backrunCaptureFractionE6 = 1_000_001;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.FractionTooLarge.selector, 1_000_001));
        vc = _volatileConfig();
        vc.restoreFractionE6 = 1_000_001;
        _expectVolatile(key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.FractionTooLarge.selector, 1_000_001));
        vc = _volatileConfig();
        vc.backrunThresholdE6 = 1_000_000;
        _expectVolatile(
            key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.ThresholdTooLarge.selector, 1_000_000)
        );
        vc = _volatileConfig();
        vc.restoreThresholdE6 = 1_000_000;
        _expectVolatile(
            key, vc, abi.encodeWithSelector(IVolatileFeeConfiguration.ThresholdTooLarge.selector, 1_000_000)
        );

        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        hook.setStableFeeConfig(key, _stableConfig());
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        hook.setVolatileFeeConfig(key, _volatileConfig());
    }

    /// @notice A pool switches mode only by governance, and the other mode's configuration and state are dropped.
    function test_fee_switchingModeStartsClean() public {
        UniswapV4PoolKey memory key = _integrationKey(_createUnconfiguredPool(LPFeeLibrary.DYNAMIC_FEE_FLAG, 10));
        bytes32 id = keccak256(abi.encode(key));
        vm.expectEmit(true, false, false, true, address(hook));
        emit IStableFeeConfiguration.FeeConfigUpdated(PoolId.wrap(id), _stableConfig());
        hook.setStableFeeConfig(key, _stableConfig());
        assertEq(uint8(hook.feeMode(id)), uint8(ILoopHook.FeeMode.Stable));
        vm.expectEmit(true, false, false, true, address(hook));
        emit IVolatileFeeConfiguration.FeeConfigUpdated(PoolId.wrap(id), _volatileConfig());
        hook.setVolatileFeeConfig(key, _volatileConfig());
        assertEq(uint8(hook.feeMode(id)), uint8(ILoopHook.FeeMode.Volatile));
        (StableFeeConfig memory stable, StableFeeState memory stableState) = hook.stableFee(id);
        assertEq(stable.k, 0);
        assertEq(stableState.blockNumber, 0);
        (, VolatileFeeState memory volatileState) = hook.volatileFee(id);
        assertEq(volatileState.askPermFeeE6, 400, "neutral: half the resting spread");
        assertEq(hook.quoteFee(id, true), 400);
    }

    function test_donation_reachesInRangePledgedPositions() public {
        (uint256 fees0Before, uint256 fees1Before) = vault.feesOf(position);
        v4Actor.donate(pool, 101e18, 202e18);
        (uint256 fees0After, uint256 fees1After) = vault.feesOf(position);
        assertGt(fees0After, fees0Before);
        assertGt(fees1After, fees1Before);
    }

    // ─── Deployment and callbacks ───

    /// @notice The hook needs code at the adapter and the executor, an executor built for its own address and adapter, a
    /// nonzero temporary-fee block gap, and an LPVault on its PoolManager; the executor needs code at each of its
    /// contracts and a hook address.
    function test_constructor_refusesMissingContractsAndMismatchedPairs() public {
        address flagged = address(uint160(0x8888) << 144 | HOOK_FLAGS);
        address foreign = address(
            new LoopExecutor(
                makeAddr("otherHook"), address(adapter), router, IAllowanceTransfer(permit2), address(flashPool)
            )
        );
        address mine = address(
            new LoopExecutor(flagged, address(adapter), router, IAllowanceTransfer(permit2), address(flashPool))
        );
        address[5] memory adapters = [bob, address(adapter), address(adapter), address(adapter), address(adapter)];
        address[5] memory executors = [mine, bob, foreign, mine, mine];
        uint256[5] memory gaps = [uint256(1), 1, 1, 0, 1];
        address[5] memory managers = [address(pm), address(pm), address(pm), address(pm), address(posm)];
        for (uint256 i; i < 5; ++i) {
            vm.etch(
                flagged,
                abi.encodePacked(
                    vm.getCode("LoopHook.sol:LoopHook"),
                    abi.encode(managers[i], adapters[i], executors[i], gaps[i], address(manager))
                )
            );
            (bool ok, bytes memory ret) = flagged.call("");
            assertFalse(ok);
            assertEq(bytes4(ret), ILoopHook.InvalidDeployment.selector);
        }
        address[5] memory hooks = [address(0), flagged, flagged, flagged, flagged];
        address[5] memory eAdapters = [address(adapter), bob, address(adapter), address(adapter), address(adapter)];
        address[5] memory routers = [router, router, bob, router, router];
        address[5] memory permits = [permit2, permit2, permit2, bob, permit2];
        address[5] memory pools = [address(flashPool), address(flashPool), address(flashPool), address(flashPool), bob];
        for (uint256 i; i < 5; ++i) {
            vm.expectRevert(ILoopExecutor.InvalidDeployment.selector);
            new LoopExecutor(hooks[i], eAdapters[i], routers[i], IAllowanceTransfer(permits[i]), pools[i]);
        }
    }

    /// @notice A liquidity add from any other router than the PositionManager routes by its ticks, even with a salt
    /// equal to a pledged NFT's: it never inherits that NFT's market.
    function test_beforeAddLiquidity_ignoresSaltsFromOtherRouters() public {
        IPoolManager.ModifyLiquidityParams memory params = IPoolManager.ModifyLiquidityParams(-120, 120, 1e18, position);
        (bool ok, bytes memory ret) =
            v4Actor.callInside(address(pm), abi.encodeCall(IPoolManager.modifyLiquidity, (pool, params, "")));
        assertFalse(ok);
        assertEq(bytes4(ret), CustomRevert.WrappedError.selector);
    }

    /// @notice The adapter loops only through an executor built for itself and for the pool's hook.
    function test_loop_refusesAnExecutorBuiltForAnotherAdapterOrHook() public {
        bytes memory refused =
            abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, _poolId(pool), address(hook));
        address otherHook = address(
            new LoopExecutor(
                makeAddr("otherHook"), address(adapter), router, IAllowanceTransfer(permit2), address(flashPool)
            )
        );
        address otherAdapter = address(
            new LoopExecutor(
                address(hook),
                address(new AaveAdapter(address(risk), address(0))),
                router,
                IAllowanceTransfer(permit2),
                address(flashPool)
            )
        );
        address[2] memory foreign = [otherHook, otherAdapter];
        for (uint256 i; i < 2; ++i) {
            vm.mockCall(address(hook), abi.encodeWithSelector(ILoopHook.EXECUTOR.selector), abi.encode(foreign[i]));
            vm.expectRevert(refused);
            _loopAsAlice();
        }
        vm.clearMockedCalls();
        _loopAsAlice();
    }

    /// @notice A position of a hookless pool has no hook to loop through.
    function test_loop_refusesAHooklessMarket() public {
        PoolKey memory hookless = _key(address(token0), address(token1), 500, 10);
        pm.initialize(hookless, TickMath.getSqrtPriceAtTick(0));
        bytes32 id = vault.registerPool(_integrationKey(hookless));
        vault.listMarket(4, id, -887_270, 887_270);
        _setMarket(id, 4, true, IRiskModule.MarketKind.FullRange, -887_270, 887_270);
        _mintV4(address(this), hookless, -887_270, 887_270, 100_000e18);
        bytes32 nft = _pledged(alice, hookless, -887_270, 887_270, INITIAL_LIQUIDITY);
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, id, address(hook)));
        vm.prank(alice);
        adapter.loop(nft, address(hook), 4, debtReserve, _steps(), _limits());
    }

    /// @notice `revokeHook` removes a hook at once and stops every loop through it; it never adds one.
    function test_revokeHook_stopsLoopsAtOnce() public {
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        vault.revokeHook(address(hook));
        vm.expectEmit(true, false, false, true, address(vault));
        emit IUniswapV4Integration.HookApprovalSet(address(hook), false);
        vault.revokeHook(address(hook));
        assertFalse(vault.isApprovedHook(address(hook)));
        vault.revokeHook(address(hook));
        assertFalse(vault.isApprovedHook(address(hook)), "revoking twice leaves it off the list");
        vm.expectRevert(abi.encodeWithSelector(IAaveAdapter.NotApprovedLoopHook.selector, _poolId(pool), address(hook)));
        _loopAsAlice();
    }

    /// @notice An approved hook whose code is gone cannot register a pool.
    function test_registration_rechecksTheHookItself() public {
        address gone = address(uint160(0x9999) << 144 | HOOK_FLAGS);
        vm.etch(gone, address(hook).code);
        vault.setHookApproval(gone, true);
        PoolKey memory key = _key(address(token0), address(token1), 500, 10);
        key.hooks = IHooks(gone);
        pm.initialize(key, TickMath.getSqrtPriceAtTick(0));
        vm.etch(gone, "");
        vm.expectRevert(abi.encodeWithSelector(IUniswapV4Integration.InvalidHook.selector, gone));
        vault.registerHookedPool(_integrationKey(key));
    }

    // ─── Fuzz ───

    /// @notice Any loop either reverts as a whole or leaves the hook holding nothing new, no allowance open, the debt
    /// equal to what was borrowed less what was repaid, and the NFT's liquidity grown by exactly the reported amount.
    /// forge-config: default.fuzz.runs = 48
    function testFuzz_loop_succeedsWholeOrRevertsWhole(
        uint128 borrow,
        uint16 swapBps,
        uint8 stepCount
    ) public {
        borrow = uint128(bound(borrow, 1e18, 700e18));
        swapBps = uint16(bound(swapBps, 0, 10_000));
        stepCount = uint8(bound(stepCount, 1, 3));
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](stepCount);
        for (uint256 i; i < stepCount; ++i) {
            uint128 swapAmount = uint128(uint256(borrow) * swapBps / 10_000);
            steps[i] = swapAmount == 0
                ? ILoopExecutor.Step(borrow, 0, 0, 0, 1, _noLegs())
                : ILoopExecutor.Step(borrow, swapAmount, 1, TickMath.getSqrtPriceAtTick(-6000), 1, _noLegs());
        }
        ILoopExecutor.Limits memory limits =
            ILoopExecutor.Limits(type(uint256).max, 1e18, 1, SafeCast.toUint48(block.timestamp + 60));
        uint128 before = vault.getPosition(position).liquidity;
        vm.prank(alice);
        try adapter.loop(position, address(hook), MARKET, debtReserve, steps, limits) returns (
            ILoopExecutor.Totals memory t
        ) {
            assertEq(vault.getPosition(position).liquidity, before + t.liquidityAdded);
            assertApproxEqAbs(spoke.getUserTotalDebt(debtReserve, account), t.borrowed - t.repaid, 2);
            assertEq(t.borrowed, uint256(borrow) * stepCount);
            _assertHookClean(0, 0);
        } catch {
            assertEq(vault.getPosition(position).liquidity, before);
            assertEq(spoke.getUserTotalDebt(debtReserve, account), 0);
        }
    }

    // ─── Helpers ───

    function _expectLoopRevert(
        ILoopExecutor.Step[] memory steps,
        ILoopExecutor.Limits memory limits,
        bytes memory reason
    ) private {
        vm.expectRevert(reason);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, steps, limits);
    }

    function _expectDeleverageRevert(
        ILoopExecutor.Unwind memory u,
        bytes memory reason
    ) private {
        vm.expectRevert(reason);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, u);
    }

    /// @dev A Custom range market of `[-1200, 1200]` on the main pool, with its own vault token, and Alice's pledged NFT
    /// of 100,000 liquidity on `[lower, upper]`.
    function _customRangeNft(
        int24 lower,
        int24 upper
    ) private returns (bytes32) {
        address token = address(_newVaultToken(CUSTOM_MARKET));
        uint256 reserve = _addCollateral(token);
        vault.listMarket(CUSTOM_MARKET, _poolId(pool), CUSTOM_LOWER, CUSTOM_UPPER);
        _setMarketWith(
            _poolId(pool),
            CUSTOM_MARKET,
            true,
            IRiskModule.MarketKind.CustomRange,
            [CUSTOM_LOWER, CUSTOM_UPPER],
            token,
            reserve
        );
        return _pledged(alice, pool, lower, upper, 100_000e18);
    }

    function _expectStable(
        UniswapV4PoolKey memory key,
        StableFeeConfig memory c,
        bytes memory reason
    ) private {
        vm.expectRevert(reason);
        hook.setStableFeeConfig(key, c);
    }

    function _expectVolatile(
        UniswapV4PoolKey memory key,
        VolatileFeeConfig memory c,
        bytes memory reason
    ) private {
        vm.expectRevert(reason);
        hook.setVolatileFeeConfig(key, c);
    }

    /// @dev The LP fee of the first `Swap` event of the PoolManager since the logs were recorded.
    function _firstSwapFee() internal view returns (uint24 fee) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(pm) && logs[i].topics[0] == SWAP_TOPIC) {
                (,,,,, fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
                return fee;
            }
        }
        revert("no swap");
    }

    /// @dev The LP fee of the last `Swap` event of the PoolManager.
    function _lastSwapFee() internal view returns (uint24 fee) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i = logs.length; i > 0; --i) {
            if (logs[i - 1].emitter == address(pm) && logs[i - 1].topics[0] == SWAP_TOPIC) {
                (,,,,, fee) = abi.decode(logs[i - 1].data, (int128, int128, uint160, uint128, int24, uint24));
                return fee;
            }
        }
        revert("no swap");
    }

    function _assertUntouched(
        uint160 startingPrice
    ) private view {
        assertEq(spoke.getUserTotalDebt(debtReserve, account), 0);
        assertEq(spoke.getUserSuppliedAssets(collateralReserve, account), INITIAL_LIQUIDITY);
        assertEq(vault.getPosition(position).liquidity, INITIAL_LIQUIDITY);
        (uint160 actualPrice,) = _slot0V4(pool);
        assertEq(actualPrice, startingPrice);
    }

    /// @dev The executor holds only what it held before (`held0`, `held1`) and has no allowance open; the hook holds nothing.
    function _assertHookClean(
        uint256 held0,
        uint256 held1
    ) internal view {
        assertEq(token0.balanceOf(address(executor)), held0, "executor token0");
        assertEq(token1.balanceOf(address(executor)), held1, "executor token1");
        assertEq(token0.balanceOf(address(hook)) + token1.balanceOf(address(hook)), 0, "hook holds nothing");
        address[4] memory spenders = [address(adapter), address(vault), permit2, address(flashPool)];
        for (uint256 i; i < spenders.length; ++i) {
            assertEq(token0.allowance(address(executor), spenders[i]), 0, "token0 allowance");
            assertEq(token1.allowance(address(executor), spenders[i]), 0, "token1 allowance");
        }
        (uint160 allowed0,,) = IAllowanceTransfer(permit2).allowance(address(executor), address(token0), router);
        (uint160 allowed1,,) = IAllowanceTransfer(permit2).allowance(address(executor), address(token1), router);
        assertEq(allowed0, 0, "permit2 token0");
        assertEq(allowed1, 0, "permit2 token1");
    }
}

/// @title LoopHookStableIntegrationTest
/// @notice Every LoopHook test with the pool in StablePair mode, and the StablePair rules: the optimal fee at the
/// reference, the block-open price for every swap of a block, nothing for a trade away from the reference outside the
/// optimal range and a decaying fee for a trade toward it.
contract LoopHookStableIntegrationTest is LoopHookIntegrationTest {
    /// @notice At the reference price both directions pay the optimal fee, as Uniswap's library computes it.
    function test_stable_atTheReferenceEverySwapPaysTheOptimalFee() public {
        uint256 expected = StableFeeCalculation.calculateInsideOptimalRangeFee(1 << 96, 7, false, true);
        assertEq(hook.quoteFee(_poolId(pool), true), StableFeeCalculation.toFeeE6(expected));
        assertEq(hook.quoteFee(_poolId(pool), true), 7);
        assertEq(hook.quoteFee(_poolId(pool), false), 7);
        assertEq(_beforeSwapFee(pool, true), 7);
    }

    /// @notice A swap later in a block is priced from the block's opening price, so splitting a trade gains nothing;
    /// the next block prices the moved pool: a trade away from the reference pays nothing, one toward it the decaying
    /// fee, which falls block by block.
    function test_stable_sameBlockSwapsUseTheBlockOpenPriceAndTheFeeDecays() public {
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        assertEq(hook.quoteFee(_poolId(pool), true), 7, "same block: the opening price at the reference");
        assertEq(hook.quoteFee(_poolId(pool), false), 7);
        vm.roll(vm.getBlockNumber() + 1);
        assertEq(hook.quoteFee(_poolId(pool), false), 0, "away from the reference pays nothing");
        uint24 toward = hook.quoteFee(_poolId(pool), true);
        assertGt(toward, 7, "toward the reference pays the decaying fee");
        assertEq(_beforeSwapFee(pool, true), toward);
        uint24 previous = toward;
        for (uint256 i; i < 3; ++i) {
            vm.roll(vm.getBlockNumber() + 1);
            uint24 next = hook.quoteFee(_poolId(pool), true);
            assertLt(next, previous, "decays");
            assertEq(_beforeSwapFee(pool, true), next);
            previous = next;
        }
    }

    /// @notice Outside the optimal range, every swap of a block after the first pays the decaying fee the first one
    /// set, even after the price moves within the block.
    function test_stable_laterSwapsOfABlockReuseItsDecayingFee() public {
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 first = _beforeSwapFee(pool, true);
        assertGt(first, 7);
        assertEq(hook.quoteFee(_poolId(pool), true), first, "same block, same fee");
        v4Actor.swap(pool, false, -int256(uint256(100e18)), MAX_LIMIT);
        assertEq(hook.quoteFee(_poolId(pool), true), first, "a move inside the block changes nothing");
        assertEq(hook.quoteFee(_poolId(pool), false), 0, "away from the reference still pays nothing");
    }

    /// @notice A next block further from the reference keeps the pre-impact price: the fee a swap toward the
    /// reference pays is still what the hook charges, and the decay goes on from it.
    function test_stable_furtherFromTheReferenceAdjustsThePreviousFee() public {
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 before = _beforeSwapFee(pool, true);
        v4Actor.swap(pool, false, -int256(uint256(300e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 further = hook.quoteFee(_poolId(pool), true);
        assertGt(further, 7);
        assertGe(further, before, "further from the reference never pays less toward it");
        assertEq(_beforeSwapFee(pool, true), further);
    }

    /// @notice A next block back toward the reference, still outside the optimal range: the fee is capped at the new
    /// far boundary or keeps decaying from the previous one, and the hook charges what it quotes.
    function test_stable_towardTheReferenceCapsOrKeepsTheFee() public {
        v4Actor.swap(pool, false, -int256(uint256(800e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 before = _beforeSwapFee(pool, true);
        v4Actor.swap(pool, true, -int256(uint256(300e18)), MIN_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 toward = hook.quoteFee(_poolId(pool), true);
        assertLe(toward, before, "closer to the reference pays no more");
        assertEq(_beforeSwapFee(pool, true), toward);

        v4Actor.swap(pool, true, -int256(uint256(1e18)), MIN_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 nudged = hook.quoteFee(_poolId(pool), true);
        assertLe(nudged, toward, "a small step toward the reference keeps decaying");
        assertEq(_beforeSwapFee(pool, true), nudged);
    }

    /// @notice A next block on the other side of the reference starts again from the far boundary: the old side's
    /// trade direction now pays nothing and the other direction pays the decaying fee.
    function test_stable_crossingTheReferenceStartsAgain() public {
        v4Actor.swap(pool, false, -int256(uint256(500e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        assertGt(_beforeSwapFee(pool, true), 7);
        v4Actor.swap(pool, true, -int256(uint256(1500e18)), MIN_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        assertEq(hook.quoteFee(_poolId(pool), true), 0, "now away from the reference");
        uint24 toward = hook.quoteFee(_poolId(pool), false);
        assertGt(toward, 7);
        assertEq(_beforeSwapFee(pool, false), toward);
    }
}

/// @title LoopHookVolatileIntegrationTest
/// @notice Every LoopHook test with the pool in VolatilePair mode, and the VolatilePair rules: half the resting spread
/// per side at rest, the in-block displacement fees and the skew the next block applies.
contract LoopHookVolatileIntegrationTest is LoopHookIntegrationTest {
    function _mode() internal pure override returns (ILoopHook.FeeMode) {
        return ILoopHook.FeeMode.Volatile;
    }

    /// @notice The first swap of a block emits Uniswap's `FeeStateUpdated` with the state it writes.
    function test_volatile_firstSwapOfABlockEmitsFeeStateUpdated() public {
        (uint160 price,) = _slot0V4(pool);
        vm.expectEmit(true, false, false, true, address(hook));
        emit IVolatilePairHook.FeeStateUpdated(
            PoolId.wrap(_poolId(pool)), uint40(vm.getBlockNumber()), price, 400, 400, 0, false
        );
        _beforeSwapFee(pool, false);
        vm.recordLogs();
        _beforeSwapFee(pool, false);
        assertEq(vm.getRecordedLogs().length, 0, "a later swap of the block emits nothing");
    }

    /// @notice At rest each side pays half the resting spread.
    function test_volatile_restsAtHalfTheSpreadPerSide() public {
        assertEq(hook.quoteFee(_poolId(pool), true), 400);
        assertEq(hook.quoteFee(_poolId(pool), false), 400);
        assertEq(_beforeSwapFee(pool, false), 400);
    }

    /// @notice Inside a block, the fee of each direction follows Uniswap's displacement rules from the block's open.
    function test_volatile_inBlockDisplacementFollowsUniswap() public {
        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        (VolatileFeeConfig memory c, VolatileFeeState memory st) = hook.volatileFee(_poolId(pool));
        (uint160 price,) = _slot0V4(pool);
        RelativeMove move = VolatileFeeCalculation.relativeMove(price, st.sqrtPriceTopX96);
        assertTrue(move.increased());
        uint24 continuing = VolatileFeeCalculation.displacementContinuingFee(
            VolatileFeeCalculation.baselineFee(st, c.restingSpreadE6, false), move, c.midFadeRateE6, c.maxMidFadeE6
        );
        uint24 backrun = VolatileFeeCalculation.displacementBackrunFee(
            VolatileFeeCalculation.baselineFee(st, c.restingSpreadE6, true), move, c.backrunCaptureFractionE6
        );
        assertEq(hook.quoteFee(_poolId(pool), false), continuing);
        assertEq(hook.quoteFee(_poolId(pool), true), backrun);
        assertGt(continuing, 400, "the continuation fades up");
    }

    /// @notice The next block's first swap leans the permanent fees by the previous block's move.
    function test_volatile_nextBlockLeansTheSpread() public {
        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        uint24 ask = hook.quoteFee(_poolId(pool), false);
        uint24 bid = hook.quoteFee(_poolId(pool), true);
        assertTrue(ask != bid, "the spread leans");
        assertEq(_beforeSwapFee(pool, false), ask);
        (, VolatileFeeState memory st) = hook.volatileFee(_poolId(pool));
        assertEq(st.blockNumber, vm.getBlockNumber());
    }

    /// @notice A temporary backrun fee lasts across a short gap of blocks only: after more than
    /// `MAX_TEMP_FEE_BLOCK_GAP` blocks without a swap it is dropped.
    function test_volatile_temporaryFeeEndsAfterTheBlockGap() public {
        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + 1);
        _beforeSwapFee(pool, false);
        (, VolatileFeeState memory st) = hook.volatileFee(_poolId(pool));
        assertGt(st.tempFeeE6, 0, "the move left a temporary fee");

        v4Actor.swap(pool, false, -int256(uint256(200e18)), MAX_LIMIT);
        vm.roll(vm.getBlockNumber() + hook.MAX_TEMP_FEE_BLOCK_GAP() + 1);
        _beforeSwapFee(pool, false);
        (, st) = hook.volatileFee(_poolId(pool));
        assertEq(st.tempFeeE6, 0, "dropped after the gap");
        assertEq(st.blockNumber, vm.getBlockNumber());
    }
}
