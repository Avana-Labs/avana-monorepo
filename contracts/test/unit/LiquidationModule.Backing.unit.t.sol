// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {Vm} from "forge-std/Vm.sol";

/// @notice Regressions of the 2 Dec security review. S-01: a partial liquidation of a position worth no more than its
/// credit (a Custom range position with the price beyond its band) must not remove more credit than it seizes, or the
/// market's supply outgrows its credit and later entitlement settlements revert. S-02: a deficit's remainder must
/// never reach the liquidator, which the Umbrella would otherwise pay a second time for the same deficit.
contract LiquidationModuleBackingTest is LiquidationModuleTestBase {
    /// @dev The debt priced at this fraction of what the test Spoke counts it at: a small deficit.
    uint256 internal constant SMALL_DEFICIT = 20;
    /// @dev token0 at $0.80 against $1 for token1: about tick -2,231, below the Custom band's lower edge (-1,000).
    int256 internal constant BELOW_BAND = 0.8e8;
    /// @dev A repayment of 1e6 wei: its seizure is far below the 1e-17 gap between the position's worth and its
    /// credit, so the plan asks the seizure's units as credit and LPVault rounding adds a few units on top.
    uint256 internal constant DUST_REPAYMENT = 1_000_003;

    // ─── S-01 ───

    /// @dev Zero slack (supply equals credit after the pledge): the seizure removes no more credit than it burns, so
    /// the market stays backed and the liquidation goes through.
    function test_partialLiquidation_outOfBandNarrowPosition_zeroSlack_staysBacked() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 7000);
        feed0.set(BELOW_BAND);
        uint256 credit = vault.getPosition(key).credit;
        // The oracle values it at the band's edge, where the floor credit is set: worth its credit, plus rounding.
        assertApproxEqRel(_cap(account), credit, 1e3, "beyond the band the position is worth its credit");
        assertEq(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "no slack");

        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, DUST_REPAYMENT);

        assertGt(spoke.supplied(account, CUSTOM), 0, "a partial liquidation");
        assertLe(r.creditUnwound, r.seized, "no more credit removed than units seized");
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "backed");
    }

    /// @dev Some slack (another account's remint entitlement): the seizure must not eat into the slack, or the
    /// entitlement holder's partial withdrawal and a later deficit liquidation revert UnbackedRemintEntitlements.
    function test_partialLiquidation_outOfBand_keepsEntitlementsWithdrawable() public {
        address carol = makeAddr("carol");
        vm.prank(carol);
        pm.setApprovalForAll(address(vault), true);
        bytes32 aliceKey = _mint(alice, -100, 100, 1000e18);
        bytes32 bobKey = _mint(bob, -100, 100, 1000e18);
        bytes32 carolKey = _mint(carol, -100, 100, 1000e18);
        _pledgeAndBorrow(alice, aliceKey);
        _pledgeAndBorrow(bob, bobKey);
        _pledgeAndBorrow(carol, carolKey);
        spoke.setCf(CUSTOM, 1000);
        _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);

        // Bob is emptied into a deficit: he keeps credit without supply, with an entitlement for all of it.
        _liquidate(CUSTOM, _account(bob, CUSTOM), 10_000e18);
        uint256 entitled = module.remintEntitlement(_account(bob, CUSTOM), CUSTOM);
        assertGt(entitled, 0, "bob holds an entitlement");

        // Alice's position is out of band and partly liquidated, at the Spoke's usual 5% bonus.
        spoke.setBonus(10_500);
        feed0.set(BELOW_BAND);
        address aliceAccount = _account(alice, CUSTOM);
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, aliceAccount, DUST_REPAYMENT);
        assertGt(spoke.supplied(aliceAccount, CUSTOM), 0, "a partial liquidation");
        assertLe(r.creditUnwound, r.seized, "no more credit removed than units seized");
        assertLe(
            module.remintEntitlement(_account(bob, CUSTOM), CUSTOM),
            vault.getMarket(CUSTOM).totalCredit - vtCustom.totalSupply(),
            "entitlements within the unsupplied credit"
        );

        // Bob, with no debt left, withdraws part of his position; Carol is then emptied into a deficit too.
        spoke.setBonus(13_000);
        uint128 half = vault.getPosition(bobKey).liquidity / 2;
        vm.prank(bob);
        adapter.withdraw(bobKey, half, 0, 0, bob);
        _liquidate(CUSTOM, _account(carol, CUSTOM), 10_000e18);
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "backed");
    }

    // ─── S-02 ───

    /// @dev With no fee recipient, the liquidator receives what the seized units are worth and nothing else: the
    /// liquidity above the seizure stays with the borrower, open to a remint.
    function test_deficitLiquidation_noFeeRecipient_liquidatorGetsOnlySeizedValue() public {
        rm.setFee(FEE_SHARE_BPS, address(0));
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint256 credit = vault.getPosition(key).credit;
        _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);

        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);

        assertGt(spoke.deficit(DEBT_RESERVE), 0, "the rest of the debt is a deficit");
        assertFalse(_remainderPaid(), "no remainder is paid");
        assertEq(token0.balanceOf(liquidator), r.amount0, "the liquidator gets the seized worth only");
        assertLe(r.creditUnwound, r.seized + credit / 1e9 + 2, "only the seizure is unwound");
        uint256 kept = vault.getPosition(key).credit;
        assertEq(kept, credit - r.creditUnwound, "the borrower keeps the rest");
        assertEq(module.remintEntitlement(account, CUSTOM), kept, "with its entitlement");
        assertLe(vtCustom.totalSupply(), vault.getMarket(CUSTOM).totalCredit, "backed");
    }

    /// @dev A recipient that refuses the tokens: the remainder's unwind is undone, nothing reaches the liquidator
    /// beyond the seized worth, and the liquidation still goes through.
    function test_deficitLiquidation_refusedRemainder_staysWithTheBorrower() public {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, address account) = _openUnhealthy(alice, key, 9900, 1000);
        uint256 credit = vault.getPosition(key).credit;
        _priceDebtAsTheSpokeDoes(SMALL_DEFICIT);
        spoke.setBonus(13_000);
        vm.mockCallRevert(address(token1), abi.encodeWithSelector(token1.transfer.selector, feeRecipient), "refused");

        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);

        assertFalse(_remainderPaid(), "no remainder is paid");
        assertEq(token0.balanceOf(liquidator), r.amount0, "the liquidator gets the seized worth only");
        assertEq(vault.getPosition(key).credit, credit - r.creditUnwound, "the borrower keeps the rest");
        assertEq(token0.balanceOf(address(module)) + token1.balanceOf(address(module)), 0, "the module keeps nothing");
    }

    // ─── Helpers ───

    function _pledgeAndBorrow(
        address wallet,
        bytes32 key
    ) internal {
        (uint256 marketId, uint128 credit) = _pledge(wallet, key);
        _borrow(wallet, marketId, uint256(credit) * CF_BPS / 10_000 * 9900 / 10_000);
    }

    /// @dev The account's capacity in units: the sum of a full unwind plan's steps.
    function _cap(
        address account
    ) internal view returns (uint256 cap) {
        (ILiquidationModule.UnwindStep[] memory steps,) = module.previewUnwind(account, CUSTOM, type(uint256).max);
        for (uint256 i; i < steps.length; ++i) {
            cap += steps[i].units;
        }
    }

    function _priceDebtAsTheSpokeDoes(
        uint256 divisor
    ) internal returns (uint256 price) {
        ILPOracle oracle = ILPOracle(rm.getMarket(CUSTOM).lpOracle);
        (uint256 p0, uint256 p1,) = oracle.getPrices();
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        price = LiquidationMath.value(u0, u1, p0, p1, 18, 18) / 1e10 / divisor;
        debtOracle.setPrice(DEBT_RESERVE, price);
    }

    function _remainderPaid() internal view returns (bool) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == ILiquidationModule.RemainderPaid.selector) return true;
        }
        return false;
    }
}
