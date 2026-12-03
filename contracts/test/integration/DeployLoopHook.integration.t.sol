// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {AvanaCreate3Factory} from "../../script/deploy/AvanaCreate3Factory.sol";
import {AccessOperations} from "../../script/deploy/lib/AccessOperations.sol";
import {AaveGovernanceExecutorOwnedStandIn} from "../../script/deploy/local/AaveGovernanceExecutorOwnedStandIn.sol";
import {AaveAdapter} from "../../src/AaveAdapter.sol";
import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {UniswapV4Integration} from "../../src/integrations/UniswapV4Integration.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {ClTestToken} from "../utils/fixtures/ClPoolFixture.sol";
import {UniswapV4WorldFixture} from "../utils/fixtures/UniswapV4WorldFixture.sol";
import {MockFlashPool} from "../utils/mocks/FlashloanRepayMocks.sol";
import {LoopTestRiskModule} from "../utils/mocks/LoopHookMocks.sol";
import {AccessManager} from "@openzeppelin/contracts/access/manager/AccessManager.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {LPFeeLibrary} from "@uniswap/v4-core/src/libraries/LPFeeLibrary.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {CREATE3} from "solady/utils/CREATE3.sol";

/// @notice The `run()` every deploy script exposes.
interface ILoopHookDeployStep {
    function run() external;
}

