// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {LiquidationModule} from "../../src/LiquidationModule.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {LPVaultTestToken} from "../utils/mocks/LPVaultMocks.sol";
import {DeficitTestHub, DeficitTestSettler} from "../utils/mocks/LiquidationTestMocks.sol";

/// @dev Exposes the module's internal steps: the deficit valuation, the cover's split over the borrowed reserves, the
/// settlement call, the re-mint entitlement bookkeeping and the non-reverting transfer.
contract LiquidationModuleHarness is LiquidationModule {
    constructor(
        address riskModule
    ) LiquidationModule(riskModule) {}

    function deficitUnits(
        IRiskModule.Market memory m,
        uint256 debtReserveId,
        uint256[] memory borrowed,
        uint256[] memory debts,
        uint256 repaid
    ) external view returns (uint256) {
        return _deficitUnits(m, debtReserveId, borrowed, debts, repaid);
    }

    function coverShares(
        uint256[] memory borrowed,
        uint256[] memory debts,
        uint256 debtReserveId,
        uint256 repaid,
        uint256 paid,
        uint256 units
    ) external pure returns (uint256[] memory) {
        return _coverShares(borrowed, debts, debtReserveId, repaid, paid, units);
    }

    function settleDeficit(
        address spoke,
        uint256 debtReserveId,
        uint256 reserve
    ) external {
        _settleDeficit(spoke, debtReserveId, reserve);
    }

    function settleRemint(
        address account,
        uint256 marketId,
        address vaultToken,
        uint256 removed,
        uint256 burned,
        bool liquidation
    ) external {
        _settleRemintEntitlement(account, marketId, vaultToken, removed, burned, liquidation);
    }

    function trySend(
        address token,
        address to,
        uint256 amount
    ) external returns (bool) {
        return _trySend(token, to, amount);
    }
}

