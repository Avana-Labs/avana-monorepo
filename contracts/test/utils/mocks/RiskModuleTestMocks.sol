// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {ILPVault} from "../../../src/interfaces/ILPVault.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice The LPVault's `listMarket` and `getMarket` for one pool of chosen tokens and spacing.
contract RiskTestVault {
    address public immutable token0;
    address public immutable token1;
    int24 public spacing;
    mapping(uint256 => ILPVault.Market) internal _markets;

    function setSpacing(
        int24 spacing_
    ) external {
        spacing = spacing_;
    }

    function tickSpacing(
        bytes32
    ) external view returns (int24) {
        return spacing;
    }

    constructor(
        address t0,
        address t1,
        int24 spacing_
    ) {
        (token0, token1, spacing) = (t0, t1, spacing_);
    }

    function listMarket(
        uint256 marketId,
        bytes32 pool,
        int24 bandLower,
        int24 bandUpper
    ) external {
        if (_markets[marketId].pool != bytes32(0)) revert ILPVault.InvalidMarketId(marketId);
        if (bandLower >= bandUpper || bandLower % spacing != 0 || bandUpper % spacing != 0) {
            revert ILPVault.InvalidBand(bandLower, bandUpper);
        }
        _markets[marketId] = ILPVault.Market(pool, token0, token1, bandLower, bandUpper, 0);
    }

    function getMarket(
        uint256 marketId
    ) external view returns (ILPVault.Market memory) {
        return _markets[marketId];
    }
}

/// @notice A Hub with settable asset IDs and Spoke draw caps.
contract RiskTestHub {
    uint40 public constant MAX_ALLOWED_SPOKE_CAP = type(uint40).max;
    mapping(address => uint256) internal _assetId;
    mapping(address => bool) internal _listed;
    mapping(uint256 => mapping(address => uint40)) internal _drawCap;
    mapping(uint256 => mapping(address => bool)) internal _inactive;
    mapping(uint256 => address[]) internal _spokes;
    mapping(uint256 => mapping(address => bool)) internal _spokeSeen;

    function setAsset(
        address underlying,
        uint256 assetId
    ) external {
        (_assetId[underlying], _listed[underlying]) = (assetId, true);
    }

    function setDrawCap(
        uint256 assetId,
        address spoke,
        uint40 cap
    ) external {
        _drawCap[assetId][spoke] = cap;
        if (_spokeSeen[assetId][spoke]) return;
        _spokeSeen[assetId][spoke] = true;
        _spokes[assetId].push(spoke);
    }

    function getSpokeCount(
        uint256 assetId
    ) external view returns (uint256) {
        return _spokes[assetId].length;
    }

    function getSpokeAddress(
        uint256 assetId,
        uint256 index
    ) external view returns (address) {
        return _spokes[assetId][index];
    }

    function getAssetId(
        address underlying
    ) external view returns (uint256) {
        require(_listed[underlying], "not listed");
        return _assetId[underlying];
    }

    function getSpokeConfig(
        uint256 assetId,
        address spoke
    ) external view returns (IAaveV4Hub.SpokeConfig memory c) {
        c.drawCap = _drawCap[assetId][spoke];
        c.active = !_inactive[assetId][spoke];
    }

    function setSpokeActive(
        uint256 assetId,
        address spoke,
        bool active
    ) external {
        _inactive[assetId][spoke] = !active;
    }
}

