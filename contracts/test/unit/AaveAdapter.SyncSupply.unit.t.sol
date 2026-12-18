// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";

/// @notice The three caps on what `syncSupply` re-mints after a liquidation: the account's credit above its supply,
/// its re-mint entitlement, and the market's LP credit not yet issued as vault tokens. Each cap is made the binding
/// one in turn.
contract AaveAdapterSyncSupplyTest is AaveAdapterTestBase {
    address internal account;

    function setUp() public override {
        super.setUp();
        _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1e18));
        _pledge(bob, _mint(bob, FULL_LOWER, FULL_UPPER, 1e18));
        account = adapter.accountOf(alice, FULL);
        // A liquidation seized and burned 0.3 of Alice's supply without unwinding credit: a 0.3 entitlement.
        _seizeAndBurn(account, FULL, vtFull, 3e17);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17);
    }

    /// @dev Vault tokens issued outside the sync, taking up the market's unissued credit.
    function _issue(
        uint256 amount
    ) internal {
        am.grantRole(ADAPTER_ROLE, address(this), 0);
        vtFull.mint(address(adapter), amount);
    }

    /// @notice Supply that already matches the credit (shares came back to the account another way) leaves nothing to
    /// re-mint, and the entitlement is not spent on nothing.
    function test_syncSupply_mintsNothingWhenSupplyCoversTheCredit() public {
        spoke.seize(adapter.accountOf(bob, FULL), FULL, 3e17, account, true);
        assertEq(_supplied(alice, FULL), vault.accountCredit(account, FULL));

        assertEq(adapter.syncSupply(alice, FULL), 0);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17, "entitlement kept");
        assertEq(_supplied(alice, FULL), 1e18);
    }

    /// @notice Bug hunted: a gap larger than the entitlement (shares a liquidator still holds on top of the burned
    /// ones) must not be re-minted in full, or two claims would exist on the same credit.
    function test_syncSupply_mintsNoMoreThanTheEntitlement() public {
        spoke.seize(account, FULL, 2e17, carol, true);
        assertEq(vault.accountCredit(account, FULL) - _supplied(alice, FULL), 5e17, "a 0.5 gap");

        assertEq(adapter.syncSupply(alice, FULL), 3e17, "only the entitlement");
        assertEq(_supplied(alice, FULL), 8e17);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 0);
        assertEq(vtFull.totalSupply(), vault.getMarket(FULL).totalCredit, "every vault token backed");
    }

    /// @notice The re-mint never issues more vault tokens than the market has LP credit for.
    function test_syncSupply_mintsNoMoreThanTheUnissuedCredit() public {
        _issue(1e17);
        assertEq(vault.getMarket(FULL).totalCredit - vtFull.totalSupply(), 2e17, "0.2 unissued");

        assertEq(adapter.syncSupply(alice, FULL), 2e17, "only the unissued credit");
        assertEq(_supplied(alice, FULL), 9e17);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 1e17, "the rest of the entitlement is kept");
        assertEq(vtFull.totalSupply(), vault.getMarket(FULL).totalCredit);
    }

    /// @notice With every unit of LP credit already issued nothing is minted and nothing is consumed.
    function test_syncSupply_mintsNothingWhenAllCreditIsIssued() public {
        _issue(3e17);
        assertEq(vtFull.totalSupply(), vault.getMarket(FULL).totalCredit);

        assertEq(adapter.syncSupply(alice, FULL), 0);
        assertEq(_supplied(alice, FULL), 7e17);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17, "entitlement kept");
    }
}
