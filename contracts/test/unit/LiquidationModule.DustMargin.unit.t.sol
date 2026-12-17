// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {LiquidationModule} from "../../src/LiquidationModule.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @dev The module with its deficit valuation callable.
contract DeficitUnitsHarness is LiquidationModule {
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
}

/// @title LiquidationModuleDustMarginTest
/// @notice The vault-token units a deficit is worth: the debt left, at the Spoke's oracle, plus a rounding margin of one
/// raw unit of each pool token and two more, rounded up to a unit. With both pool tokens at $1 and 18 decimals one raw
/// unit of each is worth 2, where `x + 2` and `x ** 2` agree; the prices here make it 4.
contract LiquidationModuleDustMarginTest is LiquidationModuleTestBase {
    DeficitUnitsHarness internal harness;

    function setUp() public override {
        super.setUp();
        rm.setLiquidationModule(address(0));
        harness = new DeficitUnitsHarness(address(rm));
        rm.setLiquidationModule(address(module));
        feed0.set(3e8);
    }

    function _expected(
        uint256 debtValue
    ) internal view returns (uint256 margin, uint256 units) {
        ILPOracle oracle = ILPOracle(rm.getMarket(CUSTOM).lpOracle);
        (uint256 p0, uint256 p1,) = oracle.getPrices();
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        margin = LiquidationMath.value(1, 1, p0, p1, 18, 18) + 2;
        uint256 unitValue = LiquidationMath.value(u0, u1, p0, p1, 18, 18);
        units = Math.mulDiv(debtValue + margin, 10 ** oracle.unitDecimals(), unitValue, Math.Rounding.Ceil);
    }

    /// @notice Bug hunted: a margin that is not exactly one raw unit of each token plus two. With no debt left the
    /// deficit units are the margin alone.
    function test_deficitUnits_withNoDebtLeftAreTheMarginAlone() public view {
        uint256[] memory borrowed = new uint256[](1);
        uint256[] memory debts = new uint256[](1);
        borrowed[0] = DEBT_RESERVE;
        debts[0] = 5e18;
        (uint256 margin, uint256 units) = _expected(0);
        assertEq(margin, 6, "3 + 1 for one raw unit of each token, and 2");
        assertGt(units, 0);
        assertEq(harness.deficitUnits(rm.getMarket(CUSTOM), DEBT_RESERVE, borrowed, debts, 5e18), units);
    }

    /// @notice The debt left is added at the Spoke's oracle price, and the margin once, whatever the debt.
    function testFuzz_deficitUnits_areTheDebtLeftPlusTheMargin(
        uint96 owed,
        uint96 repaid,
        uint96 other
    ) public view {
        uint256[] memory borrowed = new uint256[](2);
        uint256[] memory debts = new uint256[](2);
        (borrowed[0], borrowed[1]) = (DEBT_RESERVE, DEBT_RESERVE + 1);
        (debts[0], debts[1]) = (owed, other);
        uint256 left = owed > repaid ? owed - repaid : 0;
        uint256 debtValue = LiquidationMath.debtValue(left, 1e8, usdc.decimals(), 8);
        if (other != 0) {
            debtValue += LiquidationMath.debtValue(other, 1e8, spoke.getReserve(DEBT_RESERVE + 1).decimals, 8);
        }
        (, uint256 units) = _expected(debtValue);
        assertEq(harness.deficitUnits(rm.getMarket(CUSTOM), DEBT_RESERVE, borrowed, debts, repaid), units);
    }
}
