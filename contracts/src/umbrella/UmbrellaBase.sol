// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AccessControlUpgradeable} from "@openzeppelin/contracts-upgradeable/access/AccessControlUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";

import {IUmbrellaConfigurationBase} from "./interfaces/IUmbrellaConfigurationBase.sol";

/**
 * @title UmbrellaBase
 * @notice This abstract contract provides the access control and roles of the Umbrella. It holds no tokens between
 * calls, so unlike Aave's `UmbrellaSpoke` it has no rescue of its own; stake tokens keep theirs through `UmbrellaStkManager`. It holds no storage of its own, so each version inheriting it defines its own
 * namespaced storage.
 * @author BGD labs; forked and extended by Avana Labs
 */
abstract contract UmbrellaBase is Initializable, AccessControlUpgradeable, IUmbrellaConfigurationBase {
    bytes32 public constant COVERAGE_MANAGER_ROLE = keccak256("COVERAGE_MANAGER_ROLE");
    bytes32 public constant RESCUE_GUARDIAN_ROLE = keccak256("RESCUE_GUARDIAN_ROLE");
    bytes32 public constant PAUSE_GUARDIAN_ROLE = keccak256("PAUSE_GUARDIAN_ROLE");
    /// @notice Sets offsets and schedules escrow withdrawals; separate from `DEFAULT_ADMIN_ROLE`, so routine funding
    /// does not need the role that configures slashing.
    bytes32 public constant OFFSET_MANAGER_ROLE = keccak256("OFFSET_MANAGER_ROLE");
    /// @notice Reserves the deficit a liquidation's cover pays for (`reserveDeficit`): the LiquidationModule only. Not
    /// granted at initialization.
    bytes32 public constant DEFICIT_RESERVER_ROLE = keccak256("DEFICIT_RESERVER_ROLE");

    /// @notice Notice before stakers' exposure grows: longer than the 20-day cooldown plus 2-day unstake window.
    uint256 public constant COVERAGE_NOTICE = 22 days;

    function __UmbrellaBase_init(
        address superAdmin
    ) internal onlyInitializing {
        require(superAdmin != address(0), ZeroAddress());

        __AccessControl_init();

        _grantRole(DEFAULT_ADMIN_ROLE, superAdmin);
        _grantRole(COVERAGE_MANAGER_ROLE, superAdmin);
        _grantRole(RESCUE_GUARDIAN_ROLE, superAdmin);
        _grantRole(PAUSE_GUARDIAN_ROLE, superAdmin);
        _grantRole(OFFSET_MANAGER_ROLE, superAdmin);
    }

    function _isUmbrellaStkToken(
        address stakeToken
    ) internal view virtual returns (bool);
}
