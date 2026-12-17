// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaConfigurationBase} from "../../src/umbrella/interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {IUmbrellaStkManager} from "../../src/umbrella/interfaces/IUmbrellaStkManager.sol";
import {UmbrellaBasesHarness} from "./utils/UmbrellaBasesHarness.sol";
import {MockERC20_18_Decimals} from "./utils/mocks/MockERC20_18_Decimals.sol";
import {MockHub} from "./utils/mocks/MockHub.sol";
import {MockOracleWithDecimals} from "./utils/mocks/MockOracleWithDecimals.sol";
import {MockUmbrellaStakeToken} from "./utils/mocks/MockUmbrellaStakeToken.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {Test} from "forge-std/Test.sol";
import {TransparentProxyFactory} from "solidity-utils/contracts/transparent-proxy/TransparentProxyFactory.sol";

/// @notice The Umbrella's bases on their own: initialization refusals, the stake token manager acting only on stake
/// tokens the Umbrella created, and the slashing configuration's lookups and one-asset-per-stake rule.
contract UmbrellaBasesUnitTest is Test {
    uint256 internal constant ASSET_ID = 3;
    uint256 internal constant OTHER_ASSET_ID = 4;

    UmbrellaBasesHarness internal umbrella;
    TransparentProxyFactory internal factory;
    MockUmbrellaStakeToken internal stakeImpl;
    MockUmbrellaStakeToken internal stake;
    /// @dev A stake token of the same code that this Umbrella did not create, owned by it all the same.
    MockUmbrellaStakeToken internal foreignStake;
    MockERC20_18_Decimals internal underlying;
    MockHub internal hub;
    MockOracleWithDecimals internal oracle;

    address internal governance = makeAddr("governance");
    address internal recipient = makeAddr("recipient");
    address internal outsider = makeAddr("outsider");

    function setUp() public {
        factory = new TransparentProxyFactory();
        stakeImpl = new MockUmbrellaStakeToken();
        underlying = new MockERC20_18_Decimals("Underlying", "UND");
        hub = new MockHub();
        oracle = new MockOracleWithDecimals(3e8, 8);
        hub.listAsset(ASSET_ID, address(underlying), 18);
        hub.listAsset(OTHER_ASSET_ID, address(underlying), 18);

        umbrella = new UmbrellaBasesHarness();
        umbrella.initialize(governance, recipient, address(stakeImpl), address(factory));

        IUmbrellaStkManager.StakeTokenSetup[] memory setups = new IUmbrellaStkManager.StakeTokenSetup[](1);
        setups[0] = IUmbrellaStkManager.StakeTokenSetup({
            underlying: address(underlying), cooldown: 20 days, unstakeWindow: 2 days, suffix: "v1"
        });
        vm.prank(governance);
        stake = MockUmbrellaStakeToken(payable(umbrella.createStakeTokens(setups)[0]));

        foreignStake = new MockUmbrellaStakeToken();
        foreignStake.initialize(address(underlying), "Foreign", "FRN", address(umbrella), 20 days, 2 days);
    }

    function _configs(
        address hub_,
        uint256 assetId,
        address stake_,
        uint256 fee
    ) internal view returns (IUmbrellaConfigurationV4.SlashingConfigUpdate[] memory configs) {
        configs = new IUmbrellaConfigurationV4.SlashingConfigUpdate[](1);
        configs[0] = IUmbrellaConfigurationV4.SlashingConfigUpdate({
            hub: hub_,
            assetId: assetId,
            umbrellaStake: stake_,
            liquidationFee: fee,
            umbrellaStakeUnderlyingOracle: address(oracle)
        });
    }

    // --------------------------------------------------------------------------------------------- initialization

    /// @notice An Umbrella without an admin could never be configured: refused.
    function test_initialize_refusesAZeroAdmin() public {
        UmbrellaBasesHarness fresh = new UmbrellaBasesHarness();
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        fresh.initialize(address(0), recipient, address(stakeImpl), address(factory));
    }

    /// @notice Without the implementation or the factory no stake token can be created: each is refused.
    function test_initialize_refusesAZeroStakeImplementationOrFactory() public {
        UmbrellaBasesHarness fresh = new UmbrellaBasesHarness();
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        fresh.initialize(governance, recipient, address(0), address(factory));
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        fresh.initialize(governance, recipient, address(stakeImpl), address(0));
    }

    /// @notice Slashed funds sent to the zero address would be lost: refused.
    function test_initialize_refusesAZeroSlashedFundsRecipient() public {
        UmbrellaBasesHarness fresh = new UmbrellaBasesHarness();
        vm.expectRevert(IUmbrellaConfigurationBase.ZeroAddress.selector);
        fresh.initialize(governance, address(0), address(stakeImpl), address(factory));
    }

    /// @notice Initialization grants the admin every role but the deficit reserver's, stores the addresses, and
    /// cannot run twice.
    function test_initialize_setsRolesAndAddressesOnce() public {
        assertTrue(umbrella.hasRole(umbrella.DEFAULT_ADMIN_ROLE(), governance));
        assertTrue(umbrella.hasRole(umbrella.COVERAGE_MANAGER_ROLE(), governance));
        assertTrue(umbrella.hasRole(umbrella.RESCUE_GUARDIAN_ROLE(), governance));
        assertTrue(umbrella.hasRole(umbrella.PAUSE_GUARDIAN_ROLE(), governance));
        assertTrue(umbrella.hasRole(umbrella.OFFSET_MANAGER_ROLE(), governance));
        assertFalse(umbrella.hasRole(umbrella.DEFICIT_RESERVER_ROLE(), governance));
        assertEq(umbrella.SLASHED_FUNDS_RECIPIENT(), recipient);
        assertEq(umbrella.SUPER_ADMIN(), governance);
        assertEq(umbrella.UMBRELLA_STAKE_TOKEN_IMPL(), address(stakeImpl));
        assertEq(address(umbrella.TRANSPARENT_PROXY_FACTORY()), address(factory));

        vm.expectRevert(Initializable.InvalidInitialization.selector);
        umbrella.initialize(outsider, outsider, address(stakeImpl), address(factory));
    }

    // ------------------------------------------------------------------------------------------ stake token manager

    /// @notice The created stake token is recorded, owned by the Umbrella and named after its underlying.
    function test_createStakeTokens_recordsTheToken() public view {
        assertTrue(umbrella.isUmbrellaStkToken(address(stake)));
        assertFalse(umbrella.isUmbrellaStkToken(address(foreignStake)));
        assertEq(umbrella.getStkTokens().length, 1);
        assertEq(stake.owner(), address(umbrella));
        assertEq(stake.symbol(), "stkUND.v1");
    }

    /// @notice Governance cannot be made to drive a contract the Umbrella did not create, even one that would obey it.
    function test_setCooldownStk_refusesAForeignStakeToken() public {
        IUmbrellaStkManager.CooldownConfig[] memory configs = new IUmbrellaStkManager.CooldownConfig[](2);
        configs[0] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(stake), newCooldown: 5 days});
        configs[1] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(foreignStake), newCooldown: 5 days});
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.setCooldownStk(configs);
        // The whole batch reverted: the valid first entry was not applied either.
        assertEq(stake.cooldown(), 20 days);

        configs = new IUmbrellaStkManager.CooldownConfig[](1);
        configs[0] = IUmbrellaStkManager.CooldownConfig({umbrellaStake: address(stake), newCooldown: 5 days});
        vm.prank(governance);
        umbrella.setCooldownStk(configs);
        assertEq(stake.cooldown(), 5 days);
    }

    function test_setUnstakeWindowStk_refusesAForeignStakeToken() public {
        IUmbrellaStkManager.UnstakeWindowConfig[] memory configs = new IUmbrellaStkManager.UnstakeWindowConfig[](1);
        configs[0] =
            IUmbrellaStkManager.UnstakeWindowConfig({umbrellaStake: address(foreignStake), newUnstakeWindow: 1 days});
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.setUnstakeWindowStk(configs);
        assertEq(foreignStake.unstakeWindow(), 2 days);

        configs[0].umbrellaStake = address(stake);
        vm.prank(governance);
        umbrella.setUnstakeWindowStk(configs);
        assertEq(stake.unstakeWindow(), 1 days);
    }

    /// @notice The rescue guardian can pull tokens only out of the Umbrella's own stake tokens.
    function test_emergencyTokenTransferStk_refusesAForeignStakeToken() public {
        underlying.mint(address(foreignStake), 100);
        underlying.mint(address(stake), 100);
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.emergencyTokenTransferStk(address(foreignStake), address(underlying), recipient, 100);
        assertEq(underlying.balanceOf(address(foreignStake)), 100);

        vm.prank(governance);
        umbrella.emergencyTokenTransferStk(address(stake), address(underlying), recipient, 60);
        assertEq(underlying.balanceOf(recipient), 60);
        assertEq(underlying.balanceOf(address(stake)), 40);
    }

    function test_emergencyEtherTransferStk_refusesAForeignStakeToken() public {
        vm.deal(address(foreignStake), 1 ether);
        vm.deal(address(stake), 1 ether);
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.emergencyEtherTransferStk(address(foreignStake), recipient, 1 ether);
        assertEq(address(foreignStake).balance, 1 ether);

        vm.prank(governance);
        umbrella.emergencyEtherTransferStk(address(stake), recipient, 0.4 ether);
        assertEq(recipient.balance, 0.4 ether);
        assertEq(address(stake).balance, 0.6 ether);
    }

    /// @notice The pause guardian pauses and unpauses only the Umbrella's own stake tokens.
    function test_pauseStk_and_unpauseStk_refuseAForeignStakeToken() public {
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.pauseStk(address(foreignStake));
        assertFalse(foreignStake.paused());

        vm.prank(governance);
        umbrella.pauseStk(address(stake));
        assertTrue(stake.paused());

        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationBase.InvalidStakeToken.selector);
        umbrella.unpauseStk(address(foreignStake));

        vm.prank(governance);
        umbrella.unpauseStk(address(stake));
        assertFalse(stake.paused());
    }

    /// @notice Each manager call is closed to an account without its role.
    function test_stakeManager_refusesCallersWithoutTheRole() public {
        IUmbrellaStkManager.CooldownConfig[] memory configs = new IUmbrellaStkManager.CooldownConfig[](0);
        vm.startPrank(outsider);
        vm.expectRevert(
            abi.encodeWithSelector(
                IAccessControl.AccessControlUnauthorizedAccount.selector, outsider, umbrella.DEFAULT_ADMIN_ROLE()
            )
        );
        umbrella.setCooldownStk(configs);
        bytes32 rescueRole = umbrella.RESCUE_GUARDIAN_ROLE();
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, outsider, rescueRole)
        );
        umbrella.emergencyTokenTransferStk(address(stake), address(underlying), outsider, 1);
        bytes32 pauseRole = umbrella.PAUSE_GUARDIAN_ROLE();
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, outsider, pauseRole)
        );
        umbrella.pauseStk(address(stake));
        vm.stopPrank();
        assertFalse(stake.paused());
    }

    // ----------------------------------------------------------------------------------------- slashing configuration

    /// @notice Reading a configuration that was never set reverts instead of returning an empty one a caller could
    /// mistake for a zero-fee configuration.
    function test_getAssetSlashingConfig_refusesAMissingConfiguration() public {
        vm.expectRevert(IUmbrellaConfigurationBase.ConfigurationNotExist.selector);
        umbrella.getAssetSlashingConfig(address(hub), ASSET_ID, address(stake));

        vm.prank(governance);
        umbrella.updateSlashingConfigs(_configs(address(hub), ASSET_ID, address(stake), 250));
        IUmbrellaConfigurationBase.SlashingConfig memory config =
            umbrella.getAssetSlashingConfig(address(hub), ASSET_ID, address(stake));
        assertEq(config.umbrellaStake, address(stake));
        assertEq(config.umbrellaStakeUnderlyingOracle, address(oracle));
        assertEq(config.liquidationFee, 250);

        // Set for this hub asset only.
        vm.expectRevert(IUmbrellaConfigurationBase.ConfigurationNotExist.selector);
        umbrella.getAssetSlashingConfig(address(hub), OTHER_ASSET_ID, address(stake));
    }

    /// @notice A stake token with no oracle on record has no price: the read reverts rather than answering zero.
    function test_latestUnderlyingAnswer_refusesAStakeWithoutAnOracle() public {
        vm.expectRevert(IUmbrellaConfigurationBase.ConfigurationHasNotBeenSet.selector);
        umbrella.latestUnderlyingAnswer(address(stake));

        vm.prank(governance);
        umbrella.updateSlashingConfigs(_configs(address(hub), ASSET_ID, address(stake), 0));
        assertEq(umbrella.latestUnderlyingAnswer(address(stake)), 3e8);
    }

    /// @notice One stake token backs one hub asset: configuring it for another asset, or the same asset id of another
    /// Hub, is refused, so its stakers cannot be slashed for two assets. Updating its own asset stays allowed.
    function test_updateSlashingConfigs_refusesAStakeSetForAnotherAsset() public {
        vm.prank(governance);
        umbrella.updateSlashingConfigs(_configs(address(hub), ASSET_ID, address(stake), 100));

        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationV4.UmbrellaStakeAlreadySetForAnotherAsset.selector);
        umbrella.updateSlashingConfigs(_configs(address(hub), OTHER_ASSET_ID, address(stake), 100));

        MockHub otherHub = new MockHub();
        otherHub.listAsset(ASSET_ID, address(underlying), 18);
        vm.prank(governance);
        vm.expectRevert(IUmbrellaConfigurationV4.UmbrellaStakeAlreadySetForAnotherAsset.selector);
        umbrella.updateSlashingConfigs(_configs(address(otherHub), ASSET_ID, address(stake), 100));

        vm.prank(governance);
        umbrella.updateSlashingConfigs(_configs(address(hub), ASSET_ID, address(stake), 300));
        assertEq(umbrella.getAssetSlashingConfig(address(hub), ASSET_ID, address(stake)).liquidationFee, 300);
        IUmbrellaConfigurationV4.StakeTokenData memory data = umbrella.getStakeTokenData(address(stake));
        assertEq(data.hub, address(hub));
        assertEq(data.assetId, ASSET_ID);
        assertEq(uint8(data.kind), uint8(IUmbrellaConfigurationV4.StakeKind.Underlying));
    }

    /// @notice The rule survives the configuration's removal: a removed stake still cannot move to another asset.
    function test_updateSlashingConfigs_refusesARemovedStakeForAnotherAsset() public {
        vm.startPrank(governance);
        umbrella.updateSlashingConfigs(_configs(address(hub), ASSET_ID, address(stake), 100));
        IUmbrellaConfigurationV4.SlashingConfigRemoval[] memory removals =
            new IUmbrellaConfigurationV4.SlashingConfigRemoval[](1);
        removals[0] = IUmbrellaConfigurationV4.SlashingConfigRemoval({
            hub: address(hub), assetId: ASSET_ID, umbrellaStake: address(stake)
        });
        umbrella.removeSlashingConfigs(removals);
        assertTrue(umbrella.getStakeTokenData(address(stake)).deactivated);

        vm.expectRevert(IUmbrellaConfigurationV4.UmbrellaStakeAlreadySetForAnotherAsset.selector);
        umbrella.updateSlashingConfigs(_configs(address(hub), OTHER_ASSET_ID, address(stake), 100));
        vm.stopPrank();
        // The oracle of the removed configuration stays readable.
        assertEq(umbrella.latestUnderlyingAnswer(address(stake)), 3e8);
    }
}
