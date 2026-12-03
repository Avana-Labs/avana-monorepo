// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {ILPOracle} from "../interfaces/ILPOracle.sol";
import {ILPVault} from "../interfaces/ILPVault.sol";
import {IRiskModule} from "../interfaces/IRiskModule.sol";
import {IVaultToken} from "../interfaces/IVaultToken.sol";
import {AaveReservePrice} from "./AaveReservePrice.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @title AaveConfigLogic
/// @notice The reads the RiskModule makes of Aave: the listing price and the activation check.
/// @dev View only; every revert names its reason.
library AaveConfigLogic {
    /// @notice A token's 8-decimal USD price as Aave V4 serves it: reserve `reserveId` of `referenceSpoke`, which must be
    /// `token` with `tokenDecimals` decimals, through the Spoke's 8-decimal `AaveOracle`; the same read as the LPOracle.
    /// @dev Reverts `InvalidPriceReserve`, or with Aave's own error when the source answers 0 or below.
    function tokenPrice(
        address referenceSpoke,
        uint256 reserveId,
        address token,
        uint8 tokenDecimals
    ) internal view returns (uint256 price) {
        address oracle = AaveReservePrice.oracleOf(referenceSpoke, reserveId, token, tokenDecimals);
        if (oracle == address(0)) revert IRiskModule.InvalidPriceReserve(reserveId);
        bool inBound;
        (price, inBound) = AaveReservePrice.read(oracle, reserveId);
        if (!inBound) revert IRiskModule.InvalidPriceReserve(reserveId);
    }

    /// @notice Checks a market's Aave reserve and LPOracle; returns the reserve ID.
    /// @dev Reverts `ActivationCheckFailed(marketId, reason)` on the first failure.
    function checkActivation(
        uint256 marketId,
        IRiskModule.Market memory m,
        address hub,
        address referenceSpoke,
        address lpOracle,
        address lpVault
    ) internal view returns (uint256 reserveId) {
        ILPOracle o = ILPOracle(lpOracle);
        if (lpOracle.code.length == 0) _fail(marketId, "oracle");
        (uint256 r0, uint256 r1) = o.reserveIds();
        if (
            o.lpVault() != lpVault || o.marketId() != marketId || o.unitDecimals() != m.unitDecimals
                || o.referenceSpoke() != referenceSpoke || r0 != m.priceReserveId0 || r1 != m.priceReserveId1
        ) _fail(marketId, "oracle");
        uint256 assetId;
        try IAaveV4Hub(hub).getAssetId(m.vaultToken) returns (uint256 a) {
            assetId = a;
        } catch {
            _fail(marketId, "hubAsset");
        }
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        // Set in the try branch; the catch branch reverts.
        // forge-lint: disable-next-line(uninitialized-local)
        try spoke.getReserveId(hub, assetId) returns (uint256 id) {
            reserveId = id;
        } catch {
            _fail(marketId, "reserve");
        }
        m.reserveId = reserveId;
        m.lpOracle = lpOracle;
        checkCollateralConfig(marketId, m, hub, referenceSpoke);
    }

    /// @notice Rechecks the listed collateral configuration before a market can take on more debt.
    function checkCollateralConfig(
        uint256 marketId,
        IRiskModule.Market memory m,
        address hub,
        address referenceSpoke
    ) internal view {
        IAaveV4Spoke spoke = IAaveV4Spoke(m.spoke);
        IAaveV4Spoke.Reserve memory r = spoke.getReserve(m.reserveId);
        _checkReserve(marketId, m, r, hub);
        if (IAaveV4Hub(hub).getSpokeConfig(r.assetId, m.spoke).drawCap != 0) _fail(marketId, "drawCap");
        if (spoke.getReserveConfig(m.reserveId).receiveSharesEnabled) _fail(marketId, "receiveShares");
        IAaveV4Spoke.DynamicReserveConfig memory dc = spoke.getDynamicReserveConfig(m.reserveId, r.dynamicConfigKey);
        if (dc.liquidationFee != 0) _fail(marketId, "liquidationFee");
        if (dc.collateralFactor != m.ltvBps) _fail(marketId, "ltv");
        _checkLiquidationSettings(marketId, m, spoke, referenceSpoke, dc.maxLiquidationBonus);
        if (IAaveV4Oracle(spoke.ORACLE()).getReserveSource(m.reserveId) != m.lpOracle) _fail(marketId, "priceSource");
    }

    /// @notice Refuses collateral removal that would leave issued vault tokens without LP credit.
    function checkBacking(
        address vault,
        uint256 marketId,
        address vaultToken
    ) internal view {
        uint256 issued = IVaultToken(vaultToken).totalSupply();
        uint256 credit = ILPVault(vault).getMarket(marketId).totalCredit;
        if (issued > credit) revert IVaultToken.UnbackedSupply(marketId, issued, credit);
    }

    /// @notice The higher of the two tokens' `maxLiquidationBonus` on the reference Spoke, at each reserve's current
    /// dynamic config: the bonus an LP market copies, so a liquidation of the LP pays at least what Aave pays for
    /// either token it may end up holding.
    function maxTokenBonus(
        address referenceSpoke,
        uint256 reserveId0,
        uint256 reserveId1
    ) internal view returns (uint32) {
        uint32 b0 = _bonus(IAaveV4Spoke(referenceSpoke), reserveId0);
        uint32 b1 = _bonus(IAaveV4Spoke(referenceSpoke), reserveId1);
        return b0 > b1 ? b0 : b1;
    }

    /// @dev The settings copied from the reference Spoke: the reserve's max bonus is the higher token's, and the CDP Spoke's
    /// liquidation config is the reference Spoke's.
    function _checkLiquidationSettings(
        uint256 marketId,
        IRiskModule.Market memory m,
        IAaveV4Spoke spoke,
        address referenceSpoke,
        uint32 maxLiquidationBonus
    ) private view {
        if (maxLiquidationBonus != maxTokenBonus(referenceSpoke, m.priceReserveId0, m.priceReserveId1)) {
            _fail(marketId, "liquidationBonus");
        }
        if (!_sameLiquidationConfig(spoke.getLiquidationConfig(), IAaveV4Spoke(referenceSpoke).getLiquidationConfig()))
        {
            _fail(marketId, "liquidationConfig");
        }
    }

    function _bonus(
        IAaveV4Spoke spoke,
        uint256 reserveId
    ) private view returns (uint32) {
        return
            spoke.getDynamicReserveConfig(reserveId, spoke.getReserve(reserveId).dynamicConfigKey).maxLiquidationBonus;
    }

    function _sameLiquidationConfig(
        IAaveV4Spoke.LiquidationConfig memory a,
        IAaveV4Spoke.LiquidationConfig memory b
    ) private pure returns (bool) {
        return a.targetHealthFactor == b.targetHealthFactor && a.healthFactorForMaxBonus == b.healthFactorForMaxBonus
            && a.liquidationBonusFactor == b.liquidationBonusFactor;
    }

    /// @dev The reserve is the vault token on `hub`, booked at the vault token's decimals: Aave values each unit at the
    /// decimals recorded when the asset was added, so a slip there (6 for 18) would value every unit 10^12 times off.
    function _checkReserve(
        uint256 marketId,
        IRiskModule.Market memory m,
        IAaveV4Spoke.Reserve memory r,
        address hub
    ) private view {
        if (r.underlying != m.vaultToken || r.hub != hub) _fail(marketId, "reserve");
        if (r.decimals != IERC20Metadata(m.vaultToken).decimals()) _fail(marketId, "decimals");
    }

    function _fail(
        uint256 marketId,
        bytes32 reason
    ) private pure {
        revert IRiskModule.ActivationCheckFailed(marketId, reason);
    }
}
