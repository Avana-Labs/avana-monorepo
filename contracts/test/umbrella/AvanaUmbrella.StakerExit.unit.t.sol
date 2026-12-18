// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaStkManager} from "../../src/umbrella/interfaces/IUmbrellaStkManager.sol";
import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";

/// @title AvanaUmbrellaStakerExitTest
/// @notice A staker's way out, with Aave's own stake token (the pinned Umbrella release) at Aave's production
/// durations, a 20-day cooldown and a 2-day unstake window, against Avana's 22-day `COVERAGE_NOTICE`. Asked: when a
/// new Spoke is covered, can a staker who does not want that exposure always be out before it can be slashed; does a
/// slash for an older Spoke in between stop, reset or lock an exit; and can any staker ever be left unable to redeem.
/// @dev Times are read with `vm.getBlockTimestamp()`: under via-IR a cached `block.timestamp` is read again after a warp.
/// The notice ends `COVERAGE_NOTICE - cooldown` after the last moment a staker can start a cooldown and still be
/// out in time: 2 days at the production durations. The unstake window is not part of that margin.
contract AvanaUmbrellaStakerExitTest is UmbrellaSpokeBaseTest {
    uint256 internal constant COOLDOWN = 20 days;
    uint256 internal constant WINDOW = 2 days;
    uint256 internal constant STAKERS = 24;
    uint256 internal constant STAKE = 10_000 * 1e6;

    UmbrellaStakeToken internal stake;

    function setUp() public override {
        defaultCooldown = COOLDOWN;
        defaultUnstakeWindow = WINDOW;
        super.setUp();
        stake = stakeWith6Decimals;
        // Spoke A is covered before anyone stakes, so it needs no notice; stakers accept it by staking.
        _setUpDefaultCoverage();
        _setUpRewardsController(address(stake));
        for (uint256 i; i < STAKERS; ++i) {
            _depositToStake(address(stake), _staker(i), STAKE);
        }
    }

    function test_productionDurations_areAavesAndFitTheNotice() public view {
        assertEq(stake.getCooldown(), 20 days);
        assertEq(stake.getUnstakeWindow(), 2 days);
        assertEq(umbrella.COVERAGE_NOTICE(), 22 days);
        assertEq(umbrella.COVERAGE_NOTICE() - stake.getCooldown(), 2 days, "time a staker has to start the cooldown");
    }

    /// @notice 24 stakers start their cooldown between the moment a new Spoke is covered and two days later. Every one
    /// redeems all of its stake, with no loss, before the new Spoke can be slashed; the loss reported on that Spoke in
    /// the meantime cannot be slashed until the notice ends, and is then carried only by those who stayed.
    function test_newSpoke_everyStakerWhoStartsWithinTwoDaysIsOutBeforeItCanBeSlashed() public {
        uint256 covered = vm.getBlockTimestamp();
        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeB);
        uint256 slashableFrom = covered + umbrella.COVERAGE_NOTICE();
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeB, 50_000 * 1e6);

        // Half leave, at reaction times spread over the whole margin, the last one second before it closes.
        uint256 leavers = STAKERS / 2;
        uint256 margin = umbrella.COVERAGE_NOTICE() - COOLDOWN;
        for (uint256 i; i < leavers; ++i) {
            vm.warp(covered + (margin - 1) * i / (leavers - 1));
            vm.prank(_staker(i));
            stake.cooldown();
        }
        for (uint256 i; i < leavers; ++i) {
            uint256 end = stake.getStakerCooldown(_staker(i)).endOfCooldown;
            assertLt(end, slashableFrom, "cooldown ends inside the notice");
            vm.warp(end);
            vm.expectRevert(abi.encodeWithSignature("CannotSlash()"));
            umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeB);
            assertEq(_redeemAll(_staker(i)), STAKE, "out whole");
        }

        vm.warp(slashableFrom);
        uint256 slashed = umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeB);
        assertEq(slashed, 50_000 * 1e6, "the stayers cover the new Spoke");
        assertEq(stake.totalAssets(), (STAKERS - leavers) * STAKE - slashed);
        for (uint256 i; i < leavers; ++i) {
            assertEq(stakeAsset6Decimals.balanceOf(_staker(i)), STAKE, "leavers untouched");
        }
    }

    /// @notice The edge of the margin: a cooldown started exactly `COVERAGE_NOTICE - cooldown` after the coverage ends in
    /// the block the Spoke becomes slashable, and one started a second later ends after it.
    function test_newSpoke_cooldownStartedAfterTheMarginEndsTooLate() public {
        uint256 covered = vm.getBlockTimestamp();
        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeB);
        uint256 slashableFrom = covered + umbrella.COVERAGE_NOTICE();
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeB, 24_000 * 1e6);

        vm.warp(covered + 2 days);
        vm.prank(_staker(0));
        stake.cooldown();
        vm.warp(covered + 2 days + 1);
        vm.prank(_staker(1));
        stake.cooldown();
        assertEq(stake.getStakerCooldown(_staker(0)).endOfCooldown, slashableFrom, "ends as the notice does");

        vm.warp(slashableFrom);
        // Same block: whoever is included first wins. The late staker cannot redeem yet at all.
        assertEq(stake.maxRedeem(_staker(1)), 0);
        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeB);
        assertApproxEqAbs(_redeemAll(_staker(0)), STAKE - 1000 * 1e6, 1, "slashed first: carries its share");
        vm.warp(slashableFrom + 1);
        assertApproxEqAbs(_redeemAll(_staker(1)), STAKE - 1000 * 1e6, 1);
    }

    /// @notice Slashes for Spoke A, which every staker accepted, land while stakers are cooling down and inside their
    /// windows. No cooldown is reset or blocked, each staker redeems its share of what is left, and nothing is lost
    /// between the stake token, the slashed amounts and the stakers.
    function test_slashesInBetween_neverResetBlockOrLockAnExit() public {
        uint256 start = vm.getBlockTimestamp();
        for (uint256 i; i < STAKERS; ++i) {
            vm.warp(start + i * 6 hours);
            vm.prank(_staker(i));
            stake.cooldown();
        }
        uint256 slashedTotal;
        uint256 redeemedTotal;
        // A loss every two days through the cooldowns and windows, the last one far larger than the stake.
        for (uint256 day = 2; day <= 26; day += 2) {
            vm.warp(start + day * 1 days);
            hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, day == 24 ? 400_000 * 1e6 : 7000 * 1e6);
            if (stake.totalAssets() > stake.MIN_ASSETS_REMAINING()) {
                slashedTotal += umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);
            }
            for (uint256 i; i < STAKERS; ++i) {
                uint256 open = stake.maxRedeem(_staker(i));
                if (open == 0) continue;
                assertEq(open, stake.balanceOf(_staker(i)), "the whole stake is open, not a part");
                redeemedTotal += _redeemAll(_staker(i));
            }
        }
        assertEq(stake.totalSupply(), 0, "every staker is out");
        assertEq(
            redeemedTotal + slashedTotal + stake.totalAssets(), STAKERS * STAKE, "assets accounted for to the unit"
        );
        assertEq(stakeAsset6Decimals.balanceOf(collector), slashedTotal);
    }

    /// @notice A staker who misses the window is not locked: a new cooldown opens a new window, also after a slash
    /// took the stake down to the floor Aave's stake token keeps.
    function test_missedWindow_aNewCooldownAlwaysOpensAnother() public {
        address late = _staker(0);
        vm.prank(late);
        stake.cooldown();
        vm.warp(vm.getBlockTimestamp() + COOLDOWN + WINDOW + 1);
        assertEq(stake.maxRedeem(late), 0, "window missed");

        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, 500_000 * 1e6);
        umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);
        assertEq(stake.totalAssets(), stake.MIN_ASSETS_REMAINING(), "slashed to the floor");

        vm.prank(late);
        stake.cooldown();
        vm.warp(vm.getBlockTimestamp() + COOLDOWN);
        assertEq(stake.maxRedeem(late), STAKE);
        assertApproxEqAbs(_redeemAll(late), stake.MIN_ASSETS_REMAINING() / STAKERS, 1, "its share of the floor");
    }

    /// @notice An offset reduction and an escrow withdrawal raise stakers' exposure too, and wait the same notice: a
    /// staker who starts its cooldown when either is scheduled is out before it can be applied.
    function test_offsetReductionAndEscrowWithdrawal_giveTheSameExit() public {
        _fundEscrow(address(hub), ASSET_6_DECIMALS, 2000 * 1e6);
        vm.startPrank(defaultAdmin);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 1000 * 1e6);
        umbrella.setDeficitOffset(address(hub), ASSET_6_DECIMALS, spokeA, 0);
        umbrella.requestOffsetWithdrawal(address(hub), ASSET_6_DECIMALS, 1000 * 1e6, collector);
        vm.stopPrank();
        uint256 readyAt = umbrella.getOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA).readyAt;
        assertEq(readyAt, vm.getBlockTimestamp() + umbrella.COVERAGE_NOTICE());

        vm.prank(_staker(0));
        stake.cooldown();
        vm.warp(vm.getBlockTimestamp() + COOLDOWN);
        vm.expectRevert();
        umbrella.executeDeficitOffsetReduction(address(hub), ASSET_6_DECIMALS, spokeA);
        vm.expectRevert();
        vm.prank(defaultAdmin);
        umbrella.executeOffsetWithdrawal(address(hub), ASSET_6_DECIMALS);
        assertEq(_redeemAll(_staker(0)), STAKE);
        assertLt(vm.getBlockTimestamp(), readyAt);
    }

    /// @notice Any durations governance may set that keep the cooldown within the notice, any reaction time inside the
    /// margin they leave, a slash for the old Spoke of any size on the way: the staker is out before the new Spoke can
    /// be slashed, and is paid exactly its share.
    function testFuzz_anyDurationsWithinTheNotice_stakerIsOutInTime(
        uint256 cooldown,
        uint256 window,
        uint256 reaction,
        uint256 oldLoss
    ) public {
        uint256 notice = umbrella.COVERAGE_NOTICE();
        cooldown = bound(cooldown, 1 minutes, notice - 1);
        window = bound(window, 1 minutes, 30 days);
        reaction = bound(reaction, 0, notice - cooldown - 1);
        oldLoss = bound(oldLoss, 0, 2 * STAKERS * STAKE);
        _setDurations(cooldown, window);

        uint256 covered = vm.getBlockTimestamp();
        _listAndCoverSpoke(address(hub), ASSET_6_DECIMALS, spokeB);
        hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeB, STAKE);

        vm.warp(covered + reaction);
        vm.prank(_staker(0));
        stake.cooldown();
        uint256 slashed;
        if (oldLoss != 0) {
            hub.addSpokeDeficit(ASSET_6_DECIMALS, spokeA, oldLoss);
            slashed = umbrella.slash(address(hub), ASSET_6_DECIMALS, spokeA);
        }
        vm.warp(covered + reaction + cooldown);
        assertLt(vm.getBlockTimestamp(), covered + notice);
        (bool slashable,) = umbrella.isSpokeSlashable(address(hub), ASSET_6_DECIMALS, spokeB);
        assertFalse(slashable, "new Spoke not slashable yet");
        uint256 expected = stake.previewRedeem(STAKE);
        assertEq(_redeemAll(_staker(0)), expected);
        assertApproxEqAbs(expected, (STAKERS * STAKE - slashed) / STAKERS, 1, "its share of what the old Spoke left");
        assertEq(stake.balanceOf(_staker(0)), 0);
    }

    // ─── Helpers ───

    function _staker(
        uint256 i
    ) internal pure returns (address) {
        return vm.addr(0xA000 + i);
    }

    function _redeemAll(
        address staker
    ) internal returns (uint256 assets) {
        uint256 shares = stake.balanceOf(staker);
        vm.prank(staker);
        assets = stake.redeem(shares, staker, staker);
    }

    function _setDurations(
        uint256 cooldown,
        uint256 window
    ) internal {
        IUmbrellaStkManager.CooldownConfig[] memory c = new IUmbrellaStkManager.CooldownConfig[](1);
        c[0] = IUmbrellaStkManager.CooldownConfig(address(stake), cooldown);
        IUmbrellaStkManager.UnstakeWindowConfig[] memory w = new IUmbrellaStkManager.UnstakeWindowConfig[](1);
        w[0] = IUmbrellaStkManager.UnstakeWindowConfig(address(stake), window);
        vm.startPrank(defaultAdmin);
        umbrella.setCooldownStk(c);
        umbrella.setUnstakeWindowStk(w);
        vm.stopPrank();
    }
}
