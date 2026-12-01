// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {
    StableFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    VolatileFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {IUniswapV3FactoryPools, UniversalRouterStandIn} from "../../script/deploy/local/UniversalRouterStandIn.sol";
import {AaveAdapter} from "../../src/AaveAdapter.sol";
import {VaultToken} from "../../src/VaultToken.sol";
import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {LoopHook} from "../../src/hooks/LoopHook.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {
    HubSpokeConfig,
    IHubConfiguratorCalls,
    ISpokeConfiguratorCalls,
    InterestRateData,
    SpokeDynamicReserveConfig,
    SpokeLiquidationConfig,
    SpokeReserveConfig,
    VaultTokenTestPriceSource
} from "../integration/VaultToken.AaveV4.integration.t.sol";
import {ILifecycleSpokeConfigurator} from "./AaveV4MarketTestBase.sol";
import {AaveV4Fixture} from "./fixtures/AaveV4Fixture.sol";
import {ClTestToken} from "./fixtures/ClPoolFixture.sol";
import {UniswapV4WorldFixture} from "./fixtures/UniswapV4WorldFixture.sol";
import {MockFlashPool} from "./mocks/FlashloanRepayMocks.sol";
import {LoopTestLiquidations, LoopTestRiskModule} from "./mocks/LoopHookMocks.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";

