// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IRiskModule} from "../interfaces/IRiskModule.sol";

/// @title RiskModuleStorage
/// @notice The RiskModule's state: markets, Spokes, widths, debt reserves, fee, keepers and deficit settlers.
abstract contract RiskModuleStorage {
    // The variables are read and written by the contract that inherits this storage layout, not here.
    // forge-lint: disable-start(unused-state-variables)
    /// @dev Markets by ID; the ID is also the LPVault market ID.
    mapping(uint256 marketId => IRiskModule.Market) internal _markets;
    /// @dev The latest pair of markets of each pool.
    mapping(bytes32 pool => IRiskModule.PoolMarkets) internal _poolMarkets;
    /// @dev Registered CDP Spokes.
    mapping(address spoke => IRiskModule.SpokeConfig) internal _spokes;
    /// @dev Default Custom range width per Spoke kind.
    mapping(IRiskModule.SpokeKind kind => IRiskModule.Width) internal _widths;
    /// @dev Registered debt reserves.
    mapping(address spoke => mapping(uint256 reserveId => IRiskModule.DebtReserve)) internal _debtReserves;
    /// @dev Keeper membership and list.
    mapping(address account => bool) internal _isKeeper;
    address[] internal _keepers;
    /// @dev The next market ID `listPool` assigns; starts at 1.
    uint256 internal _nextMarketId = 1;
    uint16 internal _feeShareBps;
    address internal _feeRecipient;
    mapping(address spoke => mapping(uint256 debtReserveId => address)) internal _liquidationFeeRecipients;
    mapping(address spoke => mapping(uint256 debtReserveId => address)) internal _deficitSettlers;
    /// @dev Debt reserves with a deficit settler whose fee goes to the default recipient: while any exists, the default
    /// recipient cannot be cleared.
    uint256 internal _settledOnDefaultRecipient;
    // forge-lint: disable-end(unused-state-variables)
}
