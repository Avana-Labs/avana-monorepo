// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";

/// @title LiquidationRiskModuleMock
/// @notice Storage-backed stand-in for the RiskModule reads the LiquidationModule makes, linked as its RISK_MODULE in
/// the Liquidation{AaveCall,Remainder,Settlement,Value}.conf confs so each market, the fee settings, the debt reserves
/// and their deficit settlers are fixed during a liquidation.
/// @dev `liquidationFeeRecipient` returns one stored address for every Spoke and reserve. A liquidation asks for one
/// (Spoke, debt reserve) pair only, so this covers any recipient the RiskModule can return for it.
contract LiquidationRiskModuleMock {
    mapping(uint256 marketId => IRiskModule.Market) internal _markets;
    mapping(address spoke => mapping(uint256 reserveId => IRiskModule.DebtReserve)) internal _debtReserves;
    mapping(address spoke => mapping(uint256 reserveId => address)) internal _settlers;
    address public feeRecipient;
    uint256 public feeShareBps;

    function getMarket(
        uint256 marketId
    ) external view returns (IRiskModule.Market memory) {
        return _markets[marketId];
    }

    function liquidationFeeRecipient(
        address,
        uint256
    ) external view returns (address) {
        return feeRecipient;
    }

    function deficitSettler(
        address spoke,
        uint256 reserveId
    ) external view returns (address) {
        return _settlers[spoke][reserveId];
    }

    function getDebtReserve(
        address spoke,
        uint256 reserveId
    ) external view returns (IRiskModule.DebtReserve memory) {
        return _debtReserves[spoke][reserveId];
    }
}
