// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import {
    ITransparentProxyFactory
} from "solidity-utils/contracts/transparent-proxy/interfaces/ITransparentProxyFactory.sol";

import {IUmbrellaStkManager} from "./interfaces/IUmbrellaStkManager.sol";

import {IUmbrellaStakeTokenCalls} from "../dependencies/aave-umbrella/IUmbrellaStakeTokenCalls.sol";
import {UmbrellaBase} from "./UmbrellaBase.sol";
import {UmbrellaStakeTokenLogic} from "./libraries/UmbrellaStakeTokenLogic.sol";

/**
 * @title UmbrellaStkManager
 * @notice An abstract contract for creating and managing `UmbrellaStakeToken`s, including changing `cooldown` and `unstakeWindow` parameters,
 * pausing or unpausing token and rescuing funds.
 * @dev Shared by every `Umbrella` version.
 * @author BGD labs
 */
abstract contract UmbrellaStkManager is UmbrellaBase, IUmbrellaStkManager {
    using EnumerableSet for EnumerableSet.AddressSet;

    /// @custom:storage-location erc7201:umbrella.storage.UmbrellaStkManager
    struct UmbrellaStkManagerStorage {
        /// @notice Enumerable set of all `UmbrellaStakeToken` created by this `Umbrella`
        EnumerableSet.AddressSet stakeTokens;
        /// @notice Address of the transparent proxy factory
        ITransparentProxyFactory transparentProxyFactory;
        /// @notice Address of the `UmbrellaStakeToken` implementation
        address umbrellaStakeTokenImpl;
        /// @notice Address of the `DEFAULT_ADMIN_ROLE` and `UmbrellaStakeToken` proxy admin.
        address superAdmin;
    }

    // keccak256(abi.encode(uint256(keccak256("umbrella.storage.UmbrellaStkManager")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant UMBRELLA_STK_MANAGER_STORAGE =
        0xd011775bc1b3856f5856f18e492250d014048d48314b150d415c75e06d3c4200;

    function _getUmbrellaStkManagerStorage() private pure returns (UmbrellaStkManagerStorage storage $) {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            $.slot := UMBRELLA_STK_MANAGER_STORAGE
        }
    }

    function __UmbrellaStkManager_init(
        address superAdmin,
        address umbrellaStakeTokenImpl,
        address transparentProxyFactory
    ) internal onlyInitializing {
        __UmbrellaBase_init(superAdmin);

        require(transparentProxyFactory != address(0) && umbrellaStakeTokenImpl != address(0), ZeroAddress());

        UmbrellaStkManagerStorage storage $ = _getUmbrellaStkManagerStorage();
        $.transparentProxyFactory = ITransparentProxyFactory(transparentProxyFactory);
        $.umbrellaStakeTokenImpl = umbrellaStakeTokenImpl;
        $.superAdmin = superAdmin;
    }

    // Governance's batches run one stake token call per entry of the batch it submits, and a failed check reverts the
    // whole batch, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)

    /// @inheritdoc IUmbrellaStkManager
    function createStakeTokens(
        StakeTokenSetup[] calldata stakeSetups
    ) external onlyRole(DEFAULT_ADMIN_ROLE) returns (address[] memory) {
        address[] memory stakeTokens = new address[](stakeSetups.length);

        for (uint256 i; i < stakeSetups.length; ++i) {
            stakeTokens[i] = _createStakeToken(stakeSetups[i]);
        }

        return stakeTokens;
    }

    /// @inheritdoc IUmbrellaStkManager
    function setCooldownStk(
        CooldownConfig[] calldata cooldownConfigs
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        for (uint256 i; i < cooldownConfigs.length; ++i) {
            require(_isUmbrellaStkToken(cooldownConfigs[i].umbrellaStake), InvalidStakeToken());

            IUmbrellaStakeTokenCalls(cooldownConfigs[i].umbrellaStake).setCooldown(cooldownConfigs[i].newCooldown);
        }
    }

    /// @inheritdoc IUmbrellaStkManager
    function setUnstakeWindowStk(
        UnstakeWindowConfig[] calldata unstakeWindowConfigs
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        for (uint256 i; i < unstakeWindowConfigs.length; ++i) {
            require(_isUmbrellaStkToken(unstakeWindowConfigs[i].umbrellaStake), InvalidStakeToken());

            IUmbrellaStakeTokenCalls(unstakeWindowConfigs[i].umbrellaStake)
                .setUnstakeWindow(unstakeWindowConfigs[i].newUnstakeWindow);
        }
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)

    /// @inheritdoc IUmbrellaStkManager
    function emergencyTokenTransferStk(
        address umbrellaStake,
        address erc20Token,
        address to,
        uint256 amount
    ) external onlyRole(RESCUE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        IUmbrellaStakeTokenCalls(umbrellaStake).emergencyTokenTransfer(erc20Token, to, amount);
    }

    /// @inheritdoc IUmbrellaStkManager
    function emergencyEtherTransferStk(
        address umbrellaStake,
        address to,
        uint256 amount
    ) external onlyRole(RESCUE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        IUmbrellaStakeTokenCalls(umbrellaStake).emergencyEtherTransfer(to, amount);
    }

    /// @inheritdoc IUmbrellaStkManager
    function pauseStk(
        address umbrellaStake
    ) external onlyRole(PAUSE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        IUmbrellaStakeTokenCalls(umbrellaStake).pause();
    }

    /// @inheritdoc IUmbrellaStkManager
    function unpauseStk(
        address umbrellaStake
    ) external onlyRole(PAUSE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        IUmbrellaStakeTokenCalls(umbrellaStake).unpause();
    }

    /// @inheritdoc IUmbrellaStkManager
    function predictStakeTokensAddresses(
        StakeTokenSetup[] calldata stakeSetups
    ) external view returns (address[] memory) {
        address[] memory stakeTokens = new address[](stakeSetups.length);

        for (uint256 i; i < stakeSetups.length; ++i) {
            stakeTokens[i] = _predictStakeTokenAddress(stakeSetups[i]);
        }

        return stakeTokens;
    }

    /// @inheritdoc IUmbrellaStkManager
    function getStkTokens() external view returns (address[] memory) {
        return _getUmbrellaStkManagerStorage().stakeTokens.values();
    }

    /// @inheritdoc IUmbrellaStkManager
    function isUmbrellaStkToken(
        address umbrellaStake
    ) public view returns (bool) {
        return _isUmbrellaStkToken(umbrellaStake);
    }

    /// @inheritdoc IUmbrellaStkManager
    function TRANSPARENT_PROXY_FACTORY() public view returns (ITransparentProxyFactory) {
        return _getUmbrellaStkManagerStorage().transparentProxyFactory;
    }

    /// @inheritdoc IUmbrellaStkManager
    function UMBRELLA_STAKE_TOKEN_IMPL() public view returns (address) {
        return _getUmbrellaStkManagerStorage().umbrellaStakeTokenImpl;
    }

    /// @inheritdoc IUmbrellaStkManager
    function SUPER_ADMIN() public view returns (address) {
        return _getUmbrellaStkManagerStorage().superAdmin;
    }

    // Run once per entry of governance's batch (or a view's list); a failed check reverts the whole call. The calls
    // before the event are to Avana's TransparentProxyFactory and the new stake token (through UmbrellaStakeTokenLogic),
    // inside a DEFAULT_ADMIN_ROLE call.
    // forge-lint: disable-start(calls-loop, reentrancy-events)
    function _createStakeToken(
        StakeTokenSetup calldata stakeSetup
    ) internal returns (address) {
        (address umbrellaStakeToken, string memory name, string memory symbol) = UmbrellaStakeTokenLogic.deploy(
            TRANSPARENT_PROXY_FACTORY(), UMBRELLA_STAKE_TOKEN_IMPL(), SUPER_ADMIN(), stakeSetup
        );
        // The set is keyed on the token address; adding one already listed changes nothing.
        // forge-lint: disable-next-line(unused-return)
        _getUmbrellaStkManagerStorage().stakeTokens.add(umbrellaStakeToken);

        emit UmbrellaStakeTokenCreated(umbrellaStakeToken, stakeSetup.underlying, name, symbol);

        return umbrellaStakeToken;
    }

    function _predictStakeTokenAddress(
        StakeTokenSetup calldata stakeSetup
    ) internal view returns (address) {
        return UmbrellaStakeTokenLogic.predict(
            TRANSPARENT_PROXY_FACTORY(), UMBRELLA_STAKE_TOKEN_IMPL(), SUPER_ADMIN(), stakeSetup
        );
    }

    // forge-lint: disable-end(calls-loop, reentrancy-events)

    function _isUmbrellaStkToken(
        address umbrellaStake
    ) internal view override returns (bool) {
        return _getUmbrellaStkManagerStorage().stakeTokens.contains(umbrellaStake);
    }
}
