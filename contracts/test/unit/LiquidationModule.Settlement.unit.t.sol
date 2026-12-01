// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {LPVaultTestToken} from "../utils/mocks/LPVaultMocks.sol";
import {DeficitTestHub, DeficitTestSettler} from "../utils/mocks/LiquidationTestMocks.sol";

/// @notice The LiquidationModule asks the debt reserve's Umbrella to settle a deficit in the liquidation that records
/// it, so no staker can leave between the deficit and the slash, and the settlement can never block the liquidation.
contract LiquidationModuleSettlementTest is LiquidationModuleTestBase {
    DeficitTestSettler internal settler;
    DeficitTestHub internal deficitHub;

    function setUp() public override {
        super.setUp();
        settler = new DeficitTestSettler();
        deficitHub = new DeficitTestHub();
    }

    function test_settlesTheRecordedDeficitInTheLiquidation() public {
        _useSettler();
        (address account, uint256 marketId) = _emptiable();

        _liquidate(marketId, account, 10_000e18);

        assertGt(spoke.deficit(DEBT_RESERVE), 0, "a deficit was recorded");
        assertEq(settler.calls(), 1);
        assertEq(settler.lastHub(), address(deficitHub));
        assertEq(settler.lastAssetId(), DEBT_RESERVE);
        assertEq(settler.lastSpoke(), address(spoke));
        assertApproxEqAbs(settler.gasReceived(), module.SETTLEMENT_GAS(), 5000, "the full gas budget");
    }

    function test_settlesTheDeficitOfEveryBorrowedReserve() public {
        uint256 otherReserve = DEBT_RESERVE + 1;
        LPVaultTestToken usdt = new LPVaultTestToken("USDT");
        spoke.setReserve(otherReserve, address(usdt), 0, 0);
        usdt.mint(address(hub), 1e30);
        _useSettler();
        rm.setDeficitSettler(address(spoke), otherReserve, address(settler), address(deficitHub), otherReserve);
        (uint256 marketId, uint128 credit) = _pledge(alice, _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18));
        uint256 power = uint256(credit) * CF_BPS / 10_000;
        _borrow(alice, marketId, power * 7000 / 10_000);
        vm.prank(alice);
        adapter.borrow(marketId, otherReserve, power * 2500 / 10_000, alice);
        spoke.setCf(marketId, 1000);
        spoke.setBonus(20_000);

        _liquidate(marketId, _account(alice, marketId), 10_000e18);

        assertGt(spoke.deficit(DEBT_RESERVE), 0, "the repaid reserve's deficit");
        assertEq(spoke.deficit(otherReserve), power * 2500 / 10_000, "the other reserve's deficit");
        assertEq(settler.calls(), 2, "one settlement per borrowed reserve");
        assertEq(settler.lastAssetId(), otherReserve);
    }

    function test_noSettlerMeansNoCall() public {
        (address account, uint256 marketId) = _emptiable();
        _liquidate(marketId, account, 10_000e18);
        assertGt(spoke.deficit(DEBT_RESERVE), 0);
        assertEq(settler.calls(), 0);
    }

    function test_noCallWhenTheAccountKeepsCollateral() public {
        _useSettler();
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18);
        (uint256 marketId, address account) = _openUnhealthy(alice, key, 9900, 7000);
        _liquidate(marketId, account, 100e18);
        assertEq(settler.calls(), 0);
    }

    function test_aFailingSettlementNeverBlocksTheLiquidation() public {
        _useSettler();
        settler.setMode(DeficitTestSettler.Mode.Revert);
        (address account, uint256 marketId) = _emptiable();

        vm.expectEmit(address(module));
        emit ILiquidationModule.DeficitSettlementFailed(address(spoke), DEBT_RESERVE, address(settler));
        ILiquidationModule.LiquidationResult memory r = _liquidate(marketId, account, 10_000e18);
        assertGt(r.seized, 0);
    }

    function test_aSettlementThatRunsOutOfGasNeverBlocksTheLiquidation() public {
        _useSettler();
        settler.setMode(DeficitTestSettler.Mode.BurnGas);
        (address account, uint256 marketId) = _emptiable();
        ILiquidationModule.LiquidationResult memory r = _liquidate(marketId, account, 10_000e18);
        assertGt(r.seized, 0);
    }

    function test_theLiquidatorCannotStarveTheSettlement() public {
        _useSettler();
        (address account, uint256 marketId) = _emptiable();
        ILiquidationModule.LiquidationParams memory p = ILiquidationModule.LiquidationParams({
            marketId: marketId,
            debtReserveId: DEBT_RESERVE,
            account: account,
            debtToCover: 10_000e18,
            minAmount0: 0,
            minAmount1: 0,
            receiver: liquidator
        });
        vm.prank(liquidator);
        (bool ok, bytes memory ret) = address(module).call{gas: 1_400_000}(abi.encodeCall(module.liquidate, (p)));
        assertFalse(ok);
        assertEq(
            bytes4(ret),
            ILiquidationModule.InsufficientSettlementGas.selector,
            "too little gas for the settlement reverts the whole liquidation"
        );
    }

    function _useSettler() internal {
        rm.setDeficitSettler(address(spoke), DEBT_RESERVE, address(settler), address(deficitHub), DEBT_RESERVE);
    }

    /// @dev An account a full liquidation empties, leaving a deficit.
    function _emptiable() internal returns (address account, uint256 marketId) {
        bytes32 key = _mint(alice, FULL_LOWER, FULL_UPPER, 1000e18);
        (marketId, account) = _openUnhealthy(alice, key, 9900, 1000);
        spoke.setBonus(13_000);
    }
}