/// @notice The LiquidationModule's internal steps, each at the edge a full liquidation rarely reaches. Token0 is priced
/// at $3 so the deficit's rounding margin, `value(1, 1) + 2`, is not the same as forms that agree when
/// `value(1, 1) == 2`.
contract LiquidationModuleInternalsTest is LiquidationModuleTestBase {
    LiquidationModuleHarness internal harness;

    function setUp() public override {
        super.setUp();
        feed0.set(3e8);
        harness = LiquidationModuleHarness(makeAddr("liquidationModuleHarness"));
        // The harness answers the RiskModule's own-deployment check; the real module keeps its role in every other test.
        rm.setLiquidationModule(address(harness));
        deployCodeTo(
            "LiquidationModule.Internals.unit.t.sol:LiquidationModuleHarness", abi.encode(address(rm)), address(harness)
        );
    }

    function _one(
        uint256 value
    ) internal pure returns (uint256[] memory a) {
        a = new uint256[](1);
        a[0] = value;
    }

    function _two(
        uint256 a0,
        uint256 a1
    ) internal pure returns (uint256[] memory a) {
        a = new uint256[](2);
        (a[0], a[1]) = (a0, a1);
    }

    // ─── _deficitUnits ───

    /// @dev The units for `usdOwed` of debt, from the market's oracle as `_pricing` reads it.
    function _expected(
        uint256 usdOwed
    ) internal view returns (uint256) {
        ILPOracle oracle = ILPOracle(rm.getMarket(FULL).lpOracle);
        (uint256 p0, uint256 p1,) = oracle.getPrices();
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        uint256 margin = LiquidationMath.value(1, 1, p0, p1, 18, 18) + 2;
        return LiquidationMath.unitsFor(usdOwed + margin, LiquidationMath.value(u0, u1, p0, p1, 18, 18), 1e18);
    }

    function test_fixtureMarginIsNotTwo() public view {
        (uint256 p0, uint256 p1,) = ILPOracle(rm.getMarket(FULL).lpOracle).getPrices();
        assertEq(LiquidationMath.value(1, 1, p0, p1, 18, 18), 4, "one raw unit of each token is worth 3 + 1");
    }

    function test_deficitUnits_fullyRepaidDebtIsTheMarginAlone() public view {
        uint256 units = harness.deficitUnits(rm.getMarket(FULL), DEBT_RESERVE, _one(DEBT_RESERVE), _one(500e18), 500e18);
        assertEq(units, _expected(0));
        assertEq(units, 2, "ceil(6 * 1e18 / unitValue)");
    }

    function test_deficitUnits_repaidAboveTheDebtCountsNothing() public view {
        uint256 units = harness.deficitUnits(rm.getMarket(FULL), DEBT_RESERVE, _one(DEBT_RESERVE), _one(500e18), 900e18);
        assertEq(units, _expected(0));
    }

    function test_deficitUnits_valuesTheUnrepaidDebtPlusTheMargin() public view {
        uint256 units = harness.deficitUnits(rm.getMarket(FULL), DEBT_RESERVE, _one(DEBT_RESERVE), _one(500e18), 200e18);
        assertEq(units, _expected(LiquidationMath.debtValue(300e18, 1e8, 18, 8)));
    }

    function test_deficitUnits_countsTheWholeDebtOfAnotherReserve() public {
        uint256 other = DEBT_RESERVE + 1;
        spoke.setReserve(other, address(new LPVaultTestToken("USDT")), 0, 0);
        debtOracle.setPrice(other, 2e8);

        uint256 units = harness.deficitUnits(
            rm.getMarket(FULL), DEBT_RESERVE, _two(DEBT_RESERVE, other), _two(300e18, 50e18), 400e18
        );

        assertEq(units, _expected(LiquidationMath.debtValue(50e18, 2e8, 18, 8)), "only the other reserve's debt");
    }

    // ─── _coverShares ───

    function test_coverShares_nothingPaidCoversNothing() public view {
        uint256[] memory s =
            harness.coverShares(_two(DEBT_RESERVE, DEBT_RESERVE + 1), _two(500e18, 50e18), DEBT_RESERVE, 200e18, 0, 4);
        assertEq(s.length, 2);
        assertEq(s[0], 0);
        assertEq(s[1], 0);
    }

    function test_coverShares_aFullCoverCoversEachUnrepaidDebt() public view {
        uint256[] memory s =
            harness.coverShares(_two(DEBT_RESERVE, DEBT_RESERVE + 1), _two(500e18, 50e18), DEBT_RESERVE, 200e18, 4, 4);
        assertEq(s[0], 300e18, "the debt reserve's debt less the repayment");
        assertEq(s[1], 50e18, "the other reserve's whole debt");
    }

    function test_coverShares_aPartialCoverCoversItsShare() public view {
        uint256[] memory s =
            harness.coverShares(_two(DEBT_RESERVE, DEBT_RESERVE + 1), _two(500e18, 50e18), DEBT_RESERVE, 200e18, 1, 4);
        assertEq(s[0], 75e18);
        assertEq(s[1], 12.5e18);
    }

    function test_coverShares_repaidAboveTheDebtLeavesNoShare() public view {
        uint256[] memory s =
            harness.coverShares(_two(DEBT_RESERVE, DEBT_RESERVE + 1), _two(100e18, 50e18), DEBT_RESERVE, 200e18, 4, 4);
        assertEq(s[0], 0);
        assertEq(s[1], 50e18);
    }

    // ─── _settleDeficit ───

    function test_settleDeficit_noRecordedDeficitCallsNoSettler() public {
        DeficitTestSettler settler = new DeficitTestSettler();
        DeficitTestHub hub_ = new DeficitTestHub();
        rm.setDeficitSettler(address(spoke), DEBT_RESERVE, address(settler), address(hub_), DEBT_RESERVE);
        assertEq(spoke.deficit(DEBT_RESERVE), 0);
        harness.settleDeficit(address(spoke), DEBT_RESERVE, 1);
        assertEq(settler.calls(), 0, "no settlement");
        assertEq(settler.reserveCalls(), 0, "no reservation");
    }

    // ─── _settleRemintEntitlement ───

    function test_settleRemint_entitlementCappedAtTheAccountsCredit() public {
        (uint256 marketId, uint128 credit) = _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18));
        address account = _account(alice, marketId);
        harness.settleRemint(account, marketId, address(vtFull), 0, uint256(credit) * 2, true);
        assertEq(harness.remintEntitlement(account, marketId), credit);
    }

    function test_settleRemint_refusesEntitlementsAboveTheBackingHeadroom() public {
        (uint256 marketId, uint128 credit) = _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18));
        address account = _account(alice, marketId);
        harness.settleRemint(account, marketId, address(vtFull), 0, credit, true);
        // Every credit unit still backs a token, so a withdrawal that removes credit without a burn has no headroom
        // left for the entitlement that remains.
        vm.expectRevert(
            abi.encodeWithSelector(
                ILiquidationModule.UnbackedRemintEntitlements.selector, marketId, uint256(credit) - 1, 0
            )
        );
        harness.settleRemint(account, marketId, address(vtFull), 1, 0, false);
    }

    // ─── _checkAccountAdapter ───

    function test_consumeRemintEntitlement_onlyTheAccountsAdapterForItsMarket() public {
        (uint256 marketId,) = _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18));
        address account = _account(alice, marketId);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, marketId, bob));
        harness.consumeRemintEntitlement(account, marketId, 0);

        vm.prank(address(adapter));
        vm.expectRevert(
            abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, CUSTOM, address(adapter))
        );
        harness.consumeRemintEntitlement(account, CUSTOM, 0);
    }

    // ─── _trySend ───

    function test_trySend_nothingToSendSucceeds() public {
        assertTrue(harness.trySend(address(token0), address(0), 0));
    }

    function test_trySend_noRecipientFails() public {
        token0.mint(address(harness), 1);
        assertFalse(harness.trySend(address(token0), address(0), 1));
        assertEq(token0.balanceOf(address(harness)), 1);
    }

    function test_trySend_aTokenWithNoCodeFails() public {
        assertFalse(harness.trySend(makeAddr("noCode"), bob, 1));
    }

    function test_trySend_sends() public {
        token0.mint(address(harness), 1);
        assertTrue(harness.trySend(address(token0), bob, 1));
        assertEq(token0.balanceOf(bob), 1);
    }
}
