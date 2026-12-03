// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

/// @dev Hub `SpokeConfig` of aave-v4 a3ef63e (`addCap` and `drawCap` in whole tokens).
struct CoverageHubSpokeConfig {
    uint40 addCap;
    uint40 drawCap;
    uint24 riskPremiumThreshold;
    bool active;
    bool halted;
}

/// @dev `AssetInterestRateStrategy.InterestRateData` of aave-v4 a3ef63e.
struct CoverageInterestRateData {
    uint16 optimalUsageRatio;
    uint32 baseDrawnRate;
    uint32 rateGrowthBeforeOptimal;
    uint32 rateGrowthAfterOptimal;
}

/// @dev The HubConfigurator calls a test makes as the Aave DAO to list a debt asset.
interface ICoverageHubConfigurator {
    function addAssetWithDecimals(
        address hub,
        address underlying,
        uint8 decimals,
        address feeReceiver,
        uint256 liquidityFee,
        address irStrategy,
        bytes calldata irData
    ) external returns (uint256);
    function addSpoke(
        address hub,
        address spoke,
        uint256 assetId,
        CoverageHubSpokeConfig calldata config
    ) external;
    function updateSpokeActive(
        address hub,
        uint256 assetId,
        address spoke,
        bool active
    ) external;
    function updateSpokeHalted(
        address hub,
        uint256 assetId,
        address spoke,
        bool halted
    ) external;
    function updateSpokeAddCap(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 addCap
    ) external;
}
