// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {INonfungiblePositionManager} from "../../src/dependencies/uniswap/INonfungiblePositionManager.sol";
import {IUniswapV3Pool} from "../../src/dependencies/uniswap/IUniswapV3Pool.sol";
import {UniswapV3Integration} from "../../src/integrations/UniswapV3Integration.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {IForkChainlinkFeed, MainnetStackFixture} from "../utils/fixtures/MainnetStackFixture.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title LiveAaveMatrixForkTest
/// @notice Avana's LP collateral on every Hub and Spoke Aave V4 runs on Ethereum at the pinned block, nothing of Aave
/// deployed. One test per Spoke and Hub the Spoke draws from: Aave's executor lists a VaultToken on that Hub and as a
/// reserve of that Spoke, priced by its LPOracle, through Aave's own configurators; a wallet mints a position in a
/// live Uniswap v3 pool of two tokens the Spoke itself lists, pledges it, borrows one of the Spoke's own debt
/// reserves from the Hub's own liquidity, repays and takes the NFT back; then a price fall at Aave's source makes the
/// account liquidatable and the LiquidationModule liquidates it.
/// @dev The Spoke is its own referenceSpoke Spoke, so the two pool tokens must be reserves of it. The market's LTV is the
/// lower of the two tokens' collateral factors there, as step 09 sets it; where that rule gives 0 (a token Aave lists
/// for borrowing only), the test lists at the other token's factor, or 75% when both are 0, and logs it.
contract LiveAaveMatrixForkTest is MainnetStackFixture {
    using SafeERC20 for IERC20;

    address internal constant NPM = 0xC36442b4a4522E871399CD717aBDD847Ab11FE88;
    address internal constant V3_FACTORY = 0x1F98431c8aD98523631AE4a59f267346ea31F984;

    address internal constant CORE = LIVE_CORE_HUB;
    address internal constant PLUS = 0x06002e9c4412CB7814a791eA3666D905871E536A;
    address internal constant PRIME = 0x943827DCA022D0F354a8a8c332dA1e5Eb9f9F931;
    address internal constant GLOBAL_DOLLAR = 0x62d63197660c080236193CA60b70E49A08E90368;

    address internal constant MAIN = LIVE_MAIN_SPOKE;
    address internal constant BLUECHIP = 0x973a023A77420ba610f06b3858aD991Df6d85A08;
    address internal constant ETHENA_CORRELATED = 0x58131E79531caB1d52301228d1f7b842F26B9649;
    address internal constant ETHENA_ECOSYSTEM = 0xba1B3D55D249692b669A164024A838309B7508AF;
    address internal constant FOREX = 0xD8B93635b8C6d0fF98CbE90b5988E3F2d1Cd9da1;
    address internal constant GOLD = 0x65407b940966954b23dfA3caA5C0702bB42984DC;
    address internal constant LOMBARD_BTC = 0x7EC68b5695e803e98a21a9A05d744F28b0a7753D;
    address internal constant PAXG_GOLD = 0xAD75cE6354f87F3135cE10621d385d8D1e2562C2;
    address internal constant USDG_PENDLE = 0x956d8e0A89cfa3744428C4641b5a53B56167a7f9;
    address internal constant ETHERFI = 0xbF10BDfE177dE0336aFD7fcCF80A904E15386219;
    address internal constant KELP = 0x3131FE68C4722e726fe6B2819ED68e514395B9a4;
    address internal constant LIDO = 0xe1900480ac69f0B296841Cd01cC37546d92F35Cd;
    address internal constant PAXG_PAXOS = 0x115aF1C2db26cD8ECa3f29055E4E424AF4edF616;
    address internal constant USDG_MAPLE = 0x774b9655413c34809c1f1b16b654465A89EBE989;

    // Live Uniswap v3 pools.
    address internal constant WBTC_WETH_500 = 0x4585FE77225b41b697C938B018E2Ac67Ac5a20c0;
    address internal constant USDE_USDT_100 = 0x435664008F38B0650fBC1C9fc971D0A3Bc2f1e47;
    address internal constant USDE_USDC_100 = 0xE6D7EbB9f1a9519dc06D557e03C522d53520e76A;
    address internal constant EURC_USDC_500 = 0x95DBB3C7546F22BCE375900AbFdd64a4E5bD73d6;
    address internal constant XAUT_USDT_500 = 0x6546055f46e866a4B9a4A13e81273e3152BAE5dA;
    address internal constant LBTC_WBTC_500 = 0x87428a53e14d24Ab19c6Ca4939B4df93B8996cA9;
    address internal constant USDC_USDT_100 = 0x3416cF6C708Da44DB2624D63ea0AAef7113527C6;
    address internal constant WEETH_WETH_500 = 0x7A415B19932c0105c82FDB6b720bb01B0CC2CAe3;
    address internal constant RSETH_WETH_500 = 0x059615EBf32C946aaab3D44491f78e4F8e97e1D3;
    address internal constant WSTETH_WETH_100 = 0x109830a1AAaD605BbF02a9dFA7B0B92EC2FB7dAa;
    address internal constant USDC_USDG_100 = 0x817097Ff6BfbF3E76097FC481e17BE155cfd9bD4;

    uint256 internal constant NONE = type(uint256).max;
    uint256 internal constant SIDE_USD = 10_000;

    address internal pool;
    uint256 internal reserve0;
    uint256 internal reserve1;
    uint16 internal ltv;
    IAaveV4Oracle internal oracle;
    address internal debtToken;

    function setUp() public {
        _forkMainnet();
        liveAave = true;
        aaveDao = LIVE_EXECUTOR;
        aave.accessManager = LIVE_AUTHORITY;
        aave.hubConfigurator = LIVE_HUB_CONFIGURATOR;
        aave.spokeConfigurator = LIVE_SPOKE_CONFIGURATOR;
        _checkExecutor();
        am = new AccessManager(address(this));
    }

    // ─── Every Spoke, on every Hub it draws from ───

    function test_mainSpoke_coreHub() public {
        _lifecycle(MAIN, CORE, WBTC_WETH_500);
    }

    function test_bluechipSpoke_primeHub() public {
        _lifecycle(BLUECHIP, PRIME, WBTC_WETH_500);
    }

    function test_bluechipSpoke_coreHub() public {
        _lifecycle(BLUECHIP, CORE, WBTC_WETH_500);
    }

    function test_ethenaEcosystemSpoke_plusHub() public {
        _lifecycle(ETHENA_ECOSYSTEM, PLUS, USDE_USDT_100);
    }

    function test_ethenaEcosystemSpoke_coreHub() public {
        _lifecycle(ETHENA_ECOSYSTEM, CORE, USDE_USDC_100);
    }

    function test_forexSpoke_coreHub() public {
        _lifecycle(FOREX, CORE, EURC_USDC_500);
    }

    function test_goldSpoke_coreHub() public {
        _lifecycle(GOLD, CORE, XAUT_USDT_500);
    }

    function test_lombardBtcSpoke_coreHub() public {
        _lifecycle(LOMBARD_BTC, CORE, LBTC_WBTC_500);
    }

    function test_usdgPendleSpoke_globalDollarHub() public {
        _lifecycle(USDG_PENDLE, GLOBAL_DOLLAR, USDC_USDT_100);
    }

    function test_usdgPendleSpoke_coreHub() public {
        _lifecycle(USDG_PENDLE, CORE, USDC_USDT_100);
    }

    function test_etherfiSpoke_coreHub() public {
        _lifecycle(ETHERFI, CORE, WEETH_WETH_500);
    }

    function test_lidoSpoke_coreHub() public {
        _lifecycle(LIDO, CORE, WSTETH_WETH_100);
    }

    function test_usdgMapleSpoke_globalDollarHub() public {
        _lifecycle(USDG_MAPLE, GLOBAL_DOLLAR, USDC_USDG_100);
    }

    function test_usdgMapleSpoke_coreHub() public {
        _lifecycle(USDG_MAPLE, CORE, USDC_USDG_100);
    }

    /// @notice Aave froze both reserves of the Kelp Spoke. The LP reserve lists and takes a pledge, and the NFT goes
    /// back; Aave refuses the borrow, as it does for every account of that Spoke.
    function test_kelpSpoke_coreHub_frozenByAave_pledgesAndReturnsButDoesNotBorrow() public {
        _open(KELP, CORE, RSETH_WETH_500, KELP);
        assertEq(debtReserveId, NONE, "no reserve of the Spoke can be drawn");
        bytes32 key = _mintPosition(alice);
        (, uint128 credit) = _pledge(alice, key);
        assertEq(spoke.getUserSuppliedAssets(full.reserveId, _account(alice, full)), credit);
        uint256 weth = _reserveOf(KELP, WETH, CORE);
        assertTrue(spoke.getReserveConfig(weth).frozen, "Aave froze the Spoke's WETH");
        vm.prank(alice);
        vm.expectRevert();
        adapter.borrow(full.id, weth, 1e15, alice);
        vm.prank(alice);
        adapter.withdraw(key, type(uint128).max, 0, 0, alice);
        assertEq(INonfungiblePositionManager(NPM).ownerOf(uint256(key)), alice, "NFT back");
    }

    // ─── Spokes with no Uniswap v3 pool between two of their own tokens ───

    /// @notice These three Spokes list no two tokens that share a Uniswap v3 pool, so an LP there would have to be
    /// priced from another Spoke. The RiskModule refuses that unless both Spokes liquidate on the same terms; the Main
    /// Spoke's differ from each of theirs.
    function test_ethenaCorrelatedSpoke_pricedFromTheMainSpoke_isRefused() public {
        _refused(ETHENA_CORRELATED, PLUS);
    }

    function test_paxgGoldSpoke_pricedFromTheMainSpoke_isRefused() public {
        _refused(PAXG_GOLD, GLOBAL_DOLLAR);
    }

    function test_paxgPaxosSpoke_pricedFromTheMainSpoke_isRefused() public {
        _refused(PAXG_PAXOS, GLOBAL_DOLLAR);
    }

    function _refused(
        address spoke_,
        address hub_
    ) private {
        IAaveV4Spoke.LiquidationConfig memory a = IAaveV4Spoke(spoke_).getLiquidationConfig();
        IAaveV4Spoke.LiquidationConfig memory b = IAaveV4Spoke(MAIN).getLiquidationConfig();
        assertTrue(a.targetHealthFactor != b.targetHealthFactor, "the two Spokes liquidate on different terms");
        refusal = "liquidationConfig";
        _open(spoke_, hub_, WBTC_WETH_500, MAIN);
        assertFalse(rm.getMarket(full.id).active, "not activated");
    }

    // ─── The lifecycle ───

    function _lifecycle(
        address spoke_,
        address hub_,
        address pool_
    ) private {
        _open(spoke_, hub_, pool_, spoke_);
        assertTrue(rm.getMarket(full.id).active, "market active on Aave's own Spoke");
        assertTrue(debtReserveId != NONE, "the Spoke has a reserve to draw");

        // What the position withdraws, at Aave's prices, against what the LPOracle says it is worth.
        bytes32 key = _mintPosition(alice);
        uint256 snap = vm.snapshotState();
        uint256 withdrawn = _withdrawValue(alice, key);
        vm.revertToState(snap);
        (, uint128 credit) = _pledge(alice, key);
        address account = _account(alice, full);
        assertEq(spoke.getUserSuppliedAssets(full.reserveId, account), credit, "credit supplied to Aave");
        uint256 value = _oracleValue(full, credit);
        emit log_named_decimal_uint("withdraws, USD", withdrawn, 8);
        emit log_named_decimal_uint("LPOracle value, USD", value, 8);
        assertLe(value, withdrawn + withdrawn / 1e6, "never valued above what it withdraws");
        assertGe(value, withdrawn * 95 / 100, "and close to it");

        // Borrow, and no further than the LTV.
        uint256 limit = _debtFor(value * ltv / 10_000);
        vm.prank(alice);
        adapter.borrow(full.id, debtReserveId, limit * 60 / 100, alice);
        assertEq(IERC20(debtToken).balanceOf(alice), limit * 60 / 100, "Aave paid out the Hub's own liquidity");
        vm.prank(alice);
        vm.expectRevert();
        adapter.borrow(full.id, debtReserveId, limit * 45 / 100, alice);

        // Repay and take the NFT back.
        snap = vm.snapshotState();
        uint256 debt = spoke.getUserTotalDebt(debtReserveId, account);
        deal(debtToken, alice, debt);
        vm.startPrank(alice);
        IERC20(debtToken).forceApprove(address(adapter), debt);
        adapter.repay(full.id, debtReserveId, type(uint256).max, alice);
        adapter.withdraw(key, type(uint128).max, 0, 0, alice);
        vm.stopPrank();
        assertEq(INonfungiblePositionManager(NPM).ownerOf(uint256(key)), alice, "NFT back");
        assertEq(full.vt.totalSupply(), 0);
        vm.revertToState(snap);

        // A price fall at Aave's source, then the liquidation.
        vm.prank(alice);
        adapter.borrow(full.id, debtReserveId, limit * 37 / 100, alice);
        _crash();
        uint256 hf = spoke.getUserAccountData(account).healthFactor;
        assertLt(hf, 1e18, "liquidatable");
        debt = spoke.getUserTotalDebt(debtReserveId, account);
        deal(debtToken, liquidator, debt);
        vm.startPrank(liquidator);
        IERC20(debtToken).forceApprove(address(module), debt);
        ILiquidationModule.LiquidationResult memory r = module.liquidate(
            ILiquidationModule.LiquidationParams({
                marketId: full.id,
                debtReserveId: debtReserveId,
                account: account,
                debtToCover: debt,
                minAmount0: 0,
                minAmount1: 0,
                receiver: liquidator
            })
        );
        vm.stopPrank();
        assertGt(r.debtRepaid, 0, "debt repaid");
        uint256 repaidUsd = r.debtRepaid * _price(debtReserveId) / 10 ** IERC20Metadata(debtToken).decimals();
        uint256 paidUsd = _value(r.amount0, r.amount1);
        emit log_named_decimal_uint("debt repaid, USD", repaidUsd, 8);
        emit log_named_decimal_uint("liquidator paid, USD", paidUsd, 8);
        assertGe(paidUsd, repaidUsd, "the liquidator is paid at least the debt it repaid");
        assertLt(spoke.getUserTotalDebt(debtReserveId, account), debt, "the account owes less");
        assertEq(IERC20(token0).balanceOf(address(module)), 0, "module keeps nothing");
        assertEq(IERC20(token1).balanceOf(address(module)), 0);
        assertEq(full.vt.balanceOf(address(module)), 0);
        assertLe(full.vt.totalSupply(), vault.getMarket(full.id).totalCredit, "every vault token backed");
    }

    /// @dev Points the fixture at `spoke_` on `hub_`, priced from `referenceSpoke`, deploys Avana's stack and lists `pool_`.
    function _open(
        address spoke_,
        address hub_,
        address pool_,
        address referenceSpoke
    ) private {
        pool = pool_;
        spoke = IAaveV4Spoke(spoke_);
        (token0, token1) = (IUniswapV3Pool(pool_).token0(), IUniswapV3Pool(pool_).token1());
        aave.hub = hub_;
        aave.cdpSpoke = spoke_;
        aave.lendSpoke = referenceSpoke;
        aave.cdpOracle = spoke.ORACLE();
        aave.lendOracle = IAaveV4Spoke(referenceSpoke).ORACLE();
        oracle = IAaveV4Oracle(aave.lendOracle);
        // The Hub's own rate strategy and fee receiver, as its first asset has them.
        IAaveV4Hub.AssetConfig memory first = IAaveV4Hub(hub_).getAssetConfig(0);
        aave.irStrategy = first.irStrategy;
        aave.treasurySpoke = first.feeReceiver;
        reserve0 = _reserveOf(referenceSpoke, token0, hub_);
        reserve1 = _reserveOf(referenceSpoke, token1, hub_);
        ltv = _ruleLtv(referenceSpoke);
        debtReserveId = _pickDebt(spoke_, hub_);
        if (debtReserveId != NONE) debtToken = spoke.getReserve(debtReserveId).underlying;
        _deployStack(address(new UniswapV3Integration(address(am), NPM, V3_FACTORY)));
        _listPool(bytes32(uint256(uint160(pool_))), IUniswapV3Pool(pool_).tickSpacing());
    }

    /// @dev Step 09's rule, the lower of the two collateral factors, and what the test lists at when that is 0.
    function _ruleLtv(
        address referenceSpoke
    ) private returns (uint16) {
        uint16 a = _factor(referenceSpoke, reserve0);
        uint16 b = _factor(referenceSpoke, reserve1);
        uint16 rule = a < b ? a : b;
        emit log_named_uint("LTV by the lower collateral factor, bps", rule);
        if (rule != 0) return rule;
        uint16 used = a > b ? a : b;
        if (used == 0) used = LTV_BPS;
        emit log_named_uint("listed at, bps", used);
        return used;
    }

    function _factor(
        address referenceSpoke,
        uint256 reserveId
    ) private view returns (uint16) {
        IAaveV4Spoke s = IAaveV4Spoke(referenceSpoke);
        return s.getDynamicReserveConfig(reserveId, s.getReserve(reserveId).dynamicConfigKey).collateralFactor;
    }

    /// @dev The Spoke's reserve of `token`, the one on `hub_` when it lists the token on two Hubs.
    function _reserveOf(
        address spoke_,
        address token,
        address hub_
    ) private view returns (uint256 id) {
        id = NONE;
        uint256 n = IAaveV4Spoke(spoke_).getReserveCount();
        for (uint256 r; r < n; ++r) {
            IAaveV4Spoke.Reserve memory res = IAaveV4Spoke(spoke_).getReserve(r);
            if (res.underlying != token) continue;
            if (res.hub == hub_) return r;
            if (id == NONE) id = r;
        }
        require(id != NONE, "the Spoke does not list the token");
    }

    /// @dev A reserve of the Spoke that can be drawn now: borrowable, not paused or frozen, with room under Aave's draw cap and
    /// at least $100,000 of liquidity on its Hub, and priced by another source than one of the pool tokens, so that token can
    /// fall against the debt. One on `hub_` is preferred.
    function _pickDebt(
        address spoke_,
        address hub_
    ) private view returns (uint256 id) {
        id = NONE;
        IAaveV4Oracle o = IAaveV4Oracle(IAaveV4Spoke(spoke_).ORACLE());
        uint256 n = IAaveV4Spoke(spoke_).getReserveCount();
        for (uint256 r; r < n; ++r) {
            IAaveV4Spoke.Reserve memory res = IAaveV4Spoke(spoke_).getReserve(r);
            IAaveV4Spoke.ReserveConfig memory rc = IAaveV4Spoke(spoke_).getReserveConfig(r);
            if (!rc.borrowable || rc.paused || rc.frozen) continue;
            IAaveV4Hub.SpokeConfig memory sc = IAaveV4Hub(res.hub).getSpokeConfig(res.assetId, spoke_);
            if (sc.drawCap == 0 || !sc.active || sc.halted) continue;
            uint256 liquidityUsd =
                IAaveV4Hub(res.hub).getAssetLiquidity(res.assetId) * o.getReservePrice(r) / 10 ** res.decimals / 1e8;
            if (liquidityUsd < 100_000) continue;
            // Aave's own draw cap on the Spoke, in whole tokens, must leave room.
            uint256 owed = IAaveV4Hub(res.hub).getSpokeTotalOwed(res.assetId, spoke_) / 10 ** res.decimals;
            if (owed + 100_000 * 1e8 / o.getReservePrice(r) >= sc.drawCap) continue;
            address source = o.getReserveSource(r);
            if (source == oracle.getReserveSource(reserve0) && source == oracle.getReserveSource(reserve1)) continue;
            if (res.hub == hub_) return r;
            if (id == NONE) id = r;
        }
    }

    function _mintPosition(
        address who
    ) private returns (bytes32 key) {
        uint256 a0 = _amountOf(reserve0, token0);
        uint256 a1 = _amountOf(reserve1, token1);
        deal(token0, who, a0);
        deal(token1, who, a1);
        vm.startPrank(who);
        IERC20(token0).forceApprove(NPM, a0);
        IERC20(token1).forceApprove(NPM, a1);
        (uint256 id,,,) = INonfungiblePositionManager(NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: token0,
                    token1: token1,
                    fee: IUniswapV3Pool(pool).fee(),
                    tickLower: full.lower,
                    tickUpper: full.upper,
                    amount0Desired: a0,
                    amount1Desired: a1,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: who,
                    deadline: block.timestamp
                })
            );
        INonfungiblePositionManager(NPM).setApprovalForAll(address(vault), true);
        vm.stopPrank();
        deal(token0, who, 0);
        deal(token1, who, 0);
        key = bytes32(id);
    }

    /// @dev What the owner is paid for the whole position on Uniswap itself, at Aave's prices.
    function _withdrawValue(
        address owner,
        bytes32 key
    ) private returns (uint256) {
        (,,,,,,, uint128 liquidity,,,,) = INonfungiblePositionManager(NPM).positions(uint256(key));
        vm.startPrank(owner);
        INonfungiblePositionManager(NPM)
            .decreaseLiquidity(
                INonfungiblePositionManager.DecreaseLiquidityParams({
                    tokenId: uint256(key), liquidity: liquidity, amount0Min: 0, amount1Min: 0, deadline: block.timestamp
                })
            );
        (uint256 amount0, uint256 amount1) = INonfungiblePositionManager(NPM)
            .collect(
                INonfungiblePositionManager.CollectParams({
                    tokenId: uint256(key),
                    recipient: owner,
                    amount0Max: type(uint128).max,
                    amount1Max: type(uint128).max
                })
            );
        vm.stopPrank();
        return _value(amount0, amount1);
    }

    /// @dev The price of every pool token whose source is not the debt's falls 40% at that source.
    function _crash() private {
        address debtSource = IAaveV4Oracle(aave.cdpOracle).getReserveSource(debtReserveId);
        address[2] memory sources = [oracle.getReserveSource(reserve0), oracle.getReserveSource(reserve1)];
        for (uint256 i; i < 2; ++i) {
            if (sources[i] == debtSource || (i == 1 && sources[1] == sources[0])) continue;
            int256 p = IForkChainlinkFeed(sources[i]).latestAnswer();
            vm.mockCall(sources[i], abi.encodeWithSignature("latestAnswer()"), abi.encode(p * 60 / 100));
        }
    }

    // ─── Prices ───

    /// @dev The Spoke's own 8-decimal price of one of its reserves.
    function _price(
        uint256 reserveId
    ) private view returns (uint256) {
        return IAaveV4Oracle(aave.cdpOracle).getReservePrice(reserveId);
    }

    function _amountOf(
        uint256 reserveId,
        address token
    ) private view returns (uint256) {
        return SIDE_USD * 1e8 * 10 ** IERC20Metadata(token).decimals() / oracle.getReservePrice(reserveId);
    }

    function _value(
        uint256 amount0,
        uint256 amount1
    ) private view returns (uint256) {
        return amount0 * oracle.getReservePrice(reserve0) / 10 ** IERC20Metadata(token0).decimals() + amount1
            * oracle.getReservePrice(reserve1) / 10 ** IERC20Metadata(token1).decimals();
    }

    /// @dev Raw debt-token amount worth `usd` (8 decimals) at the Spoke's price.
    function _debtFor(
        uint256 usd
    ) private view returns (uint256) {
        return usd * 10 ** IERC20Metadata(debtToken).decimals() / _price(debtReserveId);
    }

    // ─── The fixture's part ───

    function _ltv() internal view override returns (uint16) {
        return ltv;
    }

    function _lendReserve(
        address token
    ) internal view override returns (uint256) {
        return token == token0 ? reserve0 : reserve1;
    }

    function _poolTokens() internal view override returns (address, address) {
        return (token0, token1);
    }

    function _mint(
        address,
        int24,
        int24,
        uint256
    ) internal pure override returns (bytes32, uint256, uint256) {
        revert("unused");
    }

    function _removeAll(
        address,
        bytes32
    ) internal pure override returns (uint256, uint256) {
        revert("unused");
    }

    function _poolSqrt() internal view override returns (uint160 s) {
        (s,,,,,,) = IUniswapV3Pool(pool).slot0();
    }

    function _swapTo(
        uint160
    ) internal pure override {
        revert("unused");
    }
}
