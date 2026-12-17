// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {LPVaultTestToken} from "../utils/mocks/LPVaultMocks.sol";
import {DeficitTestHub, DeficitTestSettler} from "../utils/mocks/LiquidationTestMocks.sol";

/// @notice The re-mint entitlement's guards (who may settle one, its cap at the account's credit, and the market's
/// backing headroom) and a deficit liquidation whose debt reserve was repaid in full while another reserve was not.
contract LiquidationModuleEntitlementsTest is LiquidationModuleTestBase {
    // ─── Who may settle ───

    /// @notice Entitlements are bookkeeping of the account's own adapter: anyone else could erase a borrower's claim
    /// (or underflow the market's reserved total), so both entry points refuse them.
    function test_settlement_refusesACallerThatIsNotTheAccountsAdapter() public {
        _pledge(alice, _mint(alice, -100, 100, 1000e18));
        address account = _account(alice, CUSTOM);

        vm.startPrank(bob);
        vm.expectRevert(abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, CUSTOM, bob));
        module.settleWithdrawal(account, CUSTOM, 1, 0);
        vm.expectRevert(abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, CUSTOM, bob));
        module.consumeRemintEntitlement(account, CUSTOM, 0);
        vm.stopPrank();
    }

    /// @notice The adapter itself cannot settle an account under another market's id: entitlements are per market.
    function test_settlement_refusesTheAdapterForAnotherMarket() public {
        _pledge(alice, _mint(alice, -100, 100, 1000e18));
        address account = _account(alice, CUSTOM);

        vm.startPrank(address(adapter));
        vm.expectRevert(
            abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, FULL, address(adapter))
        );
        module.settleWithdrawal(account, FULL, 1, 0);
        vm.expectRevert(
            abi.encodeWithSelector(ILiquidationModule.NotAccountAdapter.selector, account, FULL, address(adapter))
        );
        module.consumeRemintEntitlement(account, FULL, 0);
        vm.stopPrank();
    }

    // ─── Cap at the account's credit ───

    /// @notice An account can hold more supply than credit (shares assigned to it while the reserve accepted them).
    /// A liquidation that seizes all of it must not leave an entitlement above the credit the account still has, or
    /// the market would reserve re-mints nothing backs.
    function test_entitlement_isCappedAtTheCreditLeft() public {
        uint256 extra = 1000;
        _pledge(bob, _mint(bob, -100, 100, 1000e18));
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        _pledge(alice, key);
        address account = _account(alice, CUSTOM);
        spoke.seize(_account(bob, CUSTOM), CUSTOM, extra, account, true);
        uint256 supply = spoke.supplied(account, CUSTOM);
        assertEq(supply, vault.accountCredit(account, CUSTOM) + extra, "more supply than credit");

        // Borrow exactly the supply, so a liquidation at no bonus seizes all of it and repays all the debt.
        spoke.setCf(CUSTOM, 10_000);
        _borrow(alice, CUSTOM, supply);
        spoke.setCf(CUSTOM, 1000);
        spoke.setBonus(10_000);

        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 1e29);

        assertEq(r.seized, supply, "all the supply was seized");
        uint256 creditLeft = vault.accountCredit(account, CUSTOM);
        assertGt(creditLeft, 0, "credit is left");
        assertGt(r.seized - r.creditUnwound, creditLeft, "the uncapped entitlement would exceed the credit left");
        assertEq(module.remintEntitlement(account, CUSTOM), creditLeft, "capped at the credit left");
        assertLe(
            module.remintEntitlement(account, CUSTOM),
            vault.getMarket(CUSTOM).totalCredit - vtCustom.totalSupply(),
            "within the market's unsupplied credit"
        );
    }

    // ─── Backing headroom ───

    /// @notice A withdrawal that removes more credit than it burns shrinks the market's unsupplied credit. When that
    /// would leave another account's entitlement unbacked, the withdrawal is refused.
    function test_withdrawal_refusedWhenItWouldLeaveEntitlementsUnbacked() public {
        uint256 gap = 1000;
        // Alice is partly liquidated: she holds an entitlement equal to the market's whole unsupplied credit.
        (, address aliceAccount) = _openUnhealthy(alice, _mint(alice, -100, 100, 1000e18), 9900, 1000);
        bytes32 bobKey = _mint(bob, -100, 100, 1000e18);
        _pledge(bob, bobKey);
        _liquidate(CUSTOM, aliceAccount, 1e18);
        uint256 entitlement = module.remintEntitlement(aliceAccount, CUSTOM);
        assertGt(entitlement, gap, "alice holds an entitlement");
        assertEq(vault.getMarket(CUSTOM).totalCredit - vtCustom.totalSupply(), entitlement, "all of the headroom");

        // Bob's supply is `gap` below his credit (shares assigned away): withdrawing removes `gap` more credit than
        // it burns, out of the headroom that backs Alice's entitlement.
        spoke.seize(_account(bob, CUSTOM), CUSTOM, gap, liquidator, true);

        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(
                ILiquidationModule.UnbackedRemintEntitlements.selector, CUSTOM, entitlement, entitlement - gap
            )
        );
        adapter.withdraw(bobKey, 0, 0, 0, bob);

        assertEq(pm.ownerOf(uint256(bobKey)), address(vault), "the NFT stays pledged");
        assertEq(module.remintEntitlement(aliceAccount, CUSTOM), entitlement, "the entitlement is untouched");

        // With Alice's entitlement spent (her credit supplied again) no headroom is left at all, and the same
        // withdrawal is refused by the backing check itself: the shares assigned away are still issued.
        vm.prank(alice);
        assertEq(adapter.syncSupply(alice, CUSTOM), entitlement);
        uint256 issued = vtCustom.totalSupply();
        uint256 bobCredit = vault.accountCredit(_account(bob, CUSTOM), CUSTOM);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(
                IVaultToken.UnbackedSupply.selector, CUSTOM, issued - bobCredit + gap, issued - bobCredit
            )
        );
        adapter.withdraw(bobKey, 0, 0, 0, bob);
    }

    // ─── A deficit in another reserve only ───

    /// @notice The account borrows two reserves; the liquidation repays the debt reserve in full and empties the
    /// collateral, so only the other reserve is left as a deficit. The cover is reserved for that reserve alone, and
    /// the repaid reserve, which has no deficit, is neither reserved for nor settled.
    function test_deficitInAnotherReserveOnly_reservesAndSettlesThatReserveAlone() public {
        uint256 otherReserve = DEBT_RESERVE + 1;
        LPVaultTestToken usdt = new LPVaultTestToken("USDT");
        spoke.setReserve(otherReserve, address(usdt), 0, 0);
        usdt.mint(address(hub), 1e30);
        DeficitTestSettler settler = new DeficitTestSettler();
        DeficitTestHub deficitHub = new DeficitTestHub();
        rm.setDeficitSettler(address(spoke), DEBT_RESERVE, address(settler), address(deficitHub), DEBT_RESERVE);
        rm.setDeficitSettler(address(spoke), otherReserve, address(settler), address(deficitHub), otherReserve);

        bytes32 key = _mint(alice, -100, 100, 1000e18);
        _pledge(alice, key);
        address account = _account(alice, CUSTOM);
        uint256 supply = spoke.supplied(account, CUSTOM);
        // Borrow the whole supply's worth of the debt reserve and a quarter more of the other, so a liquidation at no
        // bonus repays the debt reserve in full and seizes exactly all the supply.
        spoke.setCf(CUSTOM, 20_000);
        _borrow(alice, CUSTOM, supply);
        vm.prank(alice);
        adapter.borrow(CUSTOM, otherReserve, supply / 4, alice);
        spoke.setCf(CUSTOM, 1000);
        spoke.setBonus(10_000);

        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 1e29);

        assertEq(r.debtRepaid, supply, "the debt reserve is repaid in full");
        assertEq(spoke.supplied(account, CUSTOM), 0, "emptied");
        assertEq(spoke.deficit(DEBT_RESERVE), 0, "no deficit in the repaid reserve");
        assertEq(spoke.deficit(otherReserve), supply / 4, "the other reserve's debt is the deficit");
        assertEq(settler.calls(), 1, "one settlement: the reserve with a deficit");
        assertEq(settler.lastAssetId(), otherReserve);
        assertEq(settler.reserveCalls(), 1, "one reservation");
        assertGt(settler.lastReserved(), 0, "the cover is reserved");
        assertLe(settler.lastReserved(), supply / 4, "for no more than the other reserve's deficit");
        assertLt(settler.reserveSequence(), settler.settleSequence(), "reserved before the settlement");
    }
}
