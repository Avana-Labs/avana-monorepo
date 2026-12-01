// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {PathKey} from "../../dependencies/uniswap-v4-periphery-ea2bf2e/src/libraries/PathKey.sol";
import {UniversalRouterStandIn} from "../../script/deploy/local/UniversalRouterStandIn.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {LoopHookTestBase} from "../utils/LoopHookTestBase.sol";
import {ClTestToken} from "../utils/fixtures/ClPoolFixture.sol";
import {IAccessManaged} from "@openzeppelin/contracts/access/manager/IAccessManaged.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title LoopHookRoutedIntegrationTest
/// @notice Loops whose debt asset is outside the pool (GHO) on the real PoolManager, PositionManager, Permit2 and Aave
/// V4: each step borrows GHO and swaps it into both pool tokens through hookless GHO/token0 and GHO/token1 v4 pools (or
/// through the Loop pool itself), the unwind flash-borrows GHO and swaps both tokens back, and the route rules: two legs,
/// each with its own minimum and Loop-pool price limit, paths ending at the right currency within the hop cap, hops
/// only through hookless or Loop pools, and the governance list of routed debt assets.
abstract contract LoopHookRoutedIntegrationTest is LoopHookTestBase {
    /// @dev A valid price limit, for quotes that must fail on another rule.
    uint160 internal constant UP = 2 << 96;
    ClTestToken internal gho;
    uint256 internal ghoReserve;
    PoolKey internal gho0;
    PoolKey internal gho1;

    function setUp() public override {
        super.setUp();
        gho = new ClTestToken("GHO", 18);
        vm.label(address(gho), "GHO");
        ghoReserve = _configureDebt(gho);
        gho0 = _routePool(token0);
        gho1 = _routePool(token1);
        gho.mint(address(flashPool), 1e24);
        hook.setRoutedDebtAssetApproval(address(gho), true);
    }

    // ─── Loop ───

    /// @notice Two routed steps on one NFT: each borrows GHO, swaps half into token0 and half into token1, adds both;
    /// the event carries the totals, the totals match the chain, the pool tokens the pool did not take go to the wallet,
    /// and balances the executor held before stay where they were.
    function test_routedLoop_borrowsGhoSwapsBothLegsAndTopsUpTheNft() public {
        gho.mint(address(executor), 3e18);
        token0.mint(address(executor), 1e18);
        token1.mint(address(executor), 2e18);
        uint256 alice0 = token0.balanceOf(alice);
        uint256 alice1 = token1.balanceOf(alice);

        uint256 snap = vm.snapshotState();
        ILoopExecutor.Totals memory expected = _routedLoop(_routedSteps());
        vm.revertToState(snap);
        vm.expectEmit(true, true, true, true, address(executor));
        emit ILoopExecutor.LoopExecuted(alice, position, MARKET, ghoReserve, expected);
        ILoopExecutor.Totals memory t = _routedLoop(_routedSteps());

        ILPVault.Position memory updated = vault.getPosition(position);
        assertEq(t.borrowed, 2000e18, "borrowed");
        assertEq(t.routedIn[0], 1000e18, "GHO into token0");
        assertEq(t.routedIn[1], 1000e18, "GHO into token1");
        assertGe(t.routedOut[0], 990e18, "token0 out");
        assertGe(t.routedOut[1], 990e18, "token1 out");
        assertEq(t.swappedIn + t.swappedOut + t.refundedOther + t.repaid + t.refundedDebt, 0, "no single-pool fields");
        assertEq(updated.liquidity, INITIAL_LIQUIDITY + t.liquidityAdded, "liquidity");
        assertGe(t.liquidityAdded, 940e18, "liquidity added");
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), address(vault));
        assertEq(spoke.getUserTotalDebt(ghoReserve, account), t.finalDebt, "final debt");
        assertApproxEqAbs(t.finalDebt, 2000e18, 2, "all the GHO borrowed is debt");
        assertEq(t.healthFactor, spoke.getUserAccountData(account).healthFactor, "health factor");
        assertEq(token0.balanceOf(alice) - alice0, t.routedRefunded[0], "token0 refund");
        assertEq(token1.balanceOf(alice) - alice1, t.routedRefunded[1], "token1 refund");
        _assertRoutedClean(3e18, 1e18, 2e18);
    }

    /// @notice A leg may run through the Loop pool itself (GHO to token1, then token1 to token0 in the Loop pool, paying
    /// LoopHook's fee there): the Loop pool's price moves up and stays within the leg's limit; a limit at the starting
    /// price refuses the same leg.
    function test_routedLoop_legThroughTheLoopPoolHoldsItsPriceLimit() public {
        (uint160 start,) = _slot0V4(pool);
        ILoopExecutor.Step[] memory steps = _oneRoutedStep(400e18, 400e18);
        PathKey[] memory viaLoop = new PathKey[](2);
        viaLoop[0] = _hop(address(token1), gho1);
        viaLoop[1] = _hop(address(token0), pool);
        steps[0].legs[0].path = viaLoop;
        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        ILoopExecutor.Totals memory t = adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _wideLimits());
        (uint160 moved,) = _slot0V4(pool);
        assertGt(moved, start, "buying token0 in the Loop pool lifts its price");
        assertLe(moved, steps[0].legs[0].sqrtPriceLimitX96);
        assertGt(t.routedOut[0], 0);
        vm.revertToState(snap);

        steps[0].legs[0].sqrtPriceLimitX96 = start;
        _expectRoutedRevert(steps, abi.encodeWithSelector(ILoopExecutor.SwapOutsideLimits.selector));
    }

    /// @notice A three-hop leg (the cap) runs; a fourth hop is refused.
    function test_routedLoop_enforcesTheHopCap() public {
        ILoopExecutor.Step[] memory steps = _oneRoutedStep(400e18, 400e18);
        PathKey[] memory three = new PathKey[](3);
        three[0] = _hop(address(token0), gho0);
        three[1] = _hop(address(token1), pool);
        three[2] = _hop(address(token0), pool);
        steps[0].legs[0].path = three;
        uint256 snap = vm.snapshotState();
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _wideLimits());
        vm.revertToState(snap);

        PathKey[] memory four = new PathKey[](4);
        four[0] = _hop(address(token1), gho1);
        four[1] = _hop(address(token0), pool);
        four[2] = _hop(address(token1), pool);
        four[3] = _hop(address(token0), pool);
        steps[0].legs[0].path = four;
        assertEq(executor.MAX_HOPS(), 3);
        _expectRoutedRevert(steps, abi.encodeWithSelector(ILoopExecutor.InvalidRoute.selector));
    }

    /// @notice Each leg's minimum is its own: either leg short of its minimum reverts the loop, and nothing changes.
    function test_routedLoop_enforcesEachLegMinimum() public {
        (uint160 start,) = _slot0V4(pool);
        for (uint256 i; i < 2; ++i) {
            ILoopExecutor.Step[] memory steps = _oneRoutedStep(400e18, 400e18);
            steps[0].legs[i].minOut = 400e18;
            vm.expectPartialRevert(UniversalRouterStandIn.V4TooLittleReceived.selector);
            vm.prank(alice);
            adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _wideLimits());
        }
        assertEq(spoke.getUserTotalDebt(ghoReserve, account), 0);
        assertEq(vault.getPosition(position).liquidity, INITIAL_LIQUIDITY);
        (uint160 price,) = _slot0V4(pool);
        assertEq(price, start);
    }

    /// @notice A path must end at its leg's token, hop only through hookless or Loop pools with no hook data, and a
    /// routed step carries exactly two legs that spend its loan and no single-pool swap; a pool-token reserve carries no
    /// legs.
    function test_routedLoop_refusesMalformedRoutes() public {
        bytes memory route = abi.encodeWithSelector(ILoopExecutor.InvalidRoute.selector);
        ILoopExecutor.Step[] memory steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[0].path[0] = _hop(address(token1), gho1);
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[1].path[0].hooks = IHooks(makeAddr("foreignHook"));
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[1].path[0].hookData = hex"01";
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[0].path = new PathKey[](0);
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[0].amountIn = 300e18;
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        steps[0].legs[0].sqrtPriceLimitX96 = 0;
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(800e18, 0);
        steps[0].legs[1].minOut = 1;
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        ILoopExecutor.Leg[] memory one = new ILoopExecutor.Leg[](1);
        one[0] = steps[0].legs[0];
        steps[0].legs = one;
        _expectRoutedRevert(steps, route);

        steps = _oneRoutedStep(400e18, 400e18);
        (steps[0].swapAmount, steps[0].minSwapOut, steps[0].sqrtPriceLimitX96) = (1, 1, UP);
        _expectRoutedRevert(steps, abi.encodeWithSelector(ILoopExecutor.InvalidStep.selector));

        ILoopExecutor.Step[] memory poolSteps = _steps();
        poolSteps[0].legs = _oneRoutedStep(400e18, 400e18)[0].legs;
        vm.expectRevert(route);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, debtReserve, poolSteps, _limits());
    }

    /// @notice A step may swap its whole loan into one token (an NFT the other leg cannot top up).
    function test_routedLoop_oneLegCarriesTheWholeLoan() public {
        bytes32 below = _token0OnlyNft();
        ILoopExecutor.Step[] memory steps = _oneRoutedStep(100e18, 0);
        vm.prank(alice);
        ILoopExecutor.Totals memory t =
            adapter.loop(below, address(hook), CUSTOM_MARKET, ghoReserve, steps, _wideLimits());
        assertEq(t.routedIn[0], 100e18);
        assertEq(t.routedIn[1], 0);
        assertGt(t.liquidityAdded, 0);
    }

    /// @notice A loop borrows only an approved routed asset: a revoked or never-approved asset is refused, while the
    /// unwind of a revoked asset's debt still runs, since it only lowers risk.
    function test_routedLoop_refusesAnUnapprovedRoutedAsset() public {
        _routedLoop(_routedSteps());
        vm.expectEmit(true, false, false, true, address(hook));
        emit ILoopHook.RoutedDebtAssetApproval(address(gho), false);
        hook.revokeRoutedDebtAsset(address(gho));
        assertFalse(hook.isRoutedDebtAsset(address(gho)));
        _expectRoutedRevert(
            _routedSteps(),
            abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, ghoReserve, address(gho))
        );
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory u =
            adapter.deleverage(position, address(hook), MARKET, ghoReserve, _routedUnwind(500e18, 300e18));
        assertEq(u.flashed, 500e18);

        ClTestToken dai = new ClTestToken("DAI", 18);
        uint256 daiReserve = _configureDebt(dai);
        vm.expectRevert(abi.encodeWithSelector(ILoopExecutor.UnsupportedDebtAsset.selector, daiReserve, address(dai)));
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, daiReserve, _routedSteps(), _limits());
    }

    /// @notice Approval is restricted and refuses native ETH; it emits its event.
    function test_routedAssetApproval_isRestrictedAndRefusesTheZeroAddress() public {
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        hook.setRoutedDebtAssetApproval(address(token0), true);
        vm.expectRevert(abi.encodeWithSelector(IAccessManaged.AccessManagedUnauthorized.selector, bob));
        vm.prank(bob);
        hook.revokeRoutedDebtAsset(address(gho));
        vm.expectRevert(abi.encodeWithSelector(ILoopHook.InvalidRoutedDebtAsset.selector, address(0)));
        hook.setRoutedDebtAssetApproval(address(0), true);
        vm.expectEmit(true, false, false, true, address(hook));
        emit ILoopHook.RoutedDebtAssetApproval(address(token0), true);
        hook.setRoutedDebtAssetApproval(address(token0), true);
        assertTrue(hook.isRoutedDebtAsset(address(token0)));
        hook.setRoutedDebtAssetApproval(address(token0), false);
        assertFalse(hook.isRoutedDebtAsset(address(token0)));
    }

    /// @notice The routed path keeps the adapter-only entry and the per-kind authorization: the executor refuses any
    /// caller but the adapter, and the adapter refuses every executor call outside the wallet's open call.
    function test_routedLoop_keepsTheAuthorization() public {
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.loop(alice, position, MARKET, ghoReserve, _routedSteps(), _limits());
        vm.expectRevert(ILoopExecutor.OnlyAdapter.selector);
        executor.unwind(alice, position, MARKET, ghoReserve, _routedUnwind(1, 1), false);
        bytes memory refused = abi.encodeWithSelector(IAaveAdapter.NoLoopAuthorization.selector, address(executor));
        vm.startPrank(address(executor));
        vm.expectRevert(refused);
        adapter.borrowForLoop(alice, position, ghoReserve, 1);
        vm.expectRevert(refused);
        adapter.repayForLoop(alice, position, ghoReserve, 1);
        vm.expectRevert(refused);
        adapter.withdrawForLoop(alice, position, ghoReserve, 1, 0, 0);
        vm.stopPrank();
    }

    // ─── Deleverage and close ───

    /// @notice A routed deleverage flash-borrows GHO, repays it first, removes liquidity, swaps both tokens back to GHO
    /// by their legs, pays the loan and repays more with what is left; the totals match the chain.
    function test_routedDeleverage_swapsBothTokensBackToGho() public {
        _routedLoop(_routedSteps());
        gho.mint(address(executor), 5e18);
        uint256 debtBefore = spoke.getUserTotalDebt(ghoReserve, account);
        uint128 liquidityBefore = vault.getPosition(position).liquidity;
        uint256 aliceGho = gho.balanceOf(alice);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t =
            adapter.deleverage(position, address(hook), MARKET, ghoReserve, _routedUnwind(500e18, 300e18));
        assertEq(t.flashed, 500e18);
        assertEq(t.premium, 0.25e18, "0.05% premium");
        assertGt(t.routedIn[0], 290e18, "token0 removed and swapped");
        assertGt(t.routedIn[1], 290e18, "token1 removed and swapped");
        assertGe(t.routedOut[0] + t.routedOut[1], 580e18, "GHO back");
        assertEq(t.routedRefunded[0] + t.routedRefunded[1], 0, "both tokens swapped");
        assertApproxEqAbs(t.repaid, t.routedOut[0] + t.routedOut[1] - t.premium, 1, "proceeds repay the debt");
        assertEq(t.finalDebt, spoke.getUserTotalDebt(ghoReserve, account));
        assertApproxEqAbs(t.finalDebt, debtBefore - t.repaid, 2);
        assertEq(vault.getPosition(position).liquidity, liquidityBefore - 300e18);
        assertEq(gho.balanceOf(alice) - aliceGho, t.refundedDebt);
        _assertRoutedClean(5e18, 0, 0);
    }

    /// @notice A routed close repays all the GHO debt and returns the NFT with its remaining liquidity.
    function test_routedClose_repaysAllAndReturnsTheNft() public {
        _routedLoop(_routedSteps());
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t =
            adapter.close(position, address(hook), MARKET, ghoReserve, _routedUnwind(type(uint256).max, 1100e18));
        assertTrue(t.closed);
        assertEq(t.finalDebt, 0);
        assertEq(spoke.getUserTotalDebt(ghoReserve, account), 0);
        assertEq(IERC721(address(posm)).ownerOf(uint256(position)), alice);
        assertGt(t.refundedDebt, 0, "proceeds beyond the loan go to the wallet");
        _assertRoutedClean(0, 0, 0);
    }

    /// @notice A leg without a minimum keeps its token unswapped and sends it to the wallet.
    function test_routedUnwind_legWithoutSwapRefundsItsToken() public {
        _routedLoop(_routedSteps());
        ILoopExecutor.Unwind memory u = _routedUnwind(300e18, 400e18);
        u.legs[1] = _noSwap();
        uint256 alice1 = token1.balanceOf(alice);
        vm.prank(alice);
        ILoopExecutor.UnwindTotals memory t = adapter.deleverage(position, address(hook), MARKET, ghoReserve, u);
        assertEq(t.routedIn[1], 0);
        assertGt(t.routedRefunded[1], 390e18);
        assertEq(token1.balanceOf(alice) - alice1, t.routedRefunded[1]);
        _assertRoutedClean(0, 0, 0);
    }

    /// @notice Each unwind leg's minimum is its own, and its Loop-pool price limit holds.
    function test_routedUnwind_enforcesEachLegMinimumAndLimit() public {
        _routedLoop(_routedSteps());
        for (uint256 i; i < 2; ++i) {
            ILoopExecutor.Unwind memory u = _routedUnwind(500e18, 300e18);
            u.legs[i].minOut = 400e18;
            vm.expectPartialRevert(UniversalRouterStandIn.V4TooLittleReceived.selector);
            vm.prank(alice);
            adapter.deleverage(position, address(hook), MARKET, ghoReserve, u);
        }
        (uint160 start,) = _slot0V4(pool);
        ILoopExecutor.Unwind memory limited = _routedUnwind(500e18, 300e18);
        limited.legs[0].sqrtPriceLimitX96 = start + 1;
        vm.expectRevert(ILoopExecutor.SwapOutsideLimits.selector);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, ghoReserve, limited);
    }

    /// @notice A routed unwind carries two legs that swap only what was removed, end at the debt asset and carry no
    /// single-pool swap.
    function test_routedUnwind_refusesMalformedRoutes() public {
        _routedLoop(_routedSteps());
        bytes memory route = abi.encodeWithSelector(ILoopExecutor.InvalidRoute.selector);
        ILoopExecutor.Unwind memory u = _routedUnwind(500e18, 300e18);
        u.legs = new ILoopExecutor.Leg[](0);
        _expectRoutedUnwindRevert(u, route);

        u = _routedUnwind(500e18, 300e18);
        u.legs[0].amountIn = 1;
        _expectRoutedUnwindRevert(u, route);

        u = _routedUnwind(500e18, 300e18);
        u.legs[0].path[0] = _hop(address(token1), pool);
        _expectRoutedUnwindRevert(u, route);

        u = _routedUnwind(500e18, 300e18);
        (u.minSwapOut, u.sqrtPriceLimitX96) = (1, UP);
        _expectRoutedUnwindRevert(u, abi.encodeWithSelector(ILoopExecutor.InvalidUnwind.selector));

        ILoopExecutor.Unwind memory poolUnwind = _unwindQuote(1, 1);
        poolUnwind.legs = _routedUnwind(1, 1).legs;
        vm.expectRevert(route);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, debtReserve, poolUnwind);
    }

    // ─── Fuzz ───

    /// @notice Any routed loop either reverts as a whole or grows the NFT by exactly the reported liquidity, owes all the
    /// GHO it borrowed, and leaves the executor holding nothing new with no allowance open.
    /// forge-config: default.fuzz.runs = 48
    function testFuzz_routedLoop_succeedsWholeOrRevertsWhole(
        uint128 borrow,
        uint16 splitBps,
        uint8 stepCount
    ) public {
        borrow = uint128(bound(borrow, 1e18, 700e18));
        splitBps = uint16(bound(splitBps, 0, 10_000));
        stepCount = uint8(bound(stepCount, 1, 3));
        uint128 in0 = uint128(uint256(borrow) * splitBps / 10_000);
        ILoopExecutor.Step[] memory steps = new ILoopExecutor.Step[](stepCount);
        for (uint256 i; i < stepCount; ++i) {
            steps[i] = _oneRoutedStep(in0, borrow - in0)[0];
        }
        uint128 before = vault.getPosition(position).liquidity;
        vm.prank(alice);
        try adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _wideLimits()) returns (
            ILoopExecutor.Totals memory t
        ) {
            assertEq(vault.getPosition(position).liquidity, before + t.liquidityAdded);
            assertApproxEqAbs(spoke.getUserTotalDebt(ghoReserve, account), t.borrowed, 2);
            assertEq(t.borrowed, uint256(borrow) * stepCount);
            assertEq(t.routedIn[0] + t.routedIn[1], t.borrowed);
            _assertRoutedClean(0, 0, 0);
        } catch {
            assertEq(vault.getPosition(position).liquidity, before);
            assertEq(spoke.getUserTotalDebt(ghoReserve, account), 0);
        }
    }

    // ─── Helpers ───

    /// @dev A hookless 1:1 GHO/`token` pool at a 0.05% fee with 1,000,000 liquidity on the full range.
    function _routePool(
        ClTestToken token
    ) internal returns (PoolKey memory key) {
        (address a, address b) =
            address(gho) < address(token) ? (address(gho), address(token)) : (address(token), address(gho));
        key = _key(a, b, 500, 60);
        _initPool(key, 1e8, 1e8, 18, 18);
        _mintV4(address(this), key, LOWER, UPPER, 1_000_000e18);
    }

    /// @dev The hop into `out` through `via`.
    function _hop(
        address out,
        PoolKey memory via
    ) internal pure returns (PathKey memory) {
        return PathKey(Currency.wrap(out), via.fee, via.tickSpacing, via.hooks, "");
    }

    function _path(
        address out,
        PoolKey memory via
    ) internal pure returns (PathKey[] memory path) {
        path = new PathKey[](1);
        path[0] = _hop(out, via);
    }

    function _noSwap() internal pure returns (ILoopExecutor.Leg memory leg) {}

    /// @dev One routed step swapping `in0` GHO into token0 and `in1` into token1 through the GHO pools, each leg with a
    /// minimum of one and a Loop-pool limit 6,000 ticks out (up for token0, down for token1).
    function _oneRoutedStep(
        uint128 in0,
        uint128 in1
    ) internal view returns (ILoopExecutor.Step[] memory steps) {
        steps = new ILoopExecutor.Step[](1);
        ILoopExecutor.Leg[] memory legs = new ILoopExecutor.Leg[](2);
        legs[0] = in0 == 0
            ? _noSwap()
            : ILoopExecutor.Leg(in0, 1, TickMath.getSqrtPriceAtTick(6000), _path(address(token0), gho0));
        legs[1] = in1 == 0
            ? _noSwap()
            : ILoopExecutor.Leg(in1, 1, TickMath.getSqrtPriceAtTick(-6000), _path(address(token1), gho1));
        steps[0] = ILoopExecutor.Step(in0 + in1, 0, 0, 0, 1, legs);
    }

    /// @dev Two routed steps whose draws together exceed the first borrowing power ($1,600): 1,400 GHO then 600 GHO,
    /// each split evenly, with quoted minimums.
    function _routedSteps() internal view returns (ILoopExecutor.Step[] memory steps) {
        steps = new ILoopExecutor.Step[](2);
        steps[0] = _oneRoutedStep(700e18, 700e18)[0];
        steps[1] = _oneRoutedStep(300e18, 300e18)[0];
        (steps[0].legs[0].minOut, steps[0].legs[1].minOut, steps[0].minLiquidityAdded) = (690e18, 690e18, 660e18);
        (steps[1].legs[0].minOut, steps[1].legs[1].minOut, steps[1].minLiquidityAdded) = (295e18, 295e18, 270e18);
    }

    /// @dev A routed deleverage of `repay` funded by removing `liquidity` and swapping both tokens back to GHO.
    function _routedUnwind(
        uint256 repay,
        uint128 liquidity
    ) internal view returns (ILoopExecutor.Unwind memory u) {
        u = _unwindQuote(repay, liquidity);
        (u.minSwapOut, u.sqrtPriceLimitX96) = (0, 0);
        u.legs = new ILoopExecutor.Leg[](2);
        u.legs[0] = ILoopExecutor.Leg(0, 1, TickMath.getSqrtPriceAtTick(-6000), _path(address(gho), gho0));
        u.legs[1] = ILoopExecutor.Leg(0, 1, TickMath.getSqrtPriceAtTick(6000), _path(address(gho), gho1));
    }

    function _wideLimits() internal view returns (ILoopExecutor.Limits memory) {
        return ILoopExecutor.Limits(type(uint256).max, 1e18, 1, SafeCast.toUint48(block.timestamp + 60));
    }

    function _routedLoop(
        ILoopExecutor.Step[] memory steps
    ) internal returns (ILoopExecutor.Totals memory) {
        vm.prank(alice);
        return adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _limits());
    }

    function _expectRoutedRevert(
        ILoopExecutor.Step[] memory steps,
        bytes memory reason
    ) internal {
        vm.expectRevert(reason);
        vm.prank(alice);
        adapter.loop(position, address(hook), MARKET, ghoReserve, steps, _wideLimits());
    }

    function _expectRoutedUnwindRevert(
        ILoopExecutor.Unwind memory u,
        bytes memory reason
    ) internal {
        vm.expectRevert(reason);
        vm.prank(alice);
        adapter.deleverage(position, address(hook), MARKET, ghoReserve, u);
    }

    /// @dev A Custom range market of `[-1200, 1200]` on the main pool and Alice's pledged NFT on `[600, 1200]`, above
    /// the price, which takes token0 alone.
    function _token0OnlyNft() internal returns (bytes32) {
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
        return _pledged(alice, pool, 600, 1200, 100_000e18);
    }

    /// @dev The executor holds only what it held before (`heldGho`, `held0`, `held1`) and has no allowance open.
    function _assertRoutedClean(
        uint256 heldGho,
        uint256 held0,
        uint256 held1
    ) internal view {
        assertEq(gho.balanceOf(address(executor)), heldGho, "executor GHO");
        assertEq(token0.balanceOf(address(executor)), held0, "executor token0");
        assertEq(token1.balanceOf(address(executor)), held1, "executor token1");
        address[4] memory spenders = [address(adapter), address(vault), permit2, address(flashPool)];
        ClTestToken[3] memory tokens = [gho, token0, token1];
        for (uint256 i; i < tokens.length; ++i) {
            for (uint256 j; j < spenders.length; ++j) {
                assertEq(tokens[i].allowance(address(executor), spenders[j]), 0, "allowance");
            }
            (uint160 allowed,,) = IAllowanceTransfer(permit2).allowance(address(executor), address(tokens[i]), router);
            assertEq(allowed, 0, "permit2 allowance");
        }
    }
}

/// @title LoopHookRoutedStableIntegrationTest
/// @notice Every routed test on a StablePair Loop pool (a Stable Loop: USDC/USDT collateral, GHO debt).
contract LoopHookRoutedStableIntegrationTest is LoopHookRoutedIntegrationTest {}

/// @title LoopHookRoutedVolatileIntegrationTest
/// @notice Every routed test on a VolatilePair Loop pool (a Blue-chip Loop: GHO debt routed into both tokens).
contract LoopHookRoutedVolatileIntegrationTest is LoopHookRoutedIntegrationTest {
    function _mode() internal pure override returns (ILoopHook.FeeMode) {
        return ILoopHook.FeeMode.Volatile;
    }
}
