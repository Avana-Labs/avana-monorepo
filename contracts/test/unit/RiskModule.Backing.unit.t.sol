// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {AaveConfigLogic} from "../../src/libraries/AaveConfigLogic.sol";
import {Test} from "forge-std/Test.sol";

/// @dev A vault token whose total supply the test sets.
contract BackingTestToken {
    uint256 public totalSupply;

    function setTotalSupply(
        uint256 supply
    ) external {
        totalSupply = supply;
    }
}

/// @dev An LPVault whose one market's total credit the test sets.
contract BackingTestVault {
    uint128 internal credit;

    function setCredit(
        uint128 totalCredit
    ) external {
        credit = totalCredit;
    }

    function getMarket(
        uint256
    ) external view returns (ILPVault.Market memory m) {
        m.totalCredit = credit;
    }
}

/// @dev Calls the internal library check, so a revert surfaces as the call's revert.
contract BackingHarness {
    function checkBacking(
        address vault,
        uint256 marketId,
        address vaultToken
    ) external view {
        AaveConfigLogic.checkBacking(vault, marketId, vaultToken);
    }
}

/// @notice AaveConfigLogic.checkBacking, the guard AaveAdapter and LiquidationModule run before collateral leaves a
/// market: it refuses exactly when the market's vault tokens outnumber its LP credit, and accepts a supply equal to or
/// below the credit.
contract RiskModuleBackingUnitTest is Test {
    uint256 internal constant MARKET = 7;

    BackingTestToken internal token;
    BackingTestVault internal vault;
    BackingHarness internal harness;

    function setUp() public {
        token = new BackingTestToken();
        vault = new BackingTestVault();
        harness = new BackingHarness();
    }

    function _set(
        uint256 issued,
        uint128 credit
    ) internal {
        token.setTotalSupply(issued);
        vault.setCredit(credit);
    }

    function test_checkBacking_revertsWhenSupplyExceedsCredit() public {
        _set(1e18 + 1, 1e18);
        vm.expectRevert(abi.encodeWithSelector(IVaultToken.UnbackedSupply.selector, MARKET, 1e18 + 1, 1e18));
        harness.checkBacking(address(vault), MARKET, address(token));
    }

    function test_checkBacking_revertsOnAnySupplyWithoutCredit() public {
        _set(1, 0);
        vm.expectRevert(abi.encodeWithSelector(IVaultToken.UnbackedSupply.selector, MARKET, 1, 0));
        harness.checkBacking(address(vault), MARKET, address(token));
    }

    function test_checkBacking_acceptsSupplyEqualToCredit() public {
        _set(1e18, 1e18);
        harness.checkBacking(address(vault), MARKET, address(token));
    }

    function test_checkBacking_acceptsSupplyBelowCredit() public {
        _set(1e18 - 1, 1e18);
        harness.checkBacking(address(vault), MARKET, address(token));
    }

    function test_checkBacking_acceptsNoSupplyAndNoCredit() public {
        _set(0, 0);
        harness.checkBacking(address(vault), MARKET, address(token));
    }

    function testFuzz_checkBacking_revertsExactlyAboveCredit(
        uint256 issued,
        uint128 credit
    ) public {
        _set(issued, credit);
        if (issued > credit) {
            vm.expectRevert(abi.encodeWithSelector(IVaultToken.UnbackedSupply.selector, MARKET, issued, credit));
        }
        harness.checkBacking(address(vault), MARKET, address(token));
    }
}
