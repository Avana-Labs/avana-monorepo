// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import {
    ITransparentProxyFactory
} from "solidity-utils/contracts/transparent-proxy/interfaces/ITransparentProxyFactory.sol";

import {IUmbrellaStkManager} from "./interfaces/IUmbrellaStkManager.sol";

import {UmbrellaBase} from "./UmbrellaBase.sol";

import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";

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

            UmbrellaStakeToken(cooldownConfigs[i].umbrellaStake).setCooldown(cooldownConfigs[i].newCooldown);
        }
    }

    /// @inheritdoc IUmbrellaStkManager
    function setUnstakeWindowStk(
        UnstakeWindowConfig[] calldata unstakeWindowConfigs
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        for (uint256 i; i < unstakeWindowConfigs.length; ++i) {
            require(_isUmbrellaStkToken(unstakeWindowConfigs[i].umbrellaStake), InvalidStakeToken());

            UmbrellaStakeToken(unstakeWindowConfigs[i].umbrellaStake)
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

        UmbrellaStakeToken(umbrellaStake).emergencyTokenTransfer(erc20Token, to, amount);
    }

    /// @inheritdoc IUmbrellaStkManager
    function emergencyEtherTransferStk(
        address umbrellaStake,
        address to,
        uint256 amount
    ) external onlyRole(RESCUE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        UmbrellaStakeToken(umbrellaStake).emergencyEtherTransfer(to, amount);
    }

    /// @inheritdoc IUmbrellaStkManager
    function pauseStk(
        address umbrellaStake
    ) external onlyRole(PAUSE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        UmbrellaStakeToken(umbrellaStake).pause();
    }

    /// @inheritdoc IUmbrellaStkManager
    function unpauseStk(
        address umbrellaStake
    ) external onlyRole(PAUSE_GUARDIAN_ROLE) {
        require(_isUmbrellaStkToken(umbrellaStake), InvalidStakeToken());

        UmbrellaStakeToken(umbrellaStake).unpause();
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
    // before the event are to Avana's TransparentProxyFactory and the new stake token, inside a DEFAULT_ADMIN_ROLE call.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop, reentrancy-events)
    function _createStakeToken(
        StakeTokenSetup calldata stakeSetup
    ) internal returns (address) {
        require(stakeSetup.underlying != address(0), ZeroAddress());

        (string memory name, string memory symbol) = _getStakeNameAndSymbol(stakeSetup.underlying, stakeSetup.suffix);

        bytes memory creationData =
            _getCreationData(stakeSetup.underlying, name, symbol, stakeSetup.cooldown, stakeSetup.unstakeWindow);

        address umbrellaStakeToken = TRANSPARENT_PROXY_FACTORY()
            .predictCreateDeterministic(UMBRELLA_STAKE_TOKEN_IMPL(), SUPER_ADMIN(), creationData, "");

        if (umbrellaStakeToken.code.length == 0) {
            // name and symbol inside creation data is considered as unique, so using different salts is excess
            // if for some reason we want to create different tokens with the same name and symbol, then we can use different `cooldown` and `unstakeWindow`
            // The address was predicted just above; the returned one is the same.
            // forge-lint: disable-start(unused-return)
            TRANSPARENT_PROXY_FACTORY()
                .createDeterministic(UMBRELLA_STAKE_TOKEN_IMPL(), SUPER_ADMIN(), creationData, "");
            // forge-lint: disable-end(unused-return)
        }

        _getUmbrellaStkManagerStorage().stakeTokens.add(umbrellaStakeToken);

        emit UmbrellaStakeTokenCreated(umbrellaStakeToken, stakeSetup.underlying, name, symbol);

        return umbrellaStakeToken;
    }

    function _predictStakeTokenAddress(
        StakeTokenSetup calldata stakeSetup
    ) internal view returns (address) {
        require(stakeSetup.underlying != address(0), ZeroAddress());

        (string memory name, string memory symbol) = _getStakeNameAndSymbol(stakeSetup.underlying, stakeSetup.suffix);

        bytes memory creationData =
            _getCreationData(stakeSetup.underlying, name, symbol, stakeSetup.cooldown, stakeSetup.unstakeWindow);

        return TRANSPARENT_PROXY_FACTORY()
            .predictCreateDeterministic(UMBRELLA_STAKE_TOKEN_IMPL(), SUPER_ADMIN(), creationData, "");
    }

    function _getStakeNameAndSymbol(
        address underlying,
        string calldata suffix
    ) internal view returns (string memory, string memory) {
        bool isSuffixNotEmpty = bytes(suffix).length > 0;

        // `Umbrella Stake + name + suffix` or `Umbrella Stake + name`
        string memory name = string.concat(
            "Umbrella Stake ", IERC20Metadata(underlying).name(), isSuffixNotEmpty ? string.concat(" ", suffix) : ""
        );

        // `stk+symbol+.+suffix` or `stk+symbol`
        string memory symbol = string.concat(
            "stk", IERC20Metadata(underlying).symbol(), isSuffixNotEmpty ? string.concat(".", suffix) : ""
        );

        return (name, symbol);
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop, reentrancy-events)

    function _getCreationData(
        address underlying,
        string memory name,
        string memory symbol,
        uint256 cooldown,
        uint256 unstakeWindow
    ) internal view returns (bytes memory) {
        return abi.encodeCall(
            UmbrellaStakeToken.initialize, (IERC20(underlying), name, symbol, address(this), cooldown, unstakeWindow)
        );
    }

    function _isUmbrellaStkToken(
        address umbrellaStake
    ) internal view override returns (bool) {
        return _getUmbrellaStkManagerStorage().stakeTokens.contains(umbrellaStake);
    }
}
