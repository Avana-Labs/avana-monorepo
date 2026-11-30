// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "./dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Spoke} from "./dependencies/aave/IAaveV4Spoke.sol";
import {IDeficitSettler} from "./interfaces/IDeficitSettler.sol";
import {IFirstLossReserve} from "./interfaces/IFirstLossReserve.sol";
import {ILPVault} from "./interfaces/ILPVault.sol";
import {IRiskModule} from "./interfaces/IRiskModule.sol";
import {IVaultToken} from "./interfaces/IVaultToken.sol";
import {AaveConfigLogic} from "./libraries/AaveConfigLogic.sol";
import {BandMath} from "./libraries/BandMath.sol";
import {ClTickMath} from "./libraries/ClTickMath.sol";
import {FloorCreditMath} from "./libraries/FloorCreditMath.sol";
import {LPPriceMath} from "./libraries/LPPriceMath.sol";
import {RiskModuleStorage} from "./libraries/RiskModuleStorage.sol";
import {AccessManaged} from "@openzeppelin/contracts/access/manager/AccessManaged.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @title RiskModule
/// @notice Avana's rules on one chain: pool listings as two band markets, the Aave check at activation, eligibility
/// and floor credit, debt approval, liquidation fee routing and the keeper registry.
/// @dev Not upgradeable; the AccessManager restricts every setter. It holds the LPVault role for `listMarket`. The
/// vault tokens are deployed outside (their market IDs are known before listing) and checked at activation: embedding
/// the VaultToken creation code would take this contract past EIP-170.
contract RiskModule is AccessManaged, RiskModuleStorage, IRiskModule {
    uint256 internal constant _BPS = 10_000;
    /// @dev Widest width side: the whole tick range.
    // 2 · MAX_TICK = 1,774,544, a positive constant below 2^24.
    // forge-lint: disable-next-line(unsafe-typecast)
    uint24 internal constant _MAX_WIDTH = uint24(uint256(int256(2 * ClTickMath.MAX_TICK)));

    /// @inheritdoc IRiskModule
    int24 public constant override MIN_BAND_SPACINGS = BandMath.MIN_BAND_SPACINGS;
    /// @inheritdoc IRiskModule
    uint256 public constant override MAX_KEEPERS = 16;
    /// @inheritdoc IRiskModule
    uint256 public constant override MAX_FEE_SHARE_BPS = 5000;

    /// @inheritdoc IRiskModule
    address public immutable override LP_VAULT;
    /// @inheritdoc IRiskModule
    address public immutable override LIQUIDATION_MODULE;

    /// @dev The listing price: both tokens' 8-decimal USD prices and decimals, and their fair square-root price.
    struct ListingPrice {
        uint256 p0;
        uint256 p1;
        uint8 d0;
        uint8 d1;
        uint160 sqrtPriceX96;
    }

    /// @dev Sets the default widths: Stable ±1%, Correlated ±5%, Volatile 0.345x to 2.898x of the listing price.
    /// Reverts `InvalidAddress` for a zero argument.
    constructor(
        address authority,
        address lpVault,
        address liquidationModule
    ) AccessManaged(authority) {
        if (authority == address(0) || lpVault == address(0) || liquidationModule == address(0)) {
            revert InvalidAddress(address(0));
        }
        LP_VAULT = lpVault;
        LIQUIDATION_MODULE = liquidationModule;
        _setWidth(SpokeKind.Stable, Width({below: 101, above: 100}));
        _setWidth(SpokeKind.Correlated, Width({below: 513, above: 488}));
        _setWidth(SpokeKind.Volatile, Width({below: 10_643, above: 10_641}));
    }

    /// @inheritdoc IRiskModule
    function registerSpoke(
        address spoke,
        address hub,
        SpokeKind kind,
        address referenceSpoke
    ) external override restricted {
        if (spoke == address(0) || hub == address(0) || referenceSpoke == address(0)) {
            revert InvalidAddress(address(0));
        }
        SpokeConfig memory recorded = _spokes[spoke];
        if (
            kind == SpokeKind.None
                || (recorded.hub != address(0) && (recorded.hub != hub || recorded.referenceSpoke != referenceSpoke))
        ) revert InvalidSpoke(spoke);
        _spokes[spoke] = SpokeConfig({hub: hub, kind: kind, referenceSpoke: referenceSpoke});
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit SpokeRegistered(spoke, hub, kind, referenceSpoke);
    }

    /// @inheritdoc IRiskModule
    function setSpokeWidth(
        SpokeKind kind,
        Width calldata width
    ) external override restricted {
        if (kind == SpokeKind.None) revert InvalidSpoke(address(0));
        _setWidth(kind, width);
    }

    /// @inheritdoc IRiskModule
    function listPool(
        ListPoolParams calldata p
    ) external override restricted returns (uint256 fullRange, uint256 customRange) {
        SpokeConfig memory sc = _spokes[p.spoke];
        if (sc.kind == SpokeKind.None) revert SpokeNotRegistered(p.spoke);
        if (p.ltvBps == 0 || p.ltvBps >= _BPS) revert InvalidLtv(p.ltvBps);
        int24[4] memory b = _bands(p, sc.kind);

        // Full range does not drift. A re-listing adds a Custom range market and leaves the route on the old one until
        // that market is activated, so pledges are not pointed at an inactive id.
        fullRange = _poolMarkets[p.pool].fullRange;
        bool first = fullRange == 0;
        if (first) {
            fullRange = _nextMarketId++;
            ILPVault(LP_VAULT).listMarket(fullRange, p.pool, b[0], b[1]);
        }
        customRange = _nextMarketId++;
        ILPVault(LP_VAULT).listMarket(customRange, p.pool, b[2], b[3]);
        ListingPrice memory px = _listingPrice(p, sc.referenceSpoke, customRange);
        int24 tick = ClTickMath.getTickAtSqrtPrice(px.sqrtPriceX96);
        if (tick < b[2] || tick >= b[3]) revert PriceOutsideBand(tick, b[2], b[3]);
        if (first) {
            _listMarket(fullRange, MarketKind.FullRange, b[0], b[1], p, px);
            // A first listing has no positions yet; a re-listing keeps this pointer until `activateMarket`.
            _poolMarkets[p.pool] = PoolMarkets({fullRange: fullRange, customRange: customRange});
        }
        _listMarket(customRange, MarketKind.CustomRange, b[2], b[3], p, px);
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PoolListed(p.pool, p.spoke, fullRange, customRange, p.listingTick, p.ltvBps);
    }

    /// @inheritdoc IRiskModule
    function activateMarket(
        uint256 marketId,
        address vaultToken,
        address lpOracle
    ) external override restricted {
        Market storage m = _listed(marketId);
        if (m.active) revert MarketAlreadyActive(marketId);
        address hub = _spokes[m.spoke].hub;
        IVaultToken t = IVaultToken(vaultToken);
        if (
            vaultToken.code.length == 0 || t.marketId() != marketId || t.hub() != hub
                || t.liquidationModule() != LIQUIDATION_MODULE || t.decimals() != m.unitDecimals
                || AccessManaged(vaultToken).authority() != authority()
        ) revert ActivationCheckFailed(marketId, "vaultToken");
        m.vaultToken = vaultToken;
        uint256 reserveId =
            AaveConfigLogic.checkActivation(marketId, m, hub, _spokes[m.spoke].referenceSpoke, lpOracle, LP_VAULT);
        m.lpOracle = lpOracle;
        m.reserveId = reserveId;
        m.active = true;
        PoolMarkets storage pm = _poolMarkets[m.pool];
        if (m.kind == MarketKind.FullRange) pm.fullRange = marketId;
        else if (marketId > pm.customRange) pm.customRange = marketId;
        emit MarketActivated(marketId, vaultToken, reserveId, lpOracle);
    }

    /// @inheritdoc IRiskModule
    function setDebtReserve(
        address spoke,
        uint256 reserveId,
        address firstLossReserve
    ) external override restricted {
        if (_spokes[spoke].kind == SpokeKind.None) revert SpokeNotRegistered(spoke);
        if (_debtReserves[spoke][reserveId].hub != address(0)) revert DebtReserveExists(spoke, reserveId);
        IAaveV4Spoke.Reserve memory r = IAaveV4Spoke(spoke).getReserve(reserveId);
        if (r.hub == address(0) || r.underlying == address(0)) revert DebtReserveNotListed(spoke, reserveId);
        address recorded = _firstLossReserveOf[r.hub][r.underlying];
        if (
            firstLossReserve != address(0)
                && ((recorded != address(0) && recorded != firstLossReserve)
                    || IFirstLossReserve(firstLossReserve).ASSET() != r.underlying
                    || IFirstLossReserve(firstLossReserve).HUB() != r.hub
                    || IFirstLossReserve(firstLossReserve).FIRST_LOSS_LAYER() != address(0)
                    || !IFirstLossReserve(firstLossReserve).isAllowedSpoke(spoke))
        ) revert InvalidFirstLossReserve(firstLossReserve);
        address[] storage spokes = _coverageSpokes[r.hub][r.underlying];
        if (_indexOf(spokes, spoke) != type(uint256).max) revert DebtReserveExists(spoke, reserveId);
        spokes.push(spoke);
        if (firstLossReserve != address(0)) _firstLossReserveOf[r.hub][r.underlying] = firstLossReserve;
        _debtReserves[spoke][reserveId] =
            DebtReserve({hub: r.hub, asset: r.underlying, assetId: r.assetId, firstLossReserve: firstLossReserve});
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit DebtReserveSet(spoke, reserveId, r.hub, r.underlying, firstLossReserve);
    }

    /// @inheritdoc IRiskModule
    function removeDebtReserve(
        address spoke,
        uint256 reserveId
    ) external override restricted {
        DebtReserve memory d = _debtReserves[spoke][reserveId];
        if (d.hub == address(0)) revert DebtReserveNotListed(spoke, reserveId);
        address[] storage spokes = _coverageSpokes[d.hub][d.asset];
        uint256 i = _indexOf(spokes, spoke);
        spokes[i] = spokes[spokes.length - 1];
        spokes.pop();
        delete _debtReserves[spoke][reserveId];
        // The pair can take a new reserve once nothing here still draws on the old one.
        if (spokes.length == 0) delete _firstLossReserveOf[d.hub][d.asset];
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit DebtReserveRemoved(spoke, reserveId);
    }

    /// @inheritdoc IRiskModule
    function setCoverageRatio(
        uint256 ratioBps
    ) external override restricted {
        if (ratioBps > _BPS) revert InvalidCoverageRatio(ratioBps);
        // At most 10,000.
        // forge-lint: disable-next-line(unsafe-typecast)
        _coverageRatioBps = uint16(ratioBps);
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CoverageRatioSet(ratioBps);
    }

    /// @inheritdoc IRiskModule
    function setFee(
        uint256 shareBps,
        address recipient
    ) external override restricted {
        // A zero recipient is the off switch, and only with a zero share: a share with nowhere to pay it is refused.
        if (shareBps > MAX_FEE_SHARE_BPS || (recipient == address(0) && shareBps != 0)) {
            revert InvalidFee(shareBps, recipient);
        }
        // At most 5,000.
        // forge-lint: disable-next-line(unsafe-typecast)
        _feeShareBps = uint16(shareBps);
        _feeRecipient = recipient;
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit FeeSet(shareBps, recipient);
    }

    /// @inheritdoc IRiskModule
    function setLiquidationFeeRecipient(
        address spoke,
        uint256 reserveId,
        address recipient
    ) external override restricted {
        if (_spokes[spoke].kind == SpokeKind.None) revert SpokeNotRegistered(spoke);
        _liquidationFeeRecipients[spoke][reserveId] = recipient;
        emit LiquidationFeeRecipientSet(spoke, reserveId, recipient);
    }

    /// @inheritdoc IRiskModule
    function setDeficitSettler(
        address spoke,
        uint256 reserveId,
        address settler
    ) external override restricted {
        DebtReserve memory d = _debtReserves[spoke][reserveId];
        if (d.hub == address(0)) revert DebtReserveNotListed(spoke, reserveId);
        if (settler != address(0) && !IDeficitSettler(settler).isSpokeCovered(d.hub, d.assetId, spoke)) {
            revert InvalidDeficitSettler(settler);
        }
        _deficitSettlers[spoke][reserveId] = settler;
        // Restricted to a governance role: the call before this event is a read of the named Umbrella.
        // forge-lint: disable-next-line(reentrancy-events)
        emit DeficitSettlerSet(spoke, reserveId, settler);
    }

    /// @inheritdoc IRiskModule
    function addKeeper(
        address keeper
    ) external override restricted {
        if (keeper == address(0) || _isKeeper[keeper]) revert InvalidKeeper(keeper);
        if (_keepers.length >= MAX_KEEPERS) revert TooManyKeepers();
        _isKeeper[keeper] = true;
        _keepers.push(keeper);
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit KeeperAdded(keeper);
    }

    /// @inheritdoc IRiskModule
    function removeKeeper(
        address keeper
    ) external override restricted {
        if (!_isKeeper[keeper]) revert InvalidKeeper(keeper);
        uint256 i = _indexOf(_keepers, keeper);
        _keepers[i] = _keepers[_keepers.length - 1];
        _keepers.pop();
        delete _isKeeper[keeper];
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit KeeperRemoved(keeper);
    }

    /// @inheritdoc IRiskModule
    function checkBorrow(
        address spoke,
        uint256 reserveId
    ) external view override {
        DebtReserve memory d = _debtReserves[spoke][reserveId];
        if (d.hub == address(0)) revert DebtReserveNotListed(spoke, reserveId);
        if (_keepers.length == 0) revert NoActiveKeeper();
    }

    /// @inheritdoc IRiskModule
    function checkCollateralConfig(
        uint256 marketId
    ) external view override {
        Market memory m = _markets[marketId];
        if (!m.active) revert ActivationCheckFailed(marketId, "inactive");
        SpokeConfig storage config = _spokes[m.spoke];
        AaveConfigLogic.checkCollateralConfig(marketId, m, config.hub, config.referenceSpoke);
    }

    /// @inheritdoc IRiskModule
    function routeOf(
        bytes32 pool,
        int24 tickLower,
        int24 tickUpper
    ) external view override returns (uint256 marketId) {
        PoolMarkets memory pm = _poolMarkets[pool];
        if (pm.fullRange == 0) return 0;
        Market storage f = _markets[pm.fullRange];
        if (tickLower == f.bandLower && tickUpper == f.bandUpper) return pm.fullRange;
        if (_inside(_markets[pm.customRange], tickLower, tickUpper)) return pm.customRange;
    }

    /// @inheritdoc IRiskModule
    function isEligible(
        uint256 marketId,
        int24 tickLower,
        int24 tickUpper
    ) external view override returns (bool) {
        return _inside(_listed(marketId), tickLower, tickUpper);
    }

    /// @inheritdoc IRiskModule
    function creditOf(
        uint256 marketId,
        int24 tickLower,
        int24 tickUpper,
        uint128 liquidity
    ) external view override returns (uint128) {
        Market storage m = _listed(marketId);
        return FloorCreditMath.credit(tickLower, tickUpper, m.bandLower, m.bandUpper, liquidity);
    }

    /// @inheritdoc IRiskModule
    function coverage(
        address hub,
        address asset
    ) external view override returns (uint256 drawCapSum, uint256 required, uint256 funded) {
        return _coverage(hub, asset);
    }

    /// @inheritdoc IRiskModule
    function getMarket(
        uint256 marketId
    ) external view override returns (Market memory) {
        return _markets[marketId];
    }

    /// @inheritdoc IRiskModule
    function marketsOf(
        bytes32 pool
    ) external view override returns (PoolMarkets memory) {
        return _poolMarkets[pool];
    }

    /// @inheritdoc IRiskModule
    function getSpoke(
        address spoke
    ) external view override returns (SpokeConfig memory) {
        return _spokes[spoke];
    }

    /// @inheritdoc IRiskModule
    function spokeWidth(
        SpokeKind kind
    ) external view override returns (Width memory) {
        return _widths[kind];
    }

    /// @inheritdoc IRiskModule
    function getDebtReserve(
        address spoke,
        uint256 reserveId
    ) external view override returns (DebtReserve memory) {
        return _debtReserves[spoke][reserveId];
    }

    /// @inheritdoc IRiskModule
    function coverageRatioBps() external view override returns (uint256) {
        return _coverageRatioBps;
    }

    /// @inheritdoc IRiskModule
    function feeShareBps() external view override returns (uint256) {
        return _feeShareBps;
    }

    /// @inheritdoc IRiskModule
    function feeRecipient() external view override returns (address) {
        return _feeRecipient;
    }

    /// @inheritdoc IRiskModule
    function liquidationFeeRecipient(
        address spoke,
        uint256 reserveId
    ) external view override returns (address) {
        address recipient = _liquidationFeeRecipients[spoke][reserveId];
        return recipient == address(0) ? _feeRecipient : recipient;
    }

    /// @inheritdoc IRiskModule
    function deficitSettler(
        address spoke,
        uint256 reserveId
    ) external view override returns (address) {
        return _deficitSettlers[spoke][reserveId];
    }

    /// @inheritdoc IRiskModule
    function isKeeper(
        address account
    ) external view override returns (bool) {
        return _isKeeper[account];
    }

    /// @inheritdoc IRiskModule
    function getKeepers() external view override returns (address[] memory) {
        return _keepers;
    }

    /// @dev Records one market with the decimals at which a whole vault token was worth at least $1 at listing.
    function _listMarket(
        uint256 id,
        MarketKind kind,
        int24 lower,
        int24 upper,
        ListPoolParams calldata p,
        ListingPrice memory px
    ) internal {
        uint8 d = BandMath.unitDecimals(px.sqrtPriceX96, lower, upper, px.p0, px.p1, px.d0, px.d1);
        if (d == 0) revert UnitValueTooLow(id);
        Market storage m = _markets[id];
        (m.pool, m.spoke, m.bandLower, m.bandUpper) = (p.pool, p.spoke, lower, upper);
        (m.ltvBps, m.unitDecimals, m.kind) = (p.ltvBps, d, kind);
        (m.priceReserveId0, m.priceReserveId1) = (p.reserveId0, p.reserveId1);
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit MarketListed(id, p.pool, kind, lower, upper, d);
    }

    /// @dev The two bands: Full range `[b0, b1]` and Custom range `[b2, b3]`, with the pool's width or the kind's.
    function _bands(
        ListPoolParams calldata p,
        SpokeKind kind
    ) internal view returns (int24[4] memory b) {
        // The pool's own spacing. A proposal that names another one would build a band real full-range NFTs miss.
        int24 spacing = ILPVault(LP_VAULT).tickSpacing(p.pool);
        if (spacing <= 0 || p.tickSpacing != spacing) revert InvalidTickSpacing(p.tickSpacing);
        Width memory w = p.width;
        if (w.below == 0 && w.above == 0) w = _widths[kind];
        _checkWidth(w);
        (b[0], b[1]) = BandMath.fullRange(spacing);
        (b[2], b[3]) = BandMath.customRange(p.listingTick, w, spacing);
    }

    /// @dev Aave's listing price of the pool's tokens (the LPVault's market) from the reference Spoke's reserves.
    function _listingPrice(
        ListPoolParams calldata p,
        address referenceSpoke,
        uint256 marketId
    ) internal view returns (ListingPrice memory px) {
        ILPVault.Market memory vm = ILPVault(LP_VAULT).getMarket(marketId);
        px.d0 = IERC20Metadata(vm.token0).decimals();
        px.d1 = IERC20Metadata(vm.token1).decimals();
        if (px.d0 > 18 || px.d1 > 18) revert InvalidAddress(px.d0 > 18 ? vm.token0 : vm.token1);
        px.p0 = AaveConfigLogic.tokenPrice(referenceSpoke, p.reserveId0, vm.token0, px.d0);
        px.p1 = AaveConfigLogic.tokenPrice(referenceSpoke, p.reserveId1, vm.token1, px.d1);
        px.sqrtPriceX96 = LPPriceMath.sqrtPriceX96(px.p0, px.p1, px.d0, px.d1);
    }

    function _coverage(
        address hub,
        address asset
    ) internal view returns (uint256 drawCapSum, uint256 required, uint256 funded) {
        address flr = _firstLossReserveOf[hub][asset];
        if (flr == address(0) || _coverageSpokes[hub][asset].length == 0) return (0, 0, 0);
        uint256 assetId = IAaveV4Hub(hub).getAssetId(asset);
        (drawCapSum, required) = AaveConfigLogic.coverage(hub, assetId, asset, flr, _coverageRatioBps);
        // An inactive layer still owns Hub shares, but the Hub refuses to use them to eliminate deficits.
        if (IAaveV4Hub(hub).getSpokeConfig(assetId, flr).active) funded = IFirstLossReserve(flr).fundedBalance();
    }

    function _setWidth(
        SpokeKind kind,
        Width memory width
    ) internal {
        _checkWidth(width);
        _widths[kind] = width;
        // Restricted to a governance role: the calls before this event are the AccessManager's check and reads of Aave's or Avana's own contracts.
        // forge-lint: disable-next-line(reentrancy-events)
        emit SpokeWidthSet(kind, width.below, width.above);
    }

    function _checkWidth(
        Width memory width
    ) internal pure {
        if (width.below == 0 || width.above == 0 || width.below > _MAX_WIDTH || width.above > _MAX_WIDTH) {
            revert InvalidWidth(width.below, width.above);
        }
    }

    function _listed(
        uint256 marketId
    ) internal view returns (Market storage m) {
        m = _markets[marketId];
        if (m.pool == bytes32(0)) revert MarketNotListed(marketId);
    }

    function _inside(
        Market storage m,
        int24 tickLower,
        int24 tickUpper
    ) internal view returns (bool) {
        return m.pool != bytes32(0) && m.bandLower <= tickLower && tickLower < tickUpper && tickUpper <= m.bandUpper;
    }

    /// @dev Index of `a` in `list`, or `type(uint256).max`.
    function _indexOf(
        address[] storage list,
        address a
    ) internal view returns (uint256) {
        for (uint256 i = 0; i < list.length; ++i) {
            if (list[i] == a) return i;
        }
        return type(uint256).max;
    }
}
