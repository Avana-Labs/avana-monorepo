// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {Test} from "forge-std/Test.sol";

/// @title LPVaultUnwindHalmosTest
/// @notice Symbolic check of the arithmetic `LPVault.unwind` relies on (security review S-01): a liquidation that asks
/// `credit` of a record with credit `C` and liquidity `L` takes `l = floor(credit · L / C)` liquidity, and `_debit`
/// leaves `min(floor(C · (L − l) / L), floor)` credit, where `floor` is the floor credit of the liquidity left. Once
/// `_unwindLiquidity` has kept back enough liquidity that `floor >= C − credit`, the credit removed is at most `credit`.
/// Liquidity kept back only raises both terms (`L − l` grows), so the check covers every `l <= floor(credit · L / C)`.
/// @dev Inputs are 64-bit, so every product fits a word and the check is exact integer arithmetic; the bound only
/// limits the magnitudes, not the shapes of the rounding.
contract LPVaultUnwindHalmosTest is Test {
    /// @notice The credit removed never exceeds the credit asked.
    function check_unwindRemovesAtMostTheCreditAsked(
        uint64 recordCredit,
        uint64 recordLiquidity,
        uint64 credit,
        uint64 keptBack,
        uint64 floorLeft
    ) public pure {
        uint256 c = recordCredit;
        uint256 l = recordLiquidity;
        vm.assume(c > 0 && l > 0 && credit > 0 && credit < c);
        uint256 taken = uint256(credit) * l / c;
        vm.assume(keptBack <= taken);
        taken -= keptBack;
        uint256 left = l - taken;
        uint256 proportional = c * left / l;
        // `_unwindLiquidity` stops once the floor credit of what is left covers the rest (or nothing is taken).
        vm.assume(floorLeft >= c - credit || taken == 0);
        uint256 creditLeft = floorLeft < proportional ? floorLeft : proportional;
        if (taken == 0) creditLeft = c;
        assert(c - creditLeft <= credit);
    }

    /// @notice Without the floor credit's cap and liquidity kept back, the credit removed falls short of the credit asked
    /// by less than one liquidity unit's worth: the rounding gap the liquidator's payout absorbs.
    function check_unwindShortByLessThanOneLiquidityUnit(
        uint64 recordCredit,
        uint64 recordLiquidity,
        uint64 credit
    ) public pure {
        uint256 c = recordCredit;
        uint256 l = recordLiquidity;
        vm.assume(c > 0 && l > 0 && credit > 0 && credit < c);
        uint256 taken = uint256(credit) * l / c;
        uint256 removed = c - c * (l - taken) / l;
        assert(removed <= credit);
        // credit − removed < C / L + 1, written without division: (credit − removed − 1) · L < C.
        assert(credit == removed || (credit - removed - 1) * l < c);
    }
}
