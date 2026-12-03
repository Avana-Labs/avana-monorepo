// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ICLFactory} from "../../src/dependencies/aerodrome/ICLFactory.sol";
import {IUniswapV2Factory} from "../../src/dependencies/uniswap-v2/IUniswapV2Factory.sol";
import {IUniswapV2Pair} from "../../src/dependencies/uniswap-v2/IUniswapV2Pair.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {IUniswapV4PositionManager} from "../../src/dependencies/uniswap-v4/IUniswapV4PositionManager.sol";
import {INonfungiblePositionManager} from "../../src/dependencies/uniswap/INonfungiblePositionManager.sol";
import {SlipstreamIntegration} from "../../src/integrations/SlipstreamIntegration.sol";
import {UniswapV2Integration} from "../../src/integrations/UniswapV2Integration.sol";
import {UniswapV2Positions} from "../../src/integrations/UniswapV2Positions.sol";
import {UniswapV3Integration} from "../../src/integrations/UniswapV3Integration.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {UniswapV4State} from "../../src/integrations/UniswapV4State.sol";
import {ILPVault} from "../../src/interfaces/ILPVault.sol";
import {ClTickMath} from "../../src/libraries/ClTickMath.sol";
import {ForkConstants} from "../utils/fixtures/ForkConstants.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {Test} from "forge-std/Test.sol";

interface IForkV3PoolFactory {
    function getPool(
        address token0,
        address token1,
        uint24 fee
    ) external view returns (address);
}

interface IForkV4Mint is IUniswapV4PositionManager {
    function nextTokenId() external view returns (uint256);
}

interface IForkPermit2 {
    function approve(
        address token,
        address spender,
        uint160 amount,
        uint48 expiration
    ) external;
}

interface IForkSlipstreamMint {
    struct MintParams {
        address token0;
        address token1;
        int24 tickSpacing;
        int24 tickLower;
        int24 tickUpper;
        uint256 amount0Desired;
        uint256 amount1Desired;
        uint256 amount0Min;
        uint256 amount1Min;
        address recipient;
        uint256 deadline;
        uint160 sqrtPriceX96;
    }

    function mint(
        MintParams calldata params
    ) external payable returns (uint256 tokenId, uint128, uint256, uint256);
}

