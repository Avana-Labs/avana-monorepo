// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAllowanceTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/IAllowanceTransfer.sol";
import {
    VolatileFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {UniswapV4PoolActor} from "../../script/deploy/local/UniswapV4PoolActor.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {LoopHook} from "../../src/hooks/LoopHook.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {UniswapV2RealPoolForkTest, UniswapV3RealPoolForkTest, UniswapV4RealPoolForkTest} from "./RealPools.fork.t.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";

interface IForkV4Initialize {
    function initialize(
        UniswapV4PoolKey memory key,
        uint160 sqrtPriceX96
    ) external returns (int24 tick);
}

/// @notice The real-pool suite with nothing of Aave deployed: Avana's contracts go onto Aave's own Core Hub and Main
/// Spoke as they stand on mainnet at the pin. Aave's executor lists each VaultToken on the Core Hub and as a Main Spoke
/// reserve priced by its LPOracle, and enables the AaveAdapter as a position manager, through Aave's configurators.
/// The debt is the Main Spoke's own USDC reserve, drawn from the Core Hub's own liquidity.
contract UniswapV3LiveAaveForkTest is UniswapV3RealPoolForkTest {
    function _deployAaveWithMainnetFeeds() internal override {
        _useLiveAave();
    }
}

contract UniswapV4LiveAaveForkTest is UniswapV4RealPoolForkTest {
    function _deployAaveWithMainnetFeeds() internal override {
        _useLiveAave();
    }
}

contract UniswapV2LiveAaveForkTest is UniswapV2RealPoolForkTest {
    function _deployAaveWithMainnetFeeds() internal override {
        _useLiveAave();
    }
}

/// @notice A pool of Avana's LoopHook on the canonical PoolManager, native ETH/USDC with the dynamic fee, opened at
/// Aave's fair price and listed on Aave's own Core Hub and Main Spoke. The hook, its executor and the pool are new;
/// the PoolManager, PositionManager, Permit2, Universal Router and all of Aave are the ones on mainnet.
contract UniswapV4HookedLiveAaveForkTest is UniswapV4RealPoolForkTest {
    address internal constant UNIVERSAL_ROUTER = 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af;
    address internal constant V3_USDC_WETH = 0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640;
    /// @dev v4-core `Hooks`: before and after add liquidity, before swap.
    uint160 internal constant HOOK_FLAGS = (1 << 11) | (1 << 10) | (1 << 7);
    uint24 internal constant DYNAMIC_FEE = 0x800000;

    LoopHook internal hook;

    function setUp() public override {
        _forkMainnet();
        _deployAaveWithMainnetFeeds();
        am = new AccessManager(address(this));
        UniswapV4Integration v4 = new UniswapV4Integration(address(am), POSM);
        pm = IUniswapV4PoolManager(v4.POOL_MANAGER());
        _deployStack(address(v4));

        address hookAddress = address(uint160(0x4444) << 144 | HOOK_FLAGS);
        LoopExecutor executor = new LoopExecutor(
            hookAddress, address(adapter), UNIVERSAL_ROUTER, IAllowanceTransfer(PERMIT2), V3_USDC_WETH
        );
        deployCodeTo(
            "LoopHook.sol:LoopHook",
            abi.encode(address(pm), address(adapter), address(executor), uint256(1), address(am)),
            hookAddress
        );
        hook = LoopHook(hookAddress);
        v4.setHookApproval(hookAddress, true);

        poolKey = UniswapV4PoolKey(address(0), USDC, DYNAMIC_FEE, 10, hookAddress);
        IForkV4Initialize(address(pm)).initialize(poolKey, _fairSqrt());
        // Uniswap Labs' Ethereum ETH/USDC VolatilePair parameters.
        hook.setVolatileFeeConfig(
            poolKey,
            VolatileFeeConfig({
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
            })
        );
        poolId = v4.registerHookedPool(poolKey);
        _listPool(poolId, 10);
        actor = new UniswapV4PoolActor(address(pm));
        vm.deal(address(actor), 10_000_000 ether);
        deal(USDC, address(actor), 1e17);
        // The pool is new: one wallet gives it depth, and its NFT is the position that already exists.
        _mint(makeAddr("firstLp"), full.lower, full.upper, 5_000_000);
    }

    function _deployAaveWithMainnetFeeds() internal override {
        _useLiveAave();
    }
}
