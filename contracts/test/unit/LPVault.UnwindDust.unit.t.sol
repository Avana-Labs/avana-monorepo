// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {LPVaultTestBase} from "./LPVault.unit.t.sol";

/// @notice A liquidation unwind of less credit than the position can give up without its floor credit falling
/// further: on a narrow position one token unit is worth about ten credit units, so the floor credit moves in steps
/// and the liquidity kept back to protect the credit left can be all of it.
contract LPVaultUnwindDustTest is LPVaultTestBase {
    /// @dev Liquidity whose token amounts sit just above a whole unit on `[-100, 100]`: removing the liquidity worth
    /// one credit unit drops an amount by one, and the floor credit by more than the one unit asked.
    uint128 internal constant LIQUIDITY = 1_000_046;

    /// @notice Bug hunted: an unwind that removed liquidity here would take more credit than asked (security review
    /// S-01). It must remove nothing, pay nothing and leave the record as it was.
    function test_unwind_ofDustCreditRemovesNothing() public {
        (bytes32 key, uint128 credit) = _mintPledge(account, -100, 100, LIQUIDITY);
        assertEq(credit, 99_963);
        // Removing the liquidity one credit unit is worth in proportion would cost more than one unit of floor credit.
        uint128 proportional = uint128(uint256(1) * LIQUIDITY / credit);
        assertLt(_floor(-100, 100, LIQUIDITY - proportional), credit - 1, "the floor credit steps down by more");

        vm.prank(liquidator);
        (uint128 liquidity, uint128 creditRemoved, uint256 a0, uint256 a1) = vault.unwind(key, 1, 0, 0, recipient);

        assertEq(liquidity, 0);
        assertEq(creditRemoved, 0);
        assertEq(a0 + a1, 0);
        ILPVault.Position memory p = vault.getPosition(key);
        assertEq(p.liquidity, LIQUIDITY, "liquidity untouched");
        assertEq(p.credit, credit, "credit untouched");
        assertEq(vault.getMarket(MARKET).totalCredit, credit);
        assertEq(token0.balanceOf(recipient) + token1.balanceOf(recipient), 0, "nothing paid");
    }

    /// @notice The same position gives up liquidity once the credit asked covers a step of its floor credit, and
    /// still never more credit than asked.
    function test_unwind_aboveTheDustRemovesNoMoreCreditThanAsked() public {
        (bytes32 key, uint128 credit) = _mintPledge(account, -100, 100, LIQUIDITY);

        vm.prank(liquidator);
        (uint128 liquidity, uint128 creditRemoved,,) = vault.unwind(key, 100, 0, 0, recipient);

        assertGt(liquidity, 0);
        assertGt(creditRemoved, 0);
        assertLe(creditRemoved, 100, "never more credit than asked");
        ILPVault.Position memory p = vault.getPosition(key);
        assertEq(p.credit, credit - creditRemoved);
        assertLe(p.credit, _floor(-100, 100, p.liquidity), "the credit left is within the floor of the liquidity left");
    }
}
