// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {LiquidationMath} from "../../src/libraries/LiquidationMath.sol";
import {LiquidationModuleTestBase} from "../utils/LiquidationModuleTestBase.sol";
import {LPVaultTestToken} from "../utils/mocks/LPVaultMocks.sol";
import {DeficitTestHub, DeficitTestSettler} from "../utils/mocks/LiquidationTestMocks.sol";
import {Vm} from "forge-std/Vm.sol";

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

    // ─── Reservation of the deficit a cover pays for (security review S-02, option B) ───

    /// @dev Leftover worth more than the deficit: the whole deficit is reserved, before the settlement.
    function test_reservesTheWholeDeficitTheCoverPaysFor_beforeTheSettlement() public {
        _useSettler();
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        _liquidate(CUSTOM, account, 10_000e18);

        uint256 deficit = spoke.deficit(DEBT_RESERVE);
        assertGt(deficit, 0, "a deficit");
        assertEq(settler.reserveCalls(), 1, "one reservation");
        assertEq(settler.lastReserved(), deficit, "the whole deficit");
        assertLt(settler.reserveSequence(), settler.settleSequence(), "reserved before the settlement");
    }

    /// @dev Leftover worth less than the deficit: the deficit is reserved in proportion to what the cover is worth.
    function test_reservesInProportionWhenTheLeftoverIsWorthLessThanTheDeficit() public {
        _useSettler();
        address account = _emptiedWithLeftover(1);
        debtOracle.setPrice(DEBT_RESERVE, debtOracle.getReservePrice(DEBT_RESERVE) * 100);
        _liquidate(CUSTOM, account, 10_000e18);

        uint256 deficit = spoke.deficit(DEBT_RESERVE);
        assertGt(settler.lastReserved(), 0, "part of the deficit");
        assertLt(settler.lastReserved(), deficit, "only the part the cover is worth");
    }

    /// @dev No fee recipient: no cover is paid, so nothing is reserved and the Umbrella settles the whole deficit.
    function test_noRecipientReservesNothing() public {
        _useSettler();
        rm.setFee(FEE_SHARE_BPS, address(0));
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        _liquidate(CUSTOM, account, 10_000e18);
        assertEq(settler.reserveCalls(), 0, "no reservation");
        assertEq(settler.calls(), 1, "the settlement still runs");
    }

    /// @dev A recipient that refuses the cover: nothing is paid, so nothing is reserved.
    function test_refusedCoverReservesNothing() public {
        _useSettler();
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        vm.mockCallRevert(address(token1), abi.encodeWithSelector(token1.transfer.selector, feeRecipient), "refused");
        _liquidate(CUSTOM, account, 10_000e18);
        assertEq(settler.reserveCalls(), 0, "no reservation");
    }

    /// @dev Decision 13: a fee recipient that refuses the cover never blocks a bad-debt liquidation. The liquidation
    /// succeeds, emits `RemainderRefused` for the monitor, reserves nothing, and the settlement lets stakers cover it.
    function test_aRefusingRecipientNeverBlocksTheLiquidation() public {
        _useSettler();
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        vm.mockCallRevert(address(token0), abi.encodeWithSelector(token0.transfer.selector, feeRecipient), "refused");
        vm.mockCallRevert(address(token1), abi.encodeWithSelector(token1.transfer.selector, feeRecipient), "refused");
        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        assertGt(r.seized, 0, "the liquidation succeeded");
        assertGt(spoke.deficit(DEBT_RESERVE), 0, "with a deficit");

        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool refused;
        bool paid;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(module)) continue;
            if (logs[i].topics[0] == ILiquidationModule.RemainderRefused.selector) {
                refused = true;
                assertEq(address(uint160(uint256(logs[i].topics[3]))), feeRecipient, "the refusing recipient");
            }
            if (logs[i].topics[0] == ILiquidationModule.RemainderPaid.selector) paid = true;
        }
        assertTrue(refused, "RemainderRefused for the monitor");
        assertFalse(paid, "no cover was paid");
        assertEq(settler.reserveCalls(), 0, "nothing reserved");
        assertEq(settler.calls(), 1, "stakers cover the deficit");
    }

    /// @dev An Umbrella that refuses the reservation never blocks the liquidation: it emits, and the settlement runs.
    function test_aRefusedReservationNeverBlocksTheLiquidation() public {
        _useSettler();
        settler.setMode(DeficitTestSettler.Mode.RevertReserve);
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        vm.recordLogs();
        ILiquidationModule.LiquidationResult memory r = _liquidate(CUSTOM, account, 10_000e18);
        assertGt(r.seized, 0);
        assertEq(settler.calls(), 1, "the settlement still runs");
        bytes32 topic = ILiquidationModule.DeficitReservationFailed.selector;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool seen;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == topic) seen = true;
        }
        assertTrue(seen, "DeficitReservationFailed");
    }

    // ─── A liquidator cannot starve the cover (security review S-02) ───

    /// @dev At every gas limit, a liquidation that succeeds has paid the deficit's cover: too little gas reverts the
    /// whole call (`InsufficientCoverGas`, or the settlement's check after it) and never skips the cover.
    function test_theLiquidatorCannotStarveTheCover() public {
        _assertCoverNeverStarved(false);
    }

    /// @dev The same with an Umbrella: the reservation is never skipped either.
    function test_theLiquidatorCannotStarveTheCoverOrItsReservation() public {
        _assertCoverNeverStarved(true);
    }

    function _assertCoverNeverStarved(
        bool withSettler
    ) internal {
        if (withSettler) _useSettler();
        address account = _emptiedWithLeftover(SMALL_DEFICIT);
        bytes memory data = abi.encodeCall(
            module.liquidate,
            (ILiquidationModule.LiquidationParams({
                    marketId: CUSTOM,
                    debtReserveId: DEBT_RESERVE,
                    account: account,
                    debtToCover: 10_000e18,
                    minAmount0: 0,
                    minAmount1: 0,
                    receiver: liquidator
                }))
        );
        uint256 snapshot = vm.snapshotState();
        vm.recordLogs();
        vm.prank(liquidator);
        uint256 start = gasleft();
        (bool ok,) = address(module).call(data);
        uint256 used = start - gasleft();
        assertTrue(ok, "ample gas");
        assertTrue(_coverPaid(), "with ample gas the cover is paid");

        uint256 succeeded;
        bool sawCoverGas;
        for (uint256 limit = used / 4; limit <= used + 2_000_000; limit += 5000) {
            vm.revertToState(snapshot);
            vm.recordLogs();
            vm.prank(liquidator);
            bytes memory ret;
            (ok, ret) = address(module).call{gas: limit}(data);
            if (!ok) {
                if (ret.length >= 4 && bytes4(ret) == ILiquidationModule.InsufficientCoverGas.selector) {
                    sawCoverGas = true;
                }
                continue;
            }
            ++succeeded;
            assertTrue(_coverPaid(), "a liquidation succeeded without its cover");
            if (withSettler) assertEq(settler.reserveCalls(), 1, "a liquidation succeeded without its reservation");
        }
        assertGt(succeeded, 0, "enough gas succeeds");
        assertTrue(sawCoverGas, "too little gas for the cover reverts with InsufficientCoverGas");
    }

    function _coverPaid() internal view returns (bool) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(module) && logs[i].topics[0] == ILiquidationModule.RemainderPaid.selector) {
                return true;
            }
        }
        return false;
    }

    /// @dev The debt priced at this fraction of what the test Spoke counts it at: a small deficit.
    uint256 internal constant SMALL_DEFICIT = 20;

    /// @dev An account on the Custom market whose full liquidation empties it with a deficit and liquidity left above
    /// the seizure; the debt is priced at `1 / divisor` of the Spoke's count, so the deficit is that small.
    function _emptiedWithLeftover(
        uint256 divisor
    ) internal returns (address account) {
        bytes32 key = _mint(alice, -100, 100, 1000e18);
        (, account) = _openUnhealthy(alice, key, 9900, 1000);
        ILPOracle oracle = ILPOracle(rm.getMarket(CUSTOM).lpOracle);
        (uint256 p0, uint256 p1,) = oracle.getPrices();
        (uint256 u0, uint256 u1) = oracle.getUnitAmounts();
        debtOracle.setPrice(DEBT_RESERVE, LiquidationMath.value(u0, u1, p0, p1, 18, 18) / 1e10 / divisor);
        spoke.setBonus(13_000);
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