/// @notice A Spoke with settable reserves, configs and oracle.
contract RiskTestSpoke {
    address public ORACLE;
    mapping(uint256 => IAaveV4Spoke.Reserve) internal _reserves;
    mapping(uint256 => IAaveV4Spoke.ReserveConfig) internal _configs;
    mapping(uint256 => IAaveV4Spoke.DynamicReserveConfig) internal _dynamic;
    mapping(address => mapping(uint256 => uint256)) internal _ids;
    mapping(address => mapping(uint256 => bool)) internal _has;
    IAaveV4Spoke.LiquidationConfig internal _liquidation;
    /// @dev When set, `getReserve` reverts for an unlisted id, as Aave V4's Spoke does (`SpokeUtils.get`).
    bool public strictReserves;

    error ReserveNotListed();

    function setStrictReserves(
        bool on
    ) external {
        strictReserves = on;
    }

    function setOracle(
        address oracle
    ) external {
        ORACLE = oracle;
    }

    function setReserve(
        uint256 reserveId,
        address underlying,
        address hub,
        uint16 assetId
    ) external {
        _reserves[reserveId].underlying = underlying;
        _reserves[reserveId].hub = hub;
        _reserves[reserveId].assetId = assetId;
        // As Aave's addReserve does: the decimals of the underlying (none for an address without code).
        if (underlying.code.length != 0) {
            try IERC20Metadata(underlying).decimals() returns (uint8 d) {
                _reserves[reserveId].decimals = d;
            } catch {}
        }
        _ids[hub][assetId] = reserveId;
        _has[hub][assetId] = true;
    }

    function setReserveDecimals(
        uint256 reserveId,
        uint8 decimals
    ) external {
        _reserves[reserveId].decimals = decimals;
    }

    function setReceiveShares(
        uint256 reserveId,
        bool on
    ) external {
        _configs[reserveId].receiveSharesEnabled = on;
    }

    function setDynamic(
        uint256 reserveId,
        uint16 collateralFactor,
        uint16 liquidationFee
    ) external {
        _dynamic[reserveId] = IAaveV4Spoke.DynamicReserveConfig(collateralFactor, 10_500, liquidationFee);
    }

    function setBonus(
        uint256 reserveId,
        uint32 maxLiquidationBonus
    ) external {
        _dynamic[reserveId].maxLiquidationBonus = maxLiquidationBonus;
    }

    function setLiquidationConfig(
        IAaveV4Spoke.LiquidationConfig calldata config
    ) external {
        _liquidation = config;
    }

    function getLiquidationConfig() external view returns (IAaveV4Spoke.LiquidationConfig memory) {
        return _liquidation;
    }

    function getReserve(
        uint256 reserveId
    ) external view returns (IAaveV4Spoke.Reserve memory) {
        if (strictReserves && _reserves[reserveId].hub == address(0)) revert ReserveNotListed();
        return _reserves[reserveId];
    }

    function getReserveConfig(
        uint256 reserveId
    ) external view returns (IAaveV4Spoke.ReserveConfig memory) {
        return _configs[reserveId];
    }

    function getDynamicReserveConfig(
        uint256 reserveId,
        uint32
    ) external view returns (IAaveV4Spoke.DynamicReserveConfig memory) {
        return _dynamic[reserveId];
    }

    function getReserveId(
        address hub,
        uint256 assetId
    ) external view returns (uint256) {
        require(_has[hub][assetId], "no reserve");
        return _ids[hub][assetId];
    }
}

/// @notice The Spoke oracle's `getReserveSource`.
contract RiskTestAaveOracle {
    mapping(uint256 => address) public getReserveSource;

    function setSource(
        uint256 reserveId,
        address source
    ) external {
        getReserveSource[reserveId] = source;
    }
}

/// @notice A First-Loss Reserve with a settable funded balance.
contract RiskTestFirstLossReserve {
    address public immutable ASSET;
    address public immutable HUB;
    address public FIRST_LOSS_LAYER;
    uint256 public fundedBalance;
    mapping(address => bool) public isAllowedSpoke;

    constructor(
        address asset,
        address hub
    ) {
        (ASSET, HUB) = (asset, hub);
    }

    function setAllowed(
        address spoke,
        bool allowed
    ) external {
        isAllowedSpoke[spoke] = allowed;
    }

    function setFirstLossLayer(
        address layer
    ) external {
        FIRST_LOSS_LAYER = layer;
    }

    function setFunded(
        uint256 amount
    ) external {
        fundedBalance = amount;
    }
}
