// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AaveAdapter} from "../../../src/AaveAdapter.sol";
import {LPOracle} from "../../../src/LPOracle.sol";
import {LiquidationModule} from "../../../src/LiquidationModule.sol";
import {RiskModule} from "../../../src/RiskModule.sol";
import {VaultToken} from "../../../src/VaultToken.sol";
import {IAaveV4Hub} from "../../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {ILPOracle} from "../../../src/interfaces/ILPOracle.sol";
import {ILPVault} from "../../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../../src/interfaces/ILiquidationModule.sol";
import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";
import {IVaultToken} from "../../../src/interfaces/IVaultToken.sol";
import {ClTickMath} from "../../../src/libraries/ClTickMath.sol";
import {LPPriceMath} from "../../../src/libraries/LPPriceMath.sol";
import {AaveV4Fixture} from "./AaveV4Fixture.sol";
import {ForkConstants} from "./ForkConstants.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @dev Hub `SpokeConfig`, Spoke `ReserveConfig`, `DynamicReserveConfig` and `LiquidationConfig`, and the interest-rate
/// strategy's data, of aave-v4 a3ef63e.
struct ForkHubSpokeConfig {
    uint40 addCap;
    uint40 drawCap;
    uint24 riskPremiumThreshold;
    bool active;
    bool halted;
}

struct ForkReserveConfig {
    uint24 collateralRisk;
    bool paused;
    bool frozen;
    bool borrowable;
    bool receiveSharesEnabled;
}

struct ForkDynamicConfig {
    uint16 collateralFactor;
    uint32 maxLiquidationBonus;
    uint16 liquidationFee;
}

struct ForkLiquidationConfig {
    uint128 targetHealthFactor;
    uint64 healthFactorForMaxBonus;
    uint16 liquidationBonusFactor;
}

struct ForkInterestRateData {
    uint16 optimalUsageRatio;
    uint32 baseDrawnRate;
    uint32 rateGrowthBeforeOptimal;
    uint32 rateGrowthAfterOptimal;
}

interface IForkHubConfigurator {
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
        ForkHubSpokeConfig calldata config
    ) external;
}

interface IForkSpokeConfigurator {
    function addReserve(
        address spoke,
        address hub,
        uint256 assetId,
        address priceSource,
        ForkReserveConfig calldata config,
        ForkDynamicConfig calldata dynamicConfig
    ) external returns (uint256);
    function updateLiquidationConfig(
        address spoke,
        ForkLiquidationConfig calldata config
    ) external;
    function updatePositionManager(
        address spoke,
        address positionManager,
        bool active
    ) external;
}

interface IForkChainlinkFeed {
    function latestAnswer() external view returns (int256);
    function decimals() external view returns (uint8);
}

