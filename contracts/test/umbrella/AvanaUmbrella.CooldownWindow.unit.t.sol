// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";

/// @title AvanaUmbrellaCooldownWindowTest
/// @notice Nobody gets stuck in Aave's stake token under Avana's Umbrella: a staker can always start a cooldown,
/// cannot redeem a second early, can redeem from the cooldown's end to the window's last second, can restart after a
/// missed window, and can leave in parts; several stakers on staggered clocks do not affect each other. Run at a short
/// pair of durations and at Aave's production pair (20 days + 2 days, which `COVERAGE_NOTICE` is sized to).
/// @dev Times come from `vm.getBlockTimestamp()` (via-IR caches `block.timestamp` across a warp).
abstract contract CooldownWindowTest is UmbrellaSpokeBaseTest {
    uint256 internal constant STAKERS = 6;
    uint256 internal constant STAKE = 10_000 * 1e6;

    UmbrellaStakeToken internal stake;

    function _durations() internal pure virtual returns (uint256 cooldown, uint256 window);

    function setUp() public override {
        (defaultCooldown, defaultUnstakeWindow) = _durations();
        super.setUp();
        stake = stakeWith6Decimals;
        _setUpDefaultCoverage();
        _setUpRewardsController(address(stake));
        for (uint256 i; i < STAKERS; ++i) {
            _depositToStake(address(stake), _staker(i), STAKE);
        }
    }

    function test_durationsAreTheConfiguredOnes_andFitTheNotice() public view {
        (uint256 cooldown, uint256 window) = _durations();
        assertEq(stake.getCooldown(), cooldown);
        assertEq(stake.getUnstakeWindow(), window);
        assertLe(cooldown + window, umbrella.COVERAGE_NOTICE());
    }

    /// @notice Redeeming fails at every point before the cooldown ends and after the window closes, and succeeds at
    /// both edges of the window.
    function test_redeem_onlyInsideTheWindow_bothEdgesInclusive() public {
        (uint256 cooldown, uint256 window) = _durations();
        address s = _staker(0);
        address t = _staker(1);
        assertEq(stake.maxRedeem(s), 0, "no cooldown, nothing redeemable");
        _expectNoRedeem(s);

        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.prank(t);
        stake.cooldown();

        vm.warp(start + cooldown / 2);
        _expectNoRedeem(s);
        vm.warp(start + cooldown - 1);
        _expectNoRedeem(s);

        vm.warp(start + cooldown);
        assertEq(_redeem(s, STAKE), STAKE, "first second of the window");

        vm.warp(start + cooldown + window);
        assertEq(_redeem(t, STAKE), STAKE, "last second of the window");
    }

    function test_redeem_failsOneSecondAfterTheWindow() public {
        (uint256 cooldown, uint256 window) = _durations();
        address s = _staker(0);
        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown + window + 1);
        assertEq(stake.maxRedeem(s), 0);
        _expectNoRedeem(s);
    }

    /// @notice A missed window costs only time: a new cooldown, started at once or much later, opens a full window
    /// again, as many times as needed.
    function test_missedWindow_restartsAnyNumberOfTimes() public {
        (uint256 cooldown, uint256 window) = _durations();
        address s = _staker(0);
        for (uint256 round; round < 3; ++round) {
            vm.prank(s);
            stake.cooldown();
            vm.warp(vm.getBlockTimestamp() + cooldown + window + 1 + round * 30 days);
            assertEq(stake.maxRedeem(s), 0, "missed");
        }
        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown);
        assertEq(stake.maxRedeem(s), STAKE);
        assertEq(_redeem(s, STAKE), STAKE);
    }

    /// @notice Restarting inside the cooldown moves its end forward; it never shortens it.
    function test_restartDuringCooldown_movesTheEndLater() public {
        (uint256 cooldown,) = _durations();
        address s = _staker(0);
        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown / 2);
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown);
        _expectNoRedeem(s);
        vm.warp(start + cooldown / 2 + cooldown);
        assertEq(_redeem(s, STAKE), STAKE);
    }

    /// @notice A staker leaves in three parts inside one window; what is left stays redeemable until the window
    /// closes, and the cooled-down amount shrinks by each part.
    function test_partialRedeems_inOneWindow() public {
        (uint256 cooldown, uint256 window) = _durations();
        address s = _staker(0);
        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown);
        assertEq(_redeem(s, STAKE / 4), STAKE / 4);
        assertEq(stake.maxRedeem(s), STAKE - STAKE / 4);
        vm.warp(start + cooldown + window / 2);
        assertEq(_redeem(s, STAKE / 4), STAKE / 4);
        vm.warp(start + cooldown + window);
        assertEq(_redeem(s, STAKE / 2), STAKE / 2);
        assertEq(stake.balanceOf(s), 0);
        assertEq(stakeAsset6Decimals.balanceOf(s), STAKE);
    }

    /// @notice A partial cooldown leaves the rest staked; the rest can leave with a cooldown of its own later.
    function test_partialRest_leavesWithASecondCooldown() public {
        (uint256 cooldown,) = _durations();
        address s = _staker(0);
        uint256 start = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(start + cooldown);
        _redeem(s, STAKE / 2);
        vm.warp(vm.getBlockTimestamp() + 60 days);
        _expectNoRedeem(s);
        uint256 again = vm.getBlockTimestamp();
        vm.prank(s);
        stake.cooldown();
        vm.warp(again + cooldown);
        assertEq(_redeem(s, STAKE / 2), STAKE / 2);
        assertEq(stakeAsset6Decimals.balanceOf(s), STAKE);
    }

    /// @notice Six stakers start at staggered times, some miss their window and restart, some leave in parts: every
    /// one is out whole, and the token holds nothing of theirs at the end.
    function test_severalStakers_staggered_allOutWhole() public {
        (uint256 cooldown, uint256 window) = _durations();
        uint256 t0 = vm.getBlockTimestamp();
        uint256 step = cooldown / STAKERS + 1;
        uint256[] memory started = new uint256[](STAKERS);
        for (uint256 i; i < STAKERS; ++i) {
            vm.warp(t0 + i * step);
            started[i] = vm.getBlockTimestamp();
            vm.prank(_staker(i));
            stake.cooldown();
        }
        for (uint256 i; i < STAKERS; ++i) {
            address s = _staker(i);
            uint256 open = started[i] + cooldown;
            if (vm.getBlockTimestamp() < open) vm.warp(open);
            if (i % 3 == 2 || vm.getBlockTimestamp() > open + window) {
                // Missed (or let go on purpose): restart and leave in the next window.
                vm.warp(vm.getBlockTimestamp() + window + 1);
                assertEq(stake.maxRedeem(s), 0);
                uint256 again = vm.getBlockTimestamp();
                vm.prank(s);
                stake.cooldown();
                vm.warp(again + cooldown);
            }
            if (i % 2 == 1) {
                _redeem(s, STAKE / 3);
                _redeem(s, stake.balanceOf(s));
            } else {
                _redeem(s, STAKE);
            }
            assertEq(stake.balanceOf(s), 0);
            assertEq(stakeAsset6Decimals.balanceOf(s), STAKE, "out whole");
        }
        assertEq(stake.totalSupply(), 0);
    }

    // ─── Helpers ───

    function _staker(
        uint256 i
    ) internal pure returns (address) {
        return vm.addr(0xB000 + i);
    }

    function _redeem(
        address staker,
        uint256 shares
    ) internal returns (uint256 assets) {
        vm.prank(staker);
        assets = stake.redeem(shares, staker, staker);
    }

    function _expectNoRedeem(
        address staker
    ) internal {
        vm.prank(staker);
        vm.expectRevert();
        stake.redeem(1, staker, staker);
    }
}

/// @notice Short durations: one hour of cooldown, ten minutes of window.
contract AvanaUmbrellaCooldownWindowShortTest is CooldownWindowTest {
    function _durations() internal pure override returns (uint256, uint256) {
        return (1 hours, 10 minutes);
    }
}

/// @notice Aave's production durations: 20 days of cooldown, 2 days of window.
contract AvanaUmbrellaCooldownWindowRealTest is CooldownWindowTest {
    function _durations() internal pure override returns (uint256, uint256) {
        return (20 days, 2 days);
    }
}
