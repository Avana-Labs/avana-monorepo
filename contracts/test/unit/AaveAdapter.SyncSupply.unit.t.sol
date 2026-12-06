// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {AaveAdapterTestBase} from "../utils/AaveAdapterTestBase.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice `syncSupply` re-mints the smallest of three amounts: the account's credit above its supply, its re-mint
/// entitlement, and the market's credit not yet backing vault tokens. Each cap is tested where it is the smallest.
/// Setup: alice pledges 1e18 and a liquidation burns 3e17, so credit is 1e18, supply 7e17, the entitlement 3e17 and
/// the unissued room 3e17.
contract AaveAdapterSyncSupplyUnitTest is AaveAdapterTestBase {
    address internal account;

    function setUp() public override {
        super.setUp();
        _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1e18));
        account = adapter.accountOf(alice, FULL);
        _seizeAndBurn(account, FULL, vtFull, 3e17);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17);
    }

    function _mockSupplied(
        uint256 amount
    ) internal {
        vm.mockCall(
            address(spoke), abi.encodeCall(IAaveV4Spoke.getUserSuppliedAssets, (FULL, account)), abi.encode(amount)
        );
    }

    function _mockTotalSupply(
        uint256 amount
    ) internal {
        vm.mockCall(address(vtFull), abi.encodeCall(IERC20.totalSupply, ()), abi.encode(amount));
    }

    function test_syncSupply_nothingWhenSupplyCoversTheCredit() public {
        _mockSupplied(1e18);
        assertEq(adapter.syncSupply(alice, FULL), 0);
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17, "nothing consumed");
    }

    function test_syncSupply_cappedByTheEntitlement() public {
        _mockSupplied(5e17);
        assertEq(adapter.syncSupply(alice, FULL), 3e17, "the 5e17 gap is capped at the 3e17 entitlement");
        assertEq(liquidationModule.remintEntitlement(account, FULL), 0);
    }

    function test_syncSupply_cappedByTheUnissuedCredit() public {
        _mockTotalSupply(9e17);
        assertEq(adapter.syncSupply(alice, FULL), 1e17, "only 1e17 of the market's credit backs no token");
        vm.clearMockedCalls();
        assertEq(liquidationModule.remintEntitlement(account, FULL), 2e17, "the rest of the entitlement is kept");
    }

    function test_syncSupply_nothingWhenEveryCreditBacksATokenAlready() public {
        _mockTotalSupply(1e18);
        assertEq(adapter.syncSupply(alice, FULL), 0);
        vm.clearMockedCalls();
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17, "nothing consumed");
    }

    function test_syncSupply_nothingWhenTokensExceedTheCredit() public {
        _mockTotalSupply(11e17);
        assertEq(adapter.syncSupply(alice, FULL), 0);
        vm.clearMockedCalls();
        assertEq(liquidationModule.remintEntitlement(account, FULL), 3e17, "nothing consumed");
    }
}
