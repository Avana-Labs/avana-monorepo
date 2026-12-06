// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaConfigurationBase} from "../../src/umbrella/interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaStkManager} from "../../src/umbrella/interfaces/IUmbrellaStkManager.sol";
import {UmbrellaSpokeBaseTest} from "./utils/AvanaUmbrellaBase.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";

/// @notice The stake-token admin calls the Umbrella makes as each stake token's owner: cooldown, unstake window,
/// pause and rescue, each for a stake token this Umbrella created only, and each behind its role.
contract AvanaUmbrellaStkManagerTest is UmbrellaSpokeBaseTest {
    address internal guardian = vm.addr(0x8001);

    function _grant(
        bytes32 role,
        address account
    ) internal {
        vm.startPrank(defaultAdmin);
        umbrella.grantRole(role, account);
        vm.stopPrank();
    }

    // ─── Views ───

    function test_views_nameTheFactoryTheImplementationAndTheAdmin() public view {
        assertEq(address(umbrella.TRANSPARENT_PROXY_FACTORY()), address(transparentProxyFactory));
        assertEq(umbrella.UMBRELLA_STAKE_TOKEN_IMPL(), address(umbrellaStakeTokenImpl));
        assertEq(umbrella.SUPER_ADMIN(), defaultAdmin);
    }

    function test_getStkTokens_listsTheTokensThisUmbrellaCreated() public view {
        address[] memory tokens = umbrella.getStkTokens();
        assertEq(tokens.length, 2);
        assertEq(tokens[0], address(stakeWith6Decimals));
        assertEq(tokens[1], address(stakeWith18Decimals));
        assertTrue(umbrella.isUmbrellaStkToken(address(stakeWith6Decimals)));
        assertFalse(umbrella.isUmbrellaStkToken(address(unusedStake)), "a stake token made elsewhere");
    }

    function test_predictStakeTokensAddresses_matchesTheCreatedAddresses() public {
        IUmbrellaStkManager.StakeTokenSetup[] memory setups = new IUmbrellaStkManager.StakeTokenSetup[](1);
        setups[0] = IUmbrellaStkManager.StakeTokenSetup({
            underlying: address(underlying18Decimals), cooldown: defaultCooldown, unstakeWindow: 3 days, suffix: "v2"
        });
        address[] memory predicted = umbrella.predictStakeTokensAddresses(setups);
        vm.prank(defaultAdmin);
        address[] memory created = umbrella.createStakeTokens(setups);
        assertEq(predicted.length, 1);
        assertEq(created[0], predicted[0]);
        assertTrue(umbrella.isUmbrellaStkToken(created[0]));
    }

    // ─── Cooldown and unstake window ───

    function test_setCooldownStk_setsEachStakeTokensCooldown() public {
        IUmbrellaStkManager.CooldownConfig[] memory c = new IUmbrellaStkManager.CooldownConfig[](2);
        c[0] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(stakeWith6Decimals), newCooldown: 3 weeks});
        c[1] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(stakeWith18Decimals), newCooldown: 1 weeks});
        vm.prank(defaultAdmin);
        umbrella.setCooldownStk(c);
        assertEq(stakeWith6Decimals.getCooldown(), 3 weeks);
        assertEq(stakeWith18Decimals.getCooldown(), 1 weeks);
    }

    function test_setCooldownStk_refusesAForeignStakeTokenAndAnyoneButTheAdmin() public {
        IUmbrellaStkManager.CooldownConfig[] memory c = new IUmbrellaStkManager.CooldownConfig[](1);
        c[0] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(unusedStake), newCooldown: 3 weeks});
        vm.prank(defaultAdmin);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.setCooldownStk(c);

        c[0].umbrellaStake = address(stakeWith6Decimals);
        vm.prank(someone);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, someone, DEFAULT_ADMIN_ROLE
            )
        );
        umbrella.setCooldownStk(c);
        assertEq(stakeWith6Decimals.getCooldown(), defaultCooldown);
    }

    function test_setUnstakeWindowStk_setsEachStakeTokensWindow() public {
        IUmbrellaStkManager.UnstakeWindowConfig[] memory w = new IUmbrellaStkManager.UnstakeWindowConfig[](1);
        w[0] = IUmbrellaStkManager.UnstakeWindowConfig({
            umbrellaStake: address(stakeWith18Decimals), newUnstakeWindow: 5 days
        });
        vm.prank(defaultAdmin);
        umbrella.setUnstakeWindowStk(w);
        assertEq(stakeWith18Decimals.getUnstakeWindow(), 5 days);

        w[0].umbrellaStake = address(unusedStake);
        vm.prank(defaultAdmin);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.setUnstakeWindowStk(w);
    }

    // ─── Pause ───

    function test_pauseStk_pausesAndUnpausesForThePauseGuardian() public {
        _grant(PAUSE_GUARDIAN_ROLE, guardian);
        vm.prank(guardian);
        umbrella.pauseStk(address(stakeWith6Decimals));
        assertTrue(stakeWith6Decimals.paused());
        vm.prank(guardian);
        umbrella.unpauseStk(address(stakeWith6Decimals));
        assertFalse(stakeWith6Decimals.paused());
    }

    function test_pauseStk_refusesAForeignStakeTokenAndAnyoneButTheGuardian() public {
        _grant(PAUSE_GUARDIAN_ROLE, guardian);
        vm.startPrank(guardian);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.pauseStk(address(unusedStake));
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.unpauseStk(address(unusedStake));
        vm.stopPrank();

        vm.prank(someone);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, someone, PAUSE_GUARDIAN_ROLE
            )
        );
        umbrella.pauseStk(address(stakeWith6Decimals));
    }

    // ─── Rescue ───

    function test_emergencyTokenTransferStk_rescuesAStrayToken() public {
        _grant(RESCUE_GUARDIAN_ROLE, guardian);
        anotherUnderlying6Decimals.mint(address(stakeWith6Decimals), 1e6);
        vm.prank(guardian);
        umbrella.emergencyTokenTransferStk(address(stakeWith6Decimals), address(anotherUnderlying6Decimals), user, 1e6);
        assertEq(anotherUnderlying6Decimals.balanceOf(user), 1e6);
        assertEq(anotherUnderlying6Decimals.balanceOf(address(stakeWith6Decimals)), 0);
    }

    function test_emergencyEtherTransferStk_rescuesStrayEther() public {
        _grant(RESCUE_GUARDIAN_ROLE, guardian);
        vm.deal(address(stakeWith6Decimals), 1 ether);
        uint256 before = user.balance;
        vm.prank(guardian);
        umbrella.emergencyEtherTransferStk(address(stakeWith6Decimals), user, 1 ether);
        assertEq(user.balance - before, 1 ether);
    }

    function test_rescue_refusesAForeignStakeTokenAndAnyoneButTheGuardian() public {
        _grant(RESCUE_GUARDIAN_ROLE, guardian);
        vm.startPrank(guardian);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.emergencyTokenTransferStk(address(unusedStake), address(anotherUnderlying6Decimals), user, 1);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.emergencyEtherTransferStk(address(unusedStake), user, 1);
        vm.stopPrank();

        vm.prank(someone);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, someone, RESCUE_GUARDIAN_ROLE
            )
        );
        umbrella.emergencyEtherTransferStk(address(stakeWith6Decimals), user, 1);
    }
}