/// @title DeployLoopHookIntegrationTest
/// @notice `04_DeployLoopHook` on a local chain, run as `script/deploy/step.sh 04-loop-hook` and `04-execute-loop-hook`
/// run it on anvil: the executor and the hook land in 03's namespace, the hook at a CREATE3 address carrying exactly its flags, the router stand-in
/// is deployed, both pools are initialized at their tokens' prices, the DAO sends the function roles, the Safe's operation
/// (approval, each pool's fee mode, both registrations) executes after the governance delay, and `loop-hook.json`
/// records the hook and each pool. A rerun changes nothing.
/// @dev The core stack is built directly and recorded in an `avana.json` the step reads, as `03_DeployAvana` writes it.
/// Script contracts are placed with `vm.etch`, as in `DeployScriptsIntegrationTest`.
contract DeployLoopHookIntegrationTest is UniswapV4WorldFixture {
    string internal constant NETWORK = "loop-hook-test";
    string internal constant DIR = "deployments-local/loop-hook-test";
    uint32 internal constant DELAY = 4 days;
    uint160 internal constant FLAGS =
        uint160(Hooks.BEFORE_ADD_LIQUIDITY_FLAG | Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.BEFORE_SWAP_FLAG);

    address internal deployer = makeAddr("deployer");
    address internal controller = makeAddr("payloadsController");
    address internal safe = makeAddr("governanceSafe");
    AaveGovernanceExecutorOwnedStandIn internal executor;
    AccessManager internal manager;
    UniswapV4Integration internal vault;
    AaveAdapter internal adapter;
    MockFlashPool internal flashPool;
    ClTestToken internal usdc;
    ClTestToken internal usdt;
    ClTestToken internal wethToken;
    ClTestToken internal gho;
    AvanaCreate3Factory internal create3Factory;

    function setUp() public {
        _deployV4World();
        executor = new AaveGovernanceExecutorOwnedStandIn(controller);
        manager = new AccessManager(address(this));
        vault = new UniswapV4Integration(address(manager), address(posm));
        adapter = new AaveAdapter(address(new LoopTestRiskModule(address(vault))), address(0));
        flashPool = new MockFlashPool();
        usdc = new ClTestToken("USDC", 6);
        usdt = new ClTestToken("USDT", 6);
        wethToken = new ClTestToken("WETH", 18);
        gho = new ClTestToken("GHO", 18);
        manager.grantRole(AvanaRoles.GOVERNANCE_ROLE, safe, DELAY);
        manager.grantRole(AvanaRoles.ADMIN_ROLE, address(executor), 0);
        manager.renounceRole(AvanaRoles.ADMIN_ROLE, address(this));

        string memory root = string.concat(vm.projectRoot(), "/", DIR);
        if (vm.exists(root)) vm.removeDir(root, true);
        vm.createDir(root, true);
        vm.writeFile(string.concat(root, "/config.json"), _config());
        create3Factory = new AvanaCreate3Factory();
        vm.writeFile(string.concat(root, "/avana.json"), _avana(address(create3Factory)));
        _pinEnv();
    }

    /// @dev Env vars are process-wide and DeployScripts.integration sets the same ones in parallel, so each step run
    /// sets them again right before it reads them.
    function _pinEnv() private {
        vm.setEnv("AVANA_NETWORK", NETWORK);
        vm.setEnv("AVANA_CONFIG", string.concat(DIR, "/config.json"));
        vm.setEnv("AVANA_DEPLOYER", vm.toString(deployer));
        vm.setEnv("AVANA_SCHEDULE", "true");
    }

    /// @dev One test, so nothing else rewrites the shared config.json while a step reads it (forge runs tests in
    /// parallel). It first checks the refusal on a snapshot, then deploys on the untouched state.
    function test_deployLoopHook_deploysApprovesAndRegistersEveryPoolInItsMode() public {
        uint256 clean = vm.snapshotState();
        _refusesAPoolInitializedAtAnotherPrice();
        vm.revertToState(clean);

        _run("04_DeployLoopHook.s.sol:DeployLoopHook");
        string memory record = vm.readFile(string.concat(vm.projectRoot(), "/", DIR, "/loop-hook.json"));
        address hook = vm.parseJsonAddress(record, ".hook");
        address loopExecutor = vm.parseJsonAddress(record, ".executor");
        address router = vm.parseJsonAddress(record, ".universalRouter");
        assertEq(uint160(hook) & uint160(Hooks.ALL_HOOK_MASK), FLAGS, "the address carries exactly the hook's flags");
        assertEq(ILoopHook(hook).ADAPTER(), address(adapter));
        assertEq(ILoopHook(hook).EXECUTOR(), loopExecutor);
        assertEq(ILoopHook(hook).MAX_TEMP_FEE_BLOCK_GAP(), 1);
        assertEq(ILoopExecutor(loopExecutor).HOOK(), hook);
        assertEq(ILoopExecutor(loopExecutor).ROUTER(), router);
        assertEq(ILoopExecutor(loopExecutor).FLASH_POOL(), address(flashPool));
        assertGt(router.code.length, 0, "router stand-in deployed");
        assertEq(manager.getTargetFunctionRole(hook, ILoopHook.setStableFeeConfig.selector), AvanaRoles.GOVERNANCE_ROLE);
        assertEq(
            manager.getTargetFunctionRole(hook, ILoopHook.setVolatileFeeConfig.selector), AvanaRoles.GOVERNANCE_ROLE
        );
        assertEq(
            manager.getTargetFunctionRole(address(vault), vault.registerHookedPool.selector), AvanaRoles.GOVERNANCE_ROLE
        );
        assertEq(
            manager.getTargetFunctionRole(address(vault), vault.setHookApproval.selector), AvanaRoles.GOVERNANCE_ROLE
        );
        assertEq(
            manager.getTargetFunctionRole(address(vault), vault.revokeHook.selector),
            AvanaRoles.TIGHTEN_ROLE,
            "revokeHook takes the immediate risk-reducing role"
        );
        assertEq(
            manager.getTargetFunctionRole(hook, ILoopHook.setRoutedDebtAssetApproval.selector),
            AvanaRoles.GOVERNANCE_ROLE
        );
        assertEq(
            manager.getTargetFunctionRole(hook, ILoopHook.revokeRoutedDebtAsset.selector),
            AvanaRoles.TIGHTEN_ROLE,
            "revokeRoutedDebtAsset takes the immediate risk-reducing role"
        );

        bytes32 stableId = vm.parseJsonBytes32(record, ".pools['USDC-USDT-v4-loop'].poolId");
        bytes32 volatileId = vm.parseJsonBytes32(record, ".pools['WETH-USDC-v4-loop'].poolId");
        assertEq(stableId, keccak256(abi.encode(_key(address(usdc), address(usdt), hook, 1))));
        assertEq(volatileId, keccak256(abi.encode(_key(address(wethToken), address(usdc), hook, 4))));
        assertEq(vm.parseJsonString(record, ".pools['USDC-USDT-v4-loop'].mode"), "stable");
        assertEq(vm.parseJsonString(record, ".pools['WETH-USDC-v4-loop'].mode"), "volatile");
        (uint160 price,) = _slot0V4(_poolKey(address(usdc), address(usdt), hook, 1));
        assertEq(price, 1 << 96, "the stable pair initialized at 1:1");
        (price,) = _slot0V4(_poolKey(address(wethToken), address(usdc), hook, 4));
        // $3,000 WETH (18 decimals) against $1 USDC (6 decimals), in the pool's token order.
        uint256 expected = address(wethToken) < address(usdc)
            ? Math.sqrt(Math.mulDiv(3000e8 * 1e6, 1 << 192, 1e8 * 1e18))
            : Math.sqrt(Math.mulDiv(1e8 * 1e18, 1 << 192, 3000e8 * 1e6));
        assertEq(price, expected, "the volatile pair initialized at its tokens' prices");
        assertFalse(vault.isApprovedHook(hook), "approval waits for the governance delay");

        vm.warp(block.timestamp + DELAY + 1);
        vm.setEnv("AVANA_OPERATIONS", "loop-hook");
        _run("05_ExecuteOperations.s.sol:ExecuteOperations");
        assertTrue(vault.isApprovedHook(hook));
        assertTrue(ILoopHook(hook).isRoutedDebtAsset(address(gho)), "GHO approved as a routed debt asset");
        assertEq(vault.poolKey(stableId).hooks, hook);
        assertEq(vault.poolKey(volatileId).fee, LPFeeLibrary.DYNAMIC_FEE_FLAG);
        assertEq(uint8(ILoopHook(hook).feeMode(stableId)), uint8(ILoopHook.FeeMode.Stable), "pegged pair: StablePair");
        assertEq(
            uint8(ILoopHook(hook).feeMode(volatileId)), uint8(ILoopHook.FeeMode.Volatile), "other pair: VolatilePair"
        );
        (StableFeeConfig memory sc,) = ILoopHook(hook).stableFee(stableId);
        assertEq(sc.referenceSqrtPriceX96, 1 << 96, "the reference is the initial price");
        assertEq(sc.optimalFeeE6, 7);
        assertEq(ILoopHook(hook).quoteFee(stableId, true), 7, "the optimal fee at the reference");
        assertEq(ILoopHook(hook).quoteFee(volatileId, true), 400, "half the resting spread");

        // A rerun keeps the contracts and proposes nothing.
        _run("04_DeployLoopHook.s.sol:DeployLoopHook");
        string memory again = vm.readFile(string.concat(vm.projectRoot(), "/", DIR, "/loop-hook.json"));
        assertEq(vm.parseJsonAddress(again, ".hook"), hook);
        assertEq(vm.parseJsonAddress(again, ".executor"), loopExecutor);

        // A config naming another flash Pool cannot reuse the executor built with the first.
        flashPool = new MockFlashPool();
        vm.writeFile(string.concat(vm.projectRoot(), "/", DIR, "/config.json"), _config());
        address at = makeAddr("04_DeployLoopHook.s.sol:DeployLoopHook");
        _pinEnv();
        vm.expectRevert(bytes("LoopExecutor: kept with another loopHook.flashPool"));
        ILoopHookDeployStep(at).run();
    }

    /// @notice A pool someone else initialized at another price before the step stops it before any registration.
    function _refusesAPoolInitializedAtAnotherPrice() private {
        address hook = _predictedHook();
        pm.initialize(_poolKey(address(usdc), address(usdt), hook, 1), TickMath.getSqrtPriceAtTick(100));
        address at = makeAddr("04_DeployLoopHook.s.sol:DeployLoopHook");
        vm.etch(at, vm.getDeployedCode("04_DeployLoopHook.s.sol:DeployLoopHook"));
        vm.allowCheatcodes(at);
        _pinEnv();
        vm.expectRevert(bytes("USDC-USDT-v4-loop: initialized at another price than its tokens' prices"));
        ILoopHookDeployStep(at).run();
    }

    /// @dev The address `04_DeployLoopHook` mines for the hook in the deployer's namespace.
    function _predictedHook() private view returns (address hook) {
        bytes32 base = keccak256(bytes("avana.v0.1.0-local.LoopHook"));
        for (uint256 n = 0; n < 1_000_000; ++n) {
            bytes32 salt = keccak256(abi.encode(base, n));
            hook = CREATE3.predictDeterministicAddress(keccak256(abi.encode(deployer, salt)), address(create3Factory));
            if (uint160(hook) & uint160(Hooks.ALL_HOOK_MASK) == FLAGS) return hook;
        }
    }

    function _run(
        string memory artifact
    ) private {
        address at = makeAddr(artifact);
        vm.etch(at, vm.getDeployedCode(artifact));
        vm.allowCheatcodes(at);
        _pinEnv();
        ILoopHookDeployStep(at).run();
    }

    function _key(
        address tokenA,
        address tokenB,
        address hook,
        int24 spacing
    ) private pure returns (UniswapV4PoolKey memory k) {
        (address c0, address c1) = tokenA < tokenB ? (tokenA, tokenB) : (tokenB, tokenA);
        k = UniswapV4PoolKey(c0, c1, LPFeeLibrary.DYNAMIC_FEE_FLAG, spacing, hook);
    }

    function _poolKey(
        address tokenA,
        address tokenB,
        address hook,
        int24 spacing
    ) private pure returns (PoolKey memory) {
        return abi.decode(abi.encode(_key(tokenA, tokenB, hook, spacing)), (PoolKey));
    }

    function _avana(
        address factory
    ) private view returns (string memory) {
        return string.concat(
            "{\"deployer\":\"",
            vm.toString(deployer),
            "\",\"release\":\"v0.1.0-local\",\"create3Factory\":\"",
            vm.toString(factory),
            "\",\"accessManager\":\"",
            vm.toString(address(manager)),
            "\",\"integrationIds\":[3],\"integrationKinds\":[\"uniswap-v4\"],\"lpVaults\":[\"",
            vm.toString(address(vault)),
            "\"],\"riskModules\":[\"",
            vm.toString(adapter.RISK_MODULE()),
            "\"],\"liquidationModules\":[\"",
            vm.toString(address(1)),
            "\"],\"aaveAdapters\":[\"",
            vm.toString(address(adapter)),
            "\"],\"flashloanRepays\":[\"",
            vm.toString(address(0)),
            "\"]}"
        );
    }

    function _config() private view returns (string memory) {
        string memory stable =
            string.concat("[\"", vm.toString(address(usdc)), "\",\"", vm.toString(address(usdt)), "\"]");
        string memory volatile_ =
            string.concat("[\"", vm.toString(address(wethToken)), "\",\"", vm.toString(address(usdc)), "\"]");
        return string.concat(
            string.concat(
                "{\"governance\":{\"governanceSafe\":\"",
                vm.toString(safe),
                "\",\"aaveGovernanceExecutor\":\"",
                vm.toString(address(executor)),
                "\"},\"aaveLocal\":{\"payloadsController\":\"",
                vm.toString(controller),
                "\"},\"loopHook\":{\"integrationId\":3,\"universalRouter\":\"\",\"permit2\":\"",
                vm.toString(permit2),
                "\",\"flashPool\":\"",
                vm.toString(address(flashPool)),
                "\",\"maxTempFeeBlockGap\":1,\"routedDebtAssets\":[\"",
                vm.toString(address(gho)),
                "\"],"
            ),
            "\"pools\":[{\"name\":\"USDC-USDT-v4-loop\",\"tokens\":",
            stable,
            ",\"prices\":[100000000,100000000],\"tickSpacing\":1,\"mode\":\"stable\",",
            "\"stable\":{\"k\":11744051,\"optimalFeeE6\":7,\"targetMultiplier\":100}},",
            "{\"name\":\"WETH-USDC-v4-loop\",\"tokens\":",
            volatile_,
            ",\"prices\":[300000000000,100000000],\"tickSpacing\":4,\"mode\":\"volatile\",\"volatile\":{",
            "\"restingSpreadE6\":800,\"backrunCaptureFractionE6\":500000,\"midFadeRateE6\":4000000,",
            "\"maxMidFadeE6\":200,\"skewRateE6\":1000000,\"maxSkewStepE6\":300,\"maxSkewE6\":800,",
            "\"backrunThresholdE6\":500,\"restoreFractionE6\":1000000,\"restoreThresholdE6\":500}}]}}"
        );
    }
}