/// @title MainnetStackFixture
/// @notice Ethereum mainnet at the pinned block with the pinned Aave V4 release deployed on top (Hub, CDP Spoke, Lend
/// Spoke, configured only through Aave's configurators) and Avana's real stack of one integration: LPVault, RiskModule,
/// LiquidationModule, AaveAdapter, and per market a VaultToken and an LPOracle. USDC and WETH are reserves of the Lend
/// Spoke, the LPOracle's reference Spoke, priced by Chainlink's own mainnet USDC/USD and ETH/USD proxies as their
/// `AaveOracle` sources. USDC is the debt asset.
/// @dev The pool, its position manager and its liquidity are the ones live on mainnet; an AMM suite supplies the
/// LPVault and the position calls. Independent valuations read the Chainlink proxies directly, not through Aave.
abstract contract MainnetStackFixture is AaveV4Fixture {
    using SafeERC20 for IERC20;

    address internal constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address internal constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address internal constant FEED_USDC = 0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6;
    address internal constant FEED_ETH = 0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419;

    uint64 internal constant RISK_ROLE = 21;
    uint64 internal constant ADAPTER_ROLE = 22;
    uint64 internal constant LIQUIDATION_ROLE = 23;
    uint64 internal constant BURN_ROLE = 24;

    uint16 internal constant LTV_BPS = 7500;
    uint32 internal constant MAX_BONUS = 10_500;
    uint16 internal constant FEE_SHARE_BPS = 2000;
    uint256 internal constant CREDIT_LINE = 50_000_000e6;

    struct Mkt {
        uint256 id;
        VaultToken vt;
        LPOracle oracle;
        uint256 reserveId;
        int24 lower;
        int24 upper;
        uint8 unitDecimals;
    }

    AccessManager internal am;
    ILPVault internal vault;
    RiskModule internal rm;
    LiquidationModule internal module;
    AaveAdapter internal adapter;
    IAaveV4Spoke internal spoke;
    uint256 internal lendUsdc;
    uint256 internal lendWeth;
    uint256 internal debtReserveId;
    Mkt internal full;
    Mkt internal custom;
    address internal token0;
    address internal token1;
    int24 internal spacing;
    uint256 internal usdcAssetId;

    address internal liquidator = makeAddr("liquidator");
    address internal stranger = makeAddr("stranger");

    // ─── Setup ───

    /// @dev Forks Ethereum at the pin; skips the suite without `RPC_MAINNET`.
    function _forkMainnet() internal {
        string memory rpc = vm.envOr("RPC_MAINNET", string(""));
        if (bytes(rpc).length == 0 || ForkConstants.MAINNET_FORK_BLOCK == 0) vm.skip(true);
        vm.createSelectFork(rpc, ForkConstants.mainnetForkBlock());
        assertEq(block.chainid, 1);
        // The test names are well-known keys: on mainnet some carry delegated code that forwards any ETH they receive.
        address[9] memory actors =
            [alice, bob, carol, attacker, keeper, feeRecipient, liquidator, stranger, daoTreasury];
        for (uint256 i; i < actors.length; ++i) {
            vm.etch(actors[i], "");
        }
    }

    /// @dev Aave V4 with USDC and WETH on the Lend Spoke at Chainlink's prices, USDC borrowable on the CDP Spoke, one
    /// liquidation config on both Spokes and a USDC credit line supplied.
    function _deployAaveWithMainnetFeeds() internal virtual {
        _deployAaveV4();
        spoke = IAaveV4Spoke(aave.cdpSpoke);
        IAaveV4Hub hubView = IAaveV4Hub(aave.hub);
        uint40 maxCap = hubView.MAX_ALLOWED_SPOKE_CAP();
        uint24 maxRp = hubView.MAX_RISK_PREMIUM_THRESHOLD();
        bytes memory irData = abi.encode(ForkInterestRateData(9000, 0, 400, 6000));
        IForkHubConfigurator hubCfg = IForkHubConfigurator(aave.hubConfigurator);
        IForkSpokeConfigurator spokeCfg = IForkSpokeConfigurator(aave.spokeConfigurator);

        vm.startPrank(aaveDao);
        uint256 usdcAsset =
            hubCfg.addAssetWithDecimals(aave.hub, USDC, 6, aave.treasurySpoke, 0, aave.irStrategy, irData);
        usdcAssetId = usdcAsset;
        uint256 wethAsset =
            hubCfg.addAssetWithDecimals(aave.hub, WETH, 18, aave.treasurySpoke, 0, aave.irStrategy, irData);
        hubCfg.addSpoke(aave.hub, aave.lendSpoke, usdcAsset, ForkHubSpokeConfig(maxCap, 0, maxRp, true, false));
        hubCfg.addSpoke(aave.hub, aave.lendSpoke, wethAsset, ForkHubSpokeConfig(maxCap, 0, maxRp, true, false));
        hubCfg.addSpoke(aave.hub, aave.cdpSpoke, usdcAsset, ForkHubSpokeConfig(0, maxCap, maxRp, true, false));
        lendUsdc = spokeCfg.addReserve(
            aave.lendSpoke,
            aave.hub,
            usdcAsset,
            FEED_USDC,
            ForkReserveConfig(0, false, false, true, false),
            ForkDynamicConfig(8000, MAX_BONUS, 0)
        );
        lendWeth = spokeCfg.addReserve(
            aave.lendSpoke,
            aave.hub,
            wethAsset,
            FEED_ETH,
            ForkReserveConfig(0, false, false, true, false),
            ForkDynamicConfig(8000, MAX_BONUS, 0)
        );
        debtReserveId = spokeCfg.addReserve(
            aave.cdpSpoke,
            aave.hub,
            usdcAsset,
            FEED_USDC,
            ForkReserveConfig(0, false, false, true, false),
            ForkDynamicConfig(0, 10_000, 0)
        );
        ForkLiquidationConfig memory lc = ForkLiquidationConfig(1.1e18, 0.95e18, 5000);
        spokeCfg.updateLiquidationConfig(aave.cdpSpoke, lc);
        spokeCfg.updateLiquidationConfig(aave.lendSpoke, lc);
        vm.stopPrank();

        deal(USDC, daoTreasury, CREDIT_LINE);
        vm.startPrank(daoTreasury);
        IERC20(USDC).forceApprove(aave.lendSpoke, CREDIT_LINE);
        IAaveV4Spoke(aave.lendSpoke).supply(lendUsdc, CREDIT_LINE, daoTreasury);
        vm.stopPrank();
    }

    /// @dev Avana's stack over `vault_`, with the roles the deploy scripts grant, the CDP Spoke registered as Volatile,
    /// one keeper, the fee and the USDC debt reserve.
    function _deployStack(
        address vault_
    ) internal {
        vault = ILPVault(vault_);
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        rm = new RiskModule(address(am), vault_, predicted);
        module = new LiquidationModule(address(rm));
        assertEq(address(module), predicted, "module address");
        adapter = new AaveAdapter(address(rm), address(0));

        bytes4[] memory s = new bytes4[](1);
        s[0] = ILPVault.listMarket.selector;
        am.setTargetFunctionRole(vault_, s, RISK_ROLE);
        s[0] = ILPVault.unwind.selector;
        am.setTargetFunctionRole(vault_, s, LIQUIDATION_ROLE);
        bytes4[] memory a = new bytes4[](5);
        a[0] = ILPVault.pledge.selector;
        a[1] = ILPVault.addLiquidity.selector;
        a[2] = ILPVault.removeLiquidity.selector;
        a[3] = ILPVault.release.selector;
        a[4] = ILPVault.collectFees.selector;
        am.setTargetFunctionRole(vault_, a, ADAPTER_ROLE);
        am.grantRole(RISK_ROLE, address(rm), 0);
        am.grantRole(ADAPTER_ROLE, address(adapter), 0);
        am.grantRole(BURN_ROLE, address(adapter), 0);
        am.grantRole(BURN_ROLE, address(module), 0);
        am.grantRole(LIQUIDATION_ROLE, address(module), 0);

        rm.registerSpoke(aave.cdpSpoke, aave.hub, IRiskModule.SpokeKind.Volatile, aave.lendSpoke);
        rm.addKeeper(keeper);
        rm.setFee(FEE_SHARE_BPS, feeRecipient);
        if (debtReserveId != type(uint256).max) rm.setDebtReserve(aave.cdpSpoke, debtReserveId);
        vm.prank(aaveDao);
        IForkSpokeConfigurator(aave.spokeConfigurator).updatePositionManager(aave.cdpSpoke, address(adapter), true);
    }

    /// @dev Lists `pool` at Aave's fair tick with the Volatile width and activates both markets.
    function _listPool(
        bytes32 pool,
        int24 spacing_
    ) internal {
        spacing = spacing_;
        (address t0, address t1) = _poolTokens();
        (token0, token1) = (t0, t1);
        (uint256 r0, uint256 r1) = (_lendReserve(t0), _lendReserve(t1));
        int24 tick = ClTickMath.getTickAtSqrtPrice(_fairSqrt());
        (uint256 fullId, uint256 customId) = rm.listPool(
            IRiskModule.ListPoolParams({
                pool: pool,
                spoke: aave.cdpSpoke,
                tickSpacing: spacing_,
                listingTick: tick,
                ltvBps: _ltv(),
                width: IRiskModule.Width(0, 0),
                reserveId0: r0,
                reserveId1: r1
            })
        );
        full = _activate(fullId, r0, r1);
        custom = _activate(customId, r0, r1);
    }

    function _activate(
        uint256 id,
        uint256 r0,
        uint256 r1
    ) private returns (Mkt memory m) {
        IRiskModule.Market memory listed = rm.getMarket(id);
        m.id = id;
        (m.lower, m.upper, m.unitDecimals) = (listed.bandLower, listed.bandUpper, listed.unitDecimals);
        m.vt = new VaultToken(
            IVaultToken.Params({
                name: "Avana fork market",
                symbol: "avFORK",
                decimals: listed.unitDecimals,
                marketId: id,
                hub: aave.hub,
                liquidationModule: address(module),
                authority: address(am)
            })
        );
        bytes4[] memory mintSel = new bytes4[](2);
        mintSel[0] = IVaultToken.mint.selector;
        mintSel[1] = IVaultToken.addValidProxy.selector;
        am.setTargetFunctionRole(address(m.vt), mintSel, ADAPTER_ROLE);
        bytes4[] memory burnSel = new bytes4[](1);
        burnSel[0] = IVaultToken.burn.selector;
        am.setTargetFunctionRole(address(m.vt), burnSel, BURN_ROLE);
        m.oracle = new LPOracle(
            ILPOracle.Params({
                lpVault: address(vault),
                marketId: id,
                unitDecimals: listed.unitDecimals,
                referenceSpoke: aave.lendSpoke,
                reserveId0: r0,
                reserveId1: r1,
                description: "Avana fork market unit"
            })
        );
        IAaveV4Hub hubView = IAaveV4Hub(aave.hub);
        bytes memory irData = abi.encode(ForkInterestRateData(9000, 0, 400, 6000));
        // An LP reserve copies the higher max liquidation bonus of its two tokens on the reference Spoke.
        uint32 bonus = _lpBonus();
        vm.startPrank(aaveDao);
        uint256 assetId = IForkHubConfigurator(aave.hubConfigurator)
            .addAssetWithDecimals(
                aave.hub, address(m.vt), listed.unitDecimals, aave.treasurySpoke, 0, aave.irStrategy, irData
            );
        IForkHubConfigurator(aave.hubConfigurator)
            .addSpoke(
                aave.hub,
                aave.cdpSpoke,
                assetId,
                ForkHubSpokeConfig(
                    hubView.MAX_ALLOWED_SPOKE_CAP(), 0, hubView.MAX_RISK_PREMIUM_THRESHOLD(), true, false
                )
            );
        m.reserveId = IForkSpokeConfigurator(aave.spokeConfigurator)
            .addReserve(
                aave.cdpSpoke,
                aave.hub,
                assetId,
                address(m.oracle),
                ForkReserveConfig(0, false, false, false, false),
                ForkDynamicConfig(_ltv(), bonus, 0)
            );
        vm.stopPrank();
        if (refusal != bytes32(0)) {
            vm.expectRevert(abi.encodeWithSelector(IRiskModule.ActivationCheckFailed.selector, id, refusal));
        }
        rm.activateMarket(id, address(m.vt), address(m.oracle));
    }

    function _tokenBonus(
        uint256 reserveId
    ) internal view returns (uint32) {
        IAaveV4Spoke ref = IAaveV4Spoke(aave.lendSpoke);
        return ref.getDynamicReserveConfig(reserveId, ref.getReserve(reserveId).dynamicConfigKey).maxLiquidationBonus;
    }

    function _lpBonus() internal view returns (uint32) {
        (address t0, address t1) = _poolTokens();
        (uint32 a, uint32 b) = (_tokenBonus(_lendReserve(t0)), _tokenBonus(_lendReserve(t1)));
        return a > b ? a : b;
    }

    /// @dev The LTV every market of the suite is listed with.
    function _ltv() internal view virtual returns (uint16) {
        return LTV_BPS;
    }

    // ─── Aave's own deployment ───

    address internal constant LIVE_AUTHORITY = 0x08aE3BE30958cDd1847ec58fFfd4C451a87fDF01;
    address internal constant LIVE_EXECUTOR = 0x5300A1a15135EA4dc7aD5a167152C01EFc9b192A;
    address internal constant LIVE_CORE_HUB = 0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9;
    address internal constant LIVE_MAIN_SPOKE = 0x94e7A5dCbE816e498b89aB752661904E2F56c485;
    address internal constant LIVE_MAIN_SPOKE_ORACLE = 0x99B2B6CEa9C3D2fd8F4d90f86741C44B212a6127;
    address internal constant LIVE_HUB_CONFIGURATOR = 0x1F0753480bB03EaA00863224602267B7E0525C3d;
    address internal constant LIVE_SPOKE_CONFIGURATOR = 0x9BFFf48BFb5A7AE70c348d4d4cb97E8DEFa5389a;
    address internal constant LIVE_TREASURY_SPOKE = 0xB9B0b8616f6Bf6841972a52058132BE08d723155;
    address internal constant LIVE_CORE_IR_STRATEGY = 0xAD88791B0F81D1FA242f637eB05bee0cbc53fe2f;

    bool internal liveAave;
    /// @dev When set, the reason `activateMarket` must refuse the market with.
    bytes32 internal refusal;

    /// @dev Aave's own Core Hub and Main Spoke as they stand on mainnet at the pin, nothing of Aave deployed: the Main
    /// Spoke is both the Spoke that takes the LP reserves and the LPOracle's reference Spoke, and its USDC reserve is
    /// the debt. Aave governance is its executor, the AccessManager's admin, holding the configurator roles an AIP runs
    /// with.
    function _useLiveAave() internal {
        liveAave = true;
        aaveDao = LIVE_EXECUTOR;
        aave.accessManager = LIVE_AUTHORITY;
        aave.hub = LIVE_CORE_HUB;
        aave.cdpSpoke = LIVE_MAIN_SPOKE;
        aave.lendSpoke = LIVE_MAIN_SPOKE;
        aave.cdpOracle = LIVE_MAIN_SPOKE_ORACLE;
        aave.lendOracle = LIVE_MAIN_SPOKE_ORACLE;
        aave.hubConfigurator = LIVE_HUB_CONFIGURATOR;
        aave.spokeConfigurator = LIVE_SPOKE_CONFIGURATOR;
        aave.treasurySpoke = LIVE_TREASURY_SPOKE;
        aave.irStrategy = LIVE_CORE_IR_STRATEGY;
        spoke = IAaveV4Spoke(LIVE_MAIN_SPOKE);
        IAaveV4Hub hubView = IAaveV4Hub(LIVE_CORE_HUB);
        usdcAssetId = hubView.getAssetId(USDC);
        lendUsdc = spoke.getReserveId(LIVE_CORE_HUB, usdcAssetId);
        lendWeth = spoke.getReserveId(LIVE_CORE_HUB, hubView.getAssetId(WETH));
        debtReserveId = lendUsdc;

        _checkExecutor();
    }

    /// @dev Aave's executor administers Aave's AccessManager and already holds the configurator roles the listing
    /// calls take: nothing is granted here.
    function _checkExecutor() internal view {
        AccessManager live = AccessManager(LIVE_AUTHORITY);
        (bool isAdmin,) = live.hasRole(0, LIVE_EXECUTOR);
        assertTrue(isAdmin, "Aave's executor administers its AccessManager");
        bytes4[4] memory sels = [
            IForkHubConfigurator.addAssetWithDecimals.selector,
            IForkHubConfigurator.addSpoke.selector,
            IForkSpokeConfigurator.addReserve.selector,
            IForkSpokeConfigurator.updatePositionManager.selector
        ];
        for (uint256 i; i < sels.length; ++i) {
            address target = i < 2 ? LIVE_HUB_CONFIGURATOR : LIVE_SPOKE_CONFIGURATOR;
            (bool allowed, uint32 delay) = live.canCall(LIVE_EXECUTOR, target, sels[i]);
            assertTrue(allowed && delay == 0, "the executor makes the listing calls at once");
        }
    }

    // ─── The AMM's part ───

    /// @dev The pool's tokens as the LPVault names them (native ETH is WETH).
    function _poolTokens() internal view virtual returns (address t0, address t1);

    /// @dev Mints a position of about `usd` whole dollars on `[lower, upper]` to `who` from fresh tokens and approves the
    /// LPVault for it. Returns the key and the tokens the mint took.
    function _mint(
        address who,
        int24 lower,
        int24 upper,
        uint256 usd
    ) internal virtual returns (bytes32 key, uint256 used0, uint256 used1);

    /// @dev The owner removes all of an unpledged position straight on the AMM; returns what it was paid.
    function _removeAll(
        address owner,
        bytes32 key
    ) internal virtual returns (uint256 amount0, uint256 amount1);

    /// @dev The pool's square-root price now.
    function _poolSqrt() internal view virtual returns (uint160);

    /// @dev Swaps in the pool, with fresh tokens, until its price reaches `target` (within the AMM's precision).
    function _swapTo(
        uint160 target
    ) internal virtual;

    // ─── Helpers ───

    function _lendReserve(
        address token
    ) internal view virtual returns (uint256) {
        return token == USDC ? lendUsdc : lendWeth;
    }

    function _feed(
        address token
    ) internal view virtual returns (address) {
        // On Aave's own Spoke the price source is whatever Aave listed the reserve with.
        if (liveAave) return IAaveV4Oracle(aave.lendOracle).getReserveSource(_lendReserve(token));
        return token == USDC ? FEED_USDC : FEED_ETH;
    }

    /// @dev Chainlink's 8-decimal USD price of a pool token, read from the proxy, not through Aave.
    function _chainlink(
        address token
    ) internal view returns (uint256) {
        return uint256(IForkChainlinkFeed(_feed(token)).latestAnswer());
    }

    /// @dev 8-decimal USD value of raw token amounts at Chainlink's prices.
    function _usd(
        uint256 amount0,
        uint256 amount1
    ) internal view returns (uint256) {
        return amount0 * _chainlink(token0) / 10 ** IERC20Metadata(token0).decimals() + amount1 * _chainlink(token1)
            / 10 ** IERC20Metadata(token1).decimals();
    }

    /// @dev 8-decimal USD value Aave gives `credit` units of a market: the LPOracle's answer per whole vault token.
    function _oracleValue(
        Mkt memory m,
        uint256 credit
    ) internal view returns (uint256) {
        return credit * uint256(m.oracle.latestAnswer()) / 10 ** m.unitDecimals;
    }

    /// @dev The fair square-root price of the pool's tokens at Aave's prices on the reference Spoke.
    function _fairSqrt() internal view returns (uint160) {
        (address t0, address t1) = _poolTokens();
        IAaveV4Oracle o = IAaveV4Oracle(aave.lendOracle);
        return LPPriceMath.sqrtPriceX96(
            o.getReservePrice(_lendReserve(t0)),
            o.getReservePrice(_lendReserve(t1)),
            IERC20Metadata(t0).decimals(),
            IERC20Metadata(t1).decimals()
        );
    }

    /// @dev `s · √(1 + bps / 10,000)`.
    function _shifted(
        uint160 s,
        int256 bps
    ) internal pure returns (uint160) {
        uint256 scaled = uint256(int256(1e18) + bps * 1e14);
        return uint160(uint256(s) * _sqrt(scaled) / 1e9);
    }

    function _sqrt(
        uint256 x
    ) internal pure returns (uint256 r) {
        if (x == 0) return 0;
        r = x;
        uint256 k = (x + 1) / 2;
        while (k < r) {
            r = k;
            k = (x / k + k) / 2;
        }
    }

    /// @dev Chainlink's ETH/USD answer moved by `bps`, as Aave and every valuation here then read it.
    function _moveEthPrice(
        int256 bps
    ) internal {
        address feed = _feed(WETH);
        int256 p = IForkChainlinkFeed(feed).latestAnswer();
        vm.mockCall(feed, abi.encodeWithSignature("latestAnswer()"), abi.encode(p * (10_000 + bps) / 10_000));
    }

    function _pledge(
        address who,
        bytes32 key
    ) internal returns (uint256 marketId, uint128 credit) {
        vm.prank(who);
        (marketId, credit) = adapter.pledge(key);
    }

    function _account(
        address who,
        Mkt memory m
    ) internal view returns (address) {
        return adapter.accountOf(who, m.id);
    }

    /// @dev The most USDC the credit borrows: its oracle value times the LTV at Chainlink's USDC price.
    function _maxBorrow(
        Mkt memory m,
        uint256 credit
    ) internal view returns (uint256) {
        return _oracleValue(m, credit) * _ltv() / 10_000 * 1e6 / _chainlink(USDC);
    }

    function _borrow(
        address who,
        Mkt memory m,
        uint256 amount
    ) internal {
        vm.prank(who);
        adapter.borrow(m.id, debtReserveId, amount, who);
    }

    function _healthFactor(
        address who,
        Mkt memory m
    ) internal view returns (uint256) {
        return spoke.getUserAccountData(_account(who, m)).healthFactor;
    }

    function _liquidate(
        address who,
        Mkt memory m,
        uint256 debtToCover
    ) internal returns (ILiquidationModule.LiquidationResult memory r) {
        deal(USDC, liquidator, debtToCover);
        vm.startPrank(liquidator);
        IERC20(USDC).forceApprove(address(module), debtToCover);
        r = module.liquidate(
            ILiquidationModule.LiquidationParams({
                marketId: m.id,
                debtReserveId: debtReserveId,
                account: _account(who, m),
                debtToCover: debtToCover,
                minAmount0: 0,
                minAmount1: 0,
                receiver: liquidator
            })
        );
        vm.stopPrank();
    }
}