/// @notice Mint a test position in each deployed AMM, pledge it to a fresh Avana vault and unwind it in two parts.
contract AmmCustodyForkTest is Test {
    using SafeERC20 for IERC20;

    uint256 private constant MARKET = 1;
    uint64 private constant ADAPTER_ROLE = 11;
    uint64 private constant UNWIND_ROLE = 12;

    address private constant ETH_USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address private constant ETH_USDT = 0xdAC17F958D2ee523a2206206994597C13D831ec7;
    address private constant ETH_WBTC = 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599;
    address private constant V2_FACTORY = 0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f;
    address private constant V3_FACTORY = 0x1F98431c8aD98523631AE4a59f267346ea31F984;
    address private constant V3_MANAGER = 0xC36442b4a4522E871399CD717aBDD847Ab11FE88;
    address private constant V4_MANAGER = 0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e;
    address private constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address private constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address private constant BASE_WETH = 0x4200000000000000000000000000000000000006;

    address private immutable adapter = makeAddr("fork adapter");
    address private immutable liquidator = makeAddr("fork liquidator");
    address private immutable account = makeAddr("fork collateral account");
    address private immutable recipient = makeAddr("fork unwind recipient");

    function test_ethereumV2CustodyAndUnwind() public {
        _fork("RPC_MAINNET", ForkConstants.mainnetForkBlock(), 1);
        address pool = IUniswapV2Factory(V2_FACTORY).getPair(ETH_USDC, ETH_WBTC);
        assertGt(pool.code.length, 0);
        IUniswapV2Pair pair = IUniswapV2Pair(pool);
        (uint112 reserve0, uint112 reserve1,) = pair.getReserves();
        // WBTC sorts before USDC in this pair.
        uint256 amount0 = 1e6;
        uint256 amount1 = amount0 * uint256(reserve1) / reserve0;
        deal(pair.token0(), address(this), amount0);
        deal(pair.token1(), address(this), amount1);
        IERC20(pair.token0()).safeTransfer(pool, amount0);
        IERC20(pair.token1()).safeTransfer(pool, amount1);
        uint256 lp = pair.mint(address(this));
        assertGt(lp, 0);

        UniswapV2Positions positions = new UniswapV2Positions(V2_FACTORY);
        IERC20(pool).forceApprove(address(positions), lp);
        uint256 id = positions.wrap(pool, lp, address(this));
        AccessManager manager = new AccessManager(address(this));
        ILPVault vault = new UniswapV2Integration(address(manager), address(positions), V2_FACTORY);
        vault.listMarket(MARKET, _poolKey(pool), ClTickMath.MIN_TICK, ClTickMath.MAX_TICK);
        _checkCustodyAndUnwind(manager, vault, IERC721(address(positions)), id, bytes32(id));
        (, uint256 remainingLp) = positions.positions(id);
        assertEq(remainingLp, 0, "unwind burned all pair LP");
        _checkNoLiveLiquidity(vault, bytes32(id));
    }

    function test_ethereumV3CustodyAndUnwind() public {
        _fork("RPC_MAINNET", ForkConstants.mainnetForkBlock(), 1);
        uint24 fee = 100;
        address pool = IForkV3PoolFactory(V3_FACTORY).getPool(ETH_USDC, ETH_USDT, fee);
        assertGt(pool.code.length, 0);
        _fund(ETH_USDC, V3_MANAGER, 10_000e6);
        _fund(ETH_USDT, V3_MANAGER, 10_000e6);
        (uint256 id, uint128 liquidity,,) = INonfungiblePositionManager(V3_MANAGER)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: ETH_USDC,
                    token1: ETH_USDT,
                    fee: fee,
                    tickLower: -1000,
                    tickUpper: 1000,
                    amount0Desired: 10_000e6,
                    amount1Desired: 10_000e6,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: address(this),
                    deadline: block.timestamp
                })
            );
        assertGt(liquidity, 0);
        AccessManager manager = new AccessManager(address(this));
        ILPVault vault = new UniswapV3Integration(address(manager), V3_MANAGER, V3_FACTORY);
        vault.listMarket(MARKET, _poolKey(pool), -1000, 1000);
        _checkCustodyAndUnwind(manager, vault, IERC721(V3_MANAGER), id, bytes32(id));
        _checkNoLiveLiquidity(vault, bytes32(id));
    }

    function test_ethereumV4CustodyAndUnwind() public {
        _fork("RPC_MAINNET", ForkConstants.mainnetForkBlock(), 1);
        IForkV4Mint positionManager = IForkV4Mint(V4_MANAGER);
        UniswapV4PoolKey memory pool = UniswapV4PoolKey(ETH_USDC, ETH_USDT, 100, 1, address(0));
        bytes32 poolId = keccak256(abi.encode(pool));
        (uint160 sqrtPrice,) = UniswapV4State.slot0(IUniswapV4PoolManager(positionManager.poolManager()), poolId);
        assertGt(sqrtPrice, 0, "existing v4 pool");
        _fund(ETH_USDC, PERMIT2, 10_000e6);
        _fund(ETH_USDT, PERMIT2, 10_000e6);
        IForkPermit2(PERMIT2).approve(ETH_USDC, V4_MANAGER, 10_000e6, uint48(block.timestamp));
        IForkPermit2(PERMIT2).approve(ETH_USDT, V4_MANAGER, 10_000e6, uint48(block.timestamp));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(
            pool,
            int24(-1000),
            int24(1000),
            uint256(1e11),
            uint128(10_000e6),
            uint128(10_000e6),
            address(this),
            bytes("")
        );
        params[1] = abi.encode(ETH_USDC, ETH_USDT);
        uint256 id = positionManager.nextTokenId();
        // PositionManager MINT_POSITION followed by SETTLE_PAIR.
        positionManager.modifyLiquidities(abi.encode(hex"020d", params), block.timestamp);
        AccessManager manager = new AccessManager(address(this));
        UniswapV4Integration vault = new UniswapV4Integration(address(manager), V4_MANAGER);
        assertEq(vault.registerPool(pool), poolId);
        vault.listMarket(MARKET, poolId, -1000, 1000);
        _checkCustodyAndUnwind(manager, vault, IERC721(V4_MANAGER), id, bytes32(id));
        _checkNoLiveLiquidity(vault, bytes32(id));
    }

    function test_baseSlipstreamCustodyAndUnwind() public {
        _fork("RPC_BASE", ForkConstants.baseForkBlock(), 8453);
        // Aerodrome publishes generations 0–2 in slipstream and generation 3 in cl-base.json.
        address[4] memory factories = [
            0x5e7BB104d84c7CB9B682AaC2F3d509f5F406809A,
            0xaDe65c38CD4849aDBA595a4323a8C7DdfE89716a,
            0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef,
            0x9CB220581b91b0C83223012FE69688b92aD07a76
        ];
        address[4] memory managers = [
            0x827922686190790b37229fd06084350E74485b72,
            0xa990C6a764b73BF43cee5Bb40339c3322FB9D55F,
            0xe1f8cd9AC4e4A65F54f38a5CdAfCA44f6dD68b53,
            0x4857DB576eE0e45F10525eC59527BfD10beeC60b
        ];
        int24 spacing = 100;
        address pool = ICLFactory(factories[0]).getPool(BASE_WETH, BASE_USDC, spacing);
        assertGt(pool.code.length, 0);
        _fund(BASE_WETH, managers[0], 5 ether);
        _fund(BASE_USDC, managers[0], 10_000e6);
        (uint256 id, uint128 liquidity,,) = IForkSlipstreamMint(managers[0])
            .mint(
                IForkSlipstreamMint.MintParams({
                    token0: BASE_WETH,
                    token1: BASE_USDC,
                    tickSpacing: spacing,
                    tickLower: -210_000,
                    tickUpper: -190_000,
                    amount0Desired: 5 ether,
                    amount1Desired: 10_000e6,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: address(this),
                    deadline: block.timestamp,
                    sqrtPriceX96: 0
                })
            );
        assertGt(liquidity, 0);
        AccessManager manager = new AccessManager(address(this));
        SlipstreamIntegration vault = new SlipstreamIntegration(address(manager), managers, factories);
        vault.listMarket(MARKET, _poolKey(pool), -210_000, -190_000);
        bytes32 key = vault.positionKeyOf(0, id);
        _checkCustodyAndUnwind(manager, vault, IERC721(managers[0]), id, key);
        _checkNoLiveLiquidity(vault, key);
    }

    function _checkCustodyAndUnwind(
        AccessManager manager,
        ILPVault vault,
        IERC721 nft,
        uint256 id,
        bytes32 key
    ) private {
        bytes4[] memory adapterSelectors = new bytes4[](2);
        adapterSelectors[0] = ILPVault.pledge.selector;
        adapterSelectors[1] = ILPVault.release.selector;
        manager.setTargetFunctionRole(address(vault), adapterSelectors, ADAPTER_ROLE);
        bytes4[] memory unwindSelectors = new bytes4[](1);
        unwindSelectors[0] = ILPVault.unwind.selector;
        manager.setTargetFunctionRole(address(vault), unwindSelectors, UNWIND_ROLE);
        manager.grantRole(ADAPTER_ROLE, adapter, 0);
        manager.grantRole(UNWIND_ROLE, liquidator, 0);

        assertEq(nft.ownerOf(id), address(this));
        nft.approve(address(vault), id);
        vm.prank(adapter);
        uint128 credit = vault.pledge(address(this), account, MARKET, key);
        assertGt(credit, 1, "nonzero credit to unwind");
        assertEq(nft.ownerOf(id), address(vault));
        assertEq(vault.getPosition(key).account, account);
        assertEq(vault.accountCredit(account, MARKET), credit);

        _unwind(vault, key, credit / 2);
        ILPVault.Position memory rest = vault.getPosition(key);
        assertGt(rest.credit, 0, "partial unwind leaves credit");
        assertLt(rest.credit, credit);
        assertEq(nft.ownerOf(id), address(vault));
        _unwind(vault, key, rest.credit);
        assertEq(vault.getPosition(key).liquidity, 0);
        assertEq(vault.accountCredit(account, MARKET), 0);

        vm.prank(adapter);
        assertEq(vault.release(key, address(this)), 0);
        assertEq(nft.ownerOf(id), address(this));
        assertEq(vault.getPosition(key).account, address(0));
        assertEq(vault.positionsOf(account).length, 0);
    }

    function _unwind(
        ILPVault vault,
        bytes32 key,
        uint128 credit
    ) private {
        ILPVault.Market memory market = vault.getMarket(MARKET);
        IERC20 token0 = IERC20(market.token0);
        IERC20 token1 = IERC20(market.token1);
        uint256 before0 = token0.balanceOf(recipient);
        uint256 before1 = token1.balanceOf(recipient);
        vm.prank(liquidator);
        (uint128 removed, uint128 debited, uint256 amount0, uint256 amount1) =
            vault.unwind(key, credit, 1, 1, recipient);
        assertGt(removed, 0);
        assertGe(debited, credit);
        assertEq(token0.balanceOf(recipient) - before0, amount0);
        assertEq(token1.balanceOf(recipient) - before1, amount1);
        assertEq(vault.accountCredit(account, MARKET), market.totalCredit - debited);
    }

    function _checkNoLiveLiquidity(
        ILPVault vault,
        bytes32 key
    ) private view {
        (,,, uint128 live) = vault.positionInfo(key);
        assertEq(live, 0, "underlying position drained");
    }

    function _fund(
        address token,
        address spender,
        uint256 amount
    ) private {
        deal(token, address(this), amount);
        IERC20(token).forceApprove(spender, amount);
    }

    function _fork(
        string memory rpcEnv,
        uint256 pin,
        uint256 chainId
    ) private {
        string memory rpc = vm.envOr(rpcEnv, string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc, pin);
        assertEq(block.chainid, chainId);
        assertEq(block.number, pin);
    }

    function _poolKey(
        address pool
    ) private pure returns (bytes32) {
        return bytes32(uint256(uint160(pool)));
    }
}
