// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {AaveConfigLogic} from "../../src/libraries/AaveConfigLogic.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Test} from "forge-std/Test.sol";

/// @dev Calls the library's backing check as the adapter and the liquidation module do.
contract BackingCheckHarness {
    function checkBacking(
        address vault,
        uint256 marketId,
        address vaultToken
    ) external view {
        AaveConfigLogic.checkBacking(vault, marketId, vaultToken);
    }
}

/// @title RiskModuleBackingUnitTest
/// @notice The backing check that ends a withdrawal and a liquidation: issued vault tokens may never exceed the
/// market's LP credit, and credit above the supply (unsupplied credit) is fine.
contract RiskModuleBackingUnitTest is Test {
    uint256 internal constant MARKET = 7;
    address internal vault = makeAddr("vault");
    address internal vaultToken = makeAddr("vaultToken");
    BackingCheckHarness internal harness;

    function setUp() public {
        harness = new BackingCheckHarness();
    }

    function _set(
        uint256 issued,
        uint128 credit
    ) internal {
        ILPVault.Market memory m;
        m.totalCredit = credit;
        vm.mockCall(vault, abi.encodeCall(ILPVault.getMarket, (MARKET)), abi.encode(m));
        vm.mockCall(vaultToken, abi.encodeCall(IERC20.totalSupply, ()), abi.encode(issued));
    }

    /// @notice Bug hunted: the comparison is reversed or off by one, so supply above the credit passes.
    function test_checkBacking_refusesSupplyAboveTheCredit() public {
        _set(101, 100);
        vm.expectRevert(abi.encodeWithSelector(IVaultToken.UnbackedSupply.selector, MARKET, 101, 100));
        harness.checkBacking(vault, MARKET, vaultToken);
    }

    /// @notice Supply equal to the credit, and credit above the supply, both pass.
    function test_checkBacking_passesWhenTheCreditCoversTheSupply() public {
        _set(100, 100);
        harness.checkBacking(vault, MARKET, vaultToken);
        _set(100, 101);
        harness.checkBacking(vault, MARKET, vaultToken);
        _set(0, 1);
        harness.checkBacking(vault, MARKET, vaultToken);
    }

    function testFuzz_checkBacking(
        uint128 issued,
        uint128 credit
    ) public {
        _set(issued, credit);
        if (issued > credit) {
            vm.expectRevert(abi.encodeWithSelector(IVaultToken.UnbackedSupply.selector, MARKET, issued, credit));
        }
        harness.checkBacking(vault, MARKET, vaultToken);
    }
}