/// @title LoopHookTestBase
/// @notice The LoopHook and its LoopExecutor on a local Uniswap v4 world (the real PoolManager, PositionManager and
/// Permit2 builds) and the pinned Aave V4 release: the Uniswap v4 LPVault, the AaveAdapter, the hook at an address
/// carrying exactly its three flags and approved on the LPVault, an 18/18-decimal USDC/USDT dynamic-fee pool in the
/// suite's fee mode (`_mode`, StablePair by default) and a Full range market on it, and Alice's full-range NFT of 1,000 liquidity pledged there, worth $2,000 of collateral at an 80% collateral
/// factor. Debt reserves are on the market Spoke's own Hub.
/// @dev `_world` and `_router` are the seams the fork suite overrides with Ethereum's PoolManager, PositionManager,
/// Permit2 and Universal Router. The unwind's Aave V3 flash loan comes from a stand-in Pool at a 0.05% premium.
abstract contract LoopHookTestBase is AaveV4Fixture, UniswapV4WorldFixture {
    uint256 internal constant MARKET = 1;
    uint256 internal constant SECOND_MARKET = 2;
    uint256 internal constant CUSTOM_MARKET = 3;
    int24 internal constant LOWER = -887_220;
    int24 internal constant UPPER = 887_220;
    int24 internal constant CUSTOM_LOWER = -1200;
    int24 internal constant CUSTOM_UPPER = 1200;
    uint64 internal constant ADAPTER_ROLE = 11;
    uint128 internal constant INITIAL_LIQUIDITY = 1000e18;
    uint160 internal constant HOOK_FLAGS =
        uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_SWAP_FLAG);

    AccessManager internal manager;
    UniswapV4Integration internal vault;
    LoopTestRiskModule internal risk;
    AaveAdapter internal adapter;
    LoopHook internal hook;
    LoopExecutor internal executor;
    address internal router;
    MockFlashPool internal flashPool;
    LoopTestLiquidations internal liquidations;
    VaultToken internal vaultToken;
    IAaveV4Spoke internal spoke;
    ClTestToken internal token0;
    ClTestToken internal token1;
    PoolKey internal pool;
    bytes32 internal position;
    address internal account;
    uint256 internal collateralReserve;
    uint256 internal debtReserve;

    function setUp() public virtual {
        _world();
        _deployAaveV4();
        spoke = IAaveV4Spoke(aave.cdpSpoke);
        (ClTestToken a, ClTestToken b, bool aIsToken0) = _sortedTokens("USDC", 18, "USDT", 18);
        (token0, token1) = aIsToken0 ? (a, b) : (b, a);
        manager = new AccessManager(address(this));
        vault = new UniswapV4Integration(address(manager), address(posm));
        risk = new LoopTestRiskModule(address(vault));
        risk.registerSpoke(address(spoke), aave.hub);
        adapter = new AaveAdapter(address(risk), address(0));
        router = _router();
        flashPool = new MockFlashPool();
        address hookAddress = address(uint160(0x4444) << 144 | HOOK_FLAGS);
        executor =
            new LoopExecutor(hookAddress, address(adapter), router, IAllowanceTransfer(permit2), address(flashPool));
        deployCodeTo(
            "LoopHook.sol:LoopHook",
            abi.encode(pm, address(adapter), address(executor), uint256(1), address(manager)),
            hookAddress
        );
        hook = LoopHook(hookAddress);
        vault.setHookApproval(address(hook), true);

        pool = _createHookedPool(60);
        liquidations = new LoopTestLiquidations();
        vaultToken = _newVaultToken(MARKET);
        _grantAdapterRole();
        _configureAave();
        debtReserve = _configureDebt(token0);
        _list(pool, MARKET, true);
        _mintV4(address(this), pool, LOWER, UPPER, 100_000e18);
        position = _pledged(alice, pool, LOWER, UPPER, INITIAL_LIQUIDITY);
        account = adapter.accountOf(alice, MARKET);
        token0.mint(address(flashPool), 1e24);
        token1.mint(address(flashPool), 1e24);
    }

    /// @dev The Uniswap v4 world the suite runs on.
    function _world() internal virtual {
        _deployV4World();
    }

    /// @dev The fee mode of the suite's pools; the StablePair suite by default.
    function _mode() internal view virtual returns (ILoopHook.FeeMode) {
        return ILoopHook.FeeMode.Stable;
    }

    /// @dev Uniswap Labs' Ethereum USDC/USDT StablePair parameters (script/deploy/stable-pair-hook/Parameters.sol at
    /// d75a8bf), with the reference at the pools' 1:1 price.
    function _stableConfig() internal pure returns (StableFeeConfig memory) {
        return StableFeeConfig({k: 11_744_051, optimalFeeE6: 7, targetMultiplier: 100, referenceSqrtPriceX96: 1 << 96});
    }

    /// @dev Uniswap Labs' Ethereum ETH/USDC VolatilePair parameters (script/deploy/volatile-pair-hook/Parameters.sol at
    /// d75a8bf).
    function _volatileConfig() internal pure returns (VolatileFeeConfig memory) {
        return VolatileFeeConfig({
            restingSpreadE6: 800,
            backrunCaptureFractionE6: 500_000,
            midFadeRateE6: 4_000_000,
            maxMidFadeE6: 200,
            skewRateE6: 1_000_000,
            maxSkewStepE6: 300,
            maxSkewE6: 800,
            backrunThresholdE6: 500,
            restoreFractionE6: 1_000_000,
            restoreThresholdE6: 500
        });
    }

    /// @dev Sets `key`'s fee to the suite's mode.
    function _configureFee(
        PoolKey memory key
    ) internal {
        if (_mode() == ILoopHook.FeeMode.Stable) hook.setStableFeeConfig(_integrationKey(key), _stableConfig());
        else hook.setVolatileFeeConfig(_integrationKey(key), _volatileConfig());
    }

    /// @dev The Universal Router the executor swaps through.
    function _router() internal virtual returns (address) {
        return address(new UniversalRouterStandIn(pm, IAllowanceTransfer(permit2), IUniswapV3FactoryPools(address(0))));
    }

    // ─── Quotes ───

    /// @dev Two steps whose draws together exceed the first borrowing power ($1,600) and fit after the first top-up.
    function _steps() internal pure returns (ILoopExecutor.Step[] memory steps) {
        steps = new ILoopExecutor.Step[](2);
        uint160 bound = TickMath.getSqrtPriceAtTick(-600);
        steps[0] = ILoopExecutor.Step(1400e18, 700e18, 680e18, bound, 660e18, _noLegs());
        steps[1] = ILoopExecutor.Step(600e18, 300e18, 280e18, bound, 270e18, _noLegs());
    }

    /// @dev No legs: the single-pool path.
    function _noLegs() internal pure returns (ILoopExecutor.Leg[] memory legs) {}

    function _limits() internal view returns (ILoopExecutor.Limits memory) {
        return ILoopExecutor.Limits(2000e18, 1.1e18, 940e18, SafeCast.toUint48(block.timestamp + 60));
    }

    /// @dev A deleverage of `repay` debt funded by removing `liquidity`, swapping all of the other token removed.
    function _unwindQuote(
        uint256 repay,
        uint128 liquidity
    ) internal view returns (ILoopExecutor.Unwind memory u) {
        u.repayAmount = repay;
        u.liquidity = liquidity;
        u.minSwapOut = 1;
        u.sqrtPriceLimitX96 = TickMath.getSqrtPriceAtTick(600);
        u.maxFinalDebt = type(uint256).max;
        u.minHealthFactor = 1e18;
        u.deadline = SafeCast.toUint48(block.timestamp + 60);
    }

    function _loopAsAlice() internal returns (ILoopExecutor.Totals memory) {
        vm.prank(alice);
        return adapter.loop(position, address(hook), MARKET, debtReserve, _steps(), _limits());
    }

    // ─── Pools and markets ───

    /// @dev A dynamic-fee pool of the hook at 1:1 with spacing `spacing`, its fee set to the suite's mode.
    function _createHookedPool(
        int24 spacing
    ) internal returns (PoolKey memory key) {
        key = _createUnconfiguredPool(LPFeeLibrary.DYNAMIC_FEE_FLAG, spacing);
        _configureFee(key);
    }

    /// @dev A pool of the hook at 1:1 with no fee mode.
    function _createUnconfiguredPool(
        uint24 fee,
        int24 spacing
    ) internal returns (PoolKey memory key) {
        key = _key(address(token0), address(token1), fee, spacing);
        key.hooks = IHooks(address(hook));
        _initPool(key, 1e8, 1e8, 18, 18);
    }

    function _list(
        PoolKey memory key,
        uint256 marketId,
        bool active
    ) internal {
        bytes32 id = vault.registerHookedPool(_integrationKey(key));
        vault.listMarket(marketId, id, LOWER, UPPER);
        _setMarket(id, marketId, active, IRiskModule.MarketKind.FullRange, LOWER, UPPER);
    }

    function _setMarket(
        bytes32 id,
        uint256 marketId,
        bool active,
        IRiskModule.MarketKind kind,
        int24 bandLower,
        int24 bandUpper
    ) internal {
        _setMarketWith(id, marketId, active, kind, [bandLower, bandUpper], address(vaultToken), collateralReserve);
    }

    /// @dev A market on `band` with its own vault token and Aave collateral reserve.
    function _setMarketWith(
        bytes32 id,
        uint256 marketId,
        bool active,
        IRiskModule.MarketKind kind,
        int24[2] memory band,
        address token,
        uint256 reserve
    ) internal {
        IRiskModule.Market memory market;
        market.pool = id;
        market.spoke = address(spoke);
        market.vaultToken = token;
        market.reserveId = reserve;
        market.kind = kind;
        market.bandLower = band[0];
        market.bandUpper = band[1];
        market.active = active;
        risk.setMarket(marketId, market);
    }

    /// @dev A vault token for `marketId` whose mint, proxy and burn calls belong to the adapter.
    function _newVaultToken(
        uint256 marketId
    ) internal returns (VaultToken token) {
        token = new VaultToken(
            IVaultToken.Params(
                "Avana v4 LP", "avLP-v4", 18, marketId, aave.hub, address(liquidations), address(manager)
            )
        );
        bytes4[] memory selectors = new bytes4[](3);
        selectors[0] = IVaultToken.mint.selector;
        selectors[1] = IVaultToken.addValidProxy.selector;
        selectors[2] = IVaultToken.burn.selector;
        manager.setTargetFunctionRole(address(token), selectors, ADAPTER_ROLE);
    }

    /// @dev Mints `liquidity` on `[lower, upper]` to `owner` and pledges it.
    function _pledged(
        address owner,
        PoolKey memory key,
        int24 lower,
        int24 upper,
        uint128 liquidity
    ) internal returns (bytes32 key_) {
        key_ = bytes32(_mintV4(owner, key, lower, upper, liquidity));
        vm.startPrank(owner);
        posm.approve(address(vault), uint256(key_));
        adapter.pledge(key_);
        vm.stopPrank();
    }

    function _integrationKey(
        PoolKey memory key
    ) internal pure returns (UniswapV4PoolKey memory) {
        return UniswapV4PoolKey(
            Currency.unwrap(key.currency0), Currency.unwrap(key.currency1), key.fee, key.tickSpacing, address(key.hooks)
        );
    }

    /// @dev The fee `beforeSwap` returns for a swap in direction `zeroForOne`, as the PoolManager calls it.
    function _beforeSwapFee(
        PoolKey memory key,
        bool zeroForOne
    ) internal returns (uint24 fee) {
        vm.prank(address(pm));
        (,, fee) = hook.beforeSwap(router, key, IPoolManager.SwapParams(zeroForOne, -1, 0), "");
        return fee ^ LPFeeLibrary.OVERRIDE_FEE_FLAG;
    }

    // ─── Aave ───

    function _grantAdapterRole() internal {
        bytes4[] memory selectors = new bytes4[](4);
        selectors[0] = ILPVault.pledge.selector;
        selectors[1] = ILPVault.addLiquidity.selector;
        selectors[2] = ILPVault.removeLiquidity.selector;
        selectors[3] = ILPVault.release.selector;
        manager.setTargetFunctionRole(address(vault), selectors, ADAPTER_ROLE);
        manager.grantRole(ADAPTER_ROLE, address(adapter), 0);
    }

    function _configureAave() internal {
        collateralReserve = _addCollateral(address(vaultToken));
        ISpokeConfiguratorCalls spokeCfg = ISpokeConfiguratorCalls(aave.spokeConfigurator);
        vm.startPrank(aaveDao);
        spokeCfg.updateLiquidationConfig(aave.cdpSpoke, SpokeLiquidationConfig(1.1e18, 0.95e18, 5000));
        ILifecycleSpokeConfigurator(address(spokeCfg)).updatePositionManager(aave.cdpSpoke, address(adapter), true);
        vm.stopPrank();
    }

    /// @dev Lists `token` on the Hub and the CDP Spoke as collateral at $2 a unit and an 80% collateral factor.
    function _addCollateral(
        address token
    ) internal returns (uint256 reserve) {
        IHubConfiguratorCalls hubCfg = IHubConfiguratorCalls(aave.hubConfigurator);
        IAaveV4Hub hub = IAaveV4Hub(aave.hub);
        uint40 cap = hub.MAX_ALLOWED_SPOKE_CAP();
        uint24 premium = hub.MAX_RISK_PREMIUM_THRESHOLD();
        bytes memory rate = abi.encode(InterestRateData(9000, 0, 400, 6000));
        address collateralPrice = address(new VaultTokenTestPriceSource(2e8));
        vm.startPrank(aaveDao);
        uint256 asset = hubCfg.addAssetWithDecimals(aave.hub, token, 18, aave.treasurySpoke, 0, aave.irStrategy, rate);
        hubCfg.addSpoke(aave.hub, aave.cdpSpoke, asset, HubSpokeConfig(cap, 0, premium, true, false));
        reserve = ISpokeConfiguratorCalls(aave.spokeConfigurator)
            .addReserve(
                aave.cdpSpoke,
                aave.hub,
                asset,
                collateralPrice,
                SpokeReserveConfig(0, false, false, false, false),
                SpokeDynamicReserveConfig(8000, 10_500, 0)
            );
        vm.stopPrank();
    }

    function _configureDebt(
        ClTestToken token
    ) internal returns (uint256 reserve) {
        ISpokeConfiguratorCalls spokeCfg = ISpokeConfiguratorCalls(aave.spokeConfigurator);
        address debtPrice = address(new VaultTokenTestPriceSource(1e8));
        vm.startPrank(aaveDao);
        uint256 debtAsset = _addDebtAsset(address(token));
        reserve = _addDebt(spokeCfg, aave.cdpSpoke, debtAsset, debtPrice);
        uint256 lendReserve = _addDebt(spokeCfg, aave.lendSpoke, debtAsset, debtPrice);
        vm.stopPrank();
        risk.setDebtReserve(address(spoke), reserve, IRiskModule.DebtReserve(aave.hub, address(token), debtAsset));
        token.mint(daoTreasury, 1e24);
        vm.startPrank(daoTreasury);
        token.approve(aave.lendSpoke, 1e24);
        IAaveV4Spoke(aave.lendSpoke).supply(lendReserve, 1e24, daoTreasury);
        vm.stopPrank();
    }

    function _addDebtAsset(
        address token
    ) private returns (uint256 asset) {
        IHubConfiguratorCalls hubCfg = IHubConfiguratorCalls(aave.hubConfigurator);
        IAaveV4Hub hub = IAaveV4Hub(aave.hub);
        uint24 premium = hub.MAX_RISK_PREMIUM_THRESHOLD();
        bytes memory rate = abi.encode(InterestRateData(9000, 0, 400, 6000));
        asset = hubCfg.addAssetWithDecimals(aave.hub, token, 18, aave.treasurySpoke, 0, aave.irStrategy, rate);
        hubCfg.addSpoke(aave.hub, aave.cdpSpoke, asset, HubSpokeConfig(0, 1_000_000, premium, true, false));
        hubCfg.addSpoke(
            aave.hub, aave.lendSpoke, asset, HubSpokeConfig(hub.MAX_ALLOWED_SPOKE_CAP(), 0, premium, true, false)
        );
    }

    function _addDebt(
        ISpokeConfiguratorCalls config,
        address target,
        uint256 asset,
        address feed
    ) private returns (uint256) {
        return config.addReserve(
            target,
            aave.hub,
            asset,
            feed,
            SpokeReserveConfig(0, false, false, true, false),
            SpokeDynamicReserveConfig(0, 10_000, 0)
        );
    }
}
