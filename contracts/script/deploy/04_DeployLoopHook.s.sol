// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {
    StableFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/stable/interfaces/IStableFeeConfiguration.sol";
import {
    VolatileFeeConfig
} from "../../dependencies/uniswap-v4-hooks-public-d75a8bf/src/volatile/interfaces/IVolatileFeeConfiguration.sol";
import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {IUniswapV4PoolManager, UniswapV4PoolKey} from "../../src/dependencies/uniswap-v4/IUniswapV4PoolManager.sol";
import {LoopExecutor} from "../../src/hooks/LoopExecutor.sol";
import {UniswapV4State} from "../../src/integrations/UniswapV4State.sol";
import {ILoopExecutor} from "../../src/interfaces/ILoopExecutor.sol";
import {ILoopHook} from "../../src/interfaces/ILoopHook.sol";
import {IUniswapV4Integration} from "../../src/interfaces/IUniswapV4Integration.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {AccessOperations, IAccessManagerOps} from "./lib/AccessOperations.sol";
import {AvanaAccess} from "./lib/AvanaAccess.sol";
import {CoreRecord} from "./lib/CoreRecord.sol";
import {CoreStack} from "./lib/DeployTypes.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {console2} from "forge-std/console2.sol";
import {CREATE3} from "solady/utils/CREATE3.sol";

/// @notice `PoolManager.initialize` (v4-core v4.0.0; `Currency` and `IHooks` are addresses).
interface IV4PoolInitialize {
    function initialize(
        UniswapV4PoolKey memory key,
        uint160 sqrtPriceX96
    ) external returns (int24 tick);
}

/// @title DeployLoopHook
/// @notice Step 4: the LoopHook and its LoopExecutor for the Uniswap v4 integration named by `loopHook.integrationId`,
/// and its Loop pools (`loopHook.pools`: one per pair the listing config lists, every pool at a dynamic fee, a pegged
/// pair in StablePair mode and any other pair in VolatilePair mode, with Uniswap Labs' default parameters).
/// - The executor and then the hook, CREATE3-deployed in 03's namespace; the hook at a salt mined so its address carries
///   exactly the before-add-liquidity, after-add-liquidity and before-swap flags, the executor built with that address.
///   The executor swaps through the Universal Router (`loopHook.universalRouter`; on a local chain without one, the
///   `local/UniversalRouterStandIn` this step deploys, with `loopHook.v3Factory` for its v3 command) with Permit2, and
///   flash-borrows from `loopHook.flashPool`.
/// - Each pool initialized on the PoolManager at the square-root price of its two tokens' `prices` (8 decimals) and
///   decimals (permissionless); a pool not registered yet whose price is not within 0.1% of that (someone initialized it
///   first, elsewhere) stops the step. A StablePair pool's reference price is the same price.
/// - The operation `loop-hook-roles` the DAO sends at once as the manager's admin: the LPVault's `setHookApproval` and
///   `registerHookedPool` and the hook's two fee setters and `setRoutedDebtAssetApproval` to the governance role, and
///   the LPVault's revoke-only `revokeHook` and the hook's revoke-only `revokeRoutedDebtAsset` to the tighten role
///   (`AvanaAccess`).
/// - The operation `loop-hook` for the governance Safe: approve the hook on the LPVault, approve each routed debt asset
///   (`loopHook.routedDebtAssets`, GHO first: a debt asset outside a pool that loops route into both pool tokens), set
///   each pool's fee mode, then register each pool, in that order (a pool registers only with its fee set).
/// Writes `deployments-local/<network>/loop-hook.json` (the hook, the executor, the router and, under `pools.<name>`,
/// each pool's key, mode and `PoolId`), which the listing config references (`$loop-hook:`): `09_ListMarkets` lists the
/// pools once `05_ExecuteOperations` has run `loop-hook`.
/// @dev A rerun keeps the contracts at their addresses, initializes no pool twice and proposes only what is not on chain
/// yet. On anvil with `AVANA_SCHEDULE`, the DAO's operation is sent and the Safe's scheduled; elsewhere both are written
/// for their signers, and the Safe's operation is written once the DAO's roles are on chain.
/// Run: `script/deploy/step.sh 04-loop-hook`, then after the governance delay `04-execute-loop-hook`.
contract DeployLoopHook is AccessOperations, CoreRecord {
    /// @dev v4-core `Hooks` flags of the LoopHook: before add liquidity (bit 11), after add liquidity (bit 10) and
    /// before swap (bit 7), and the mask of all fourteen flag bits.
    uint160 internal constant HOOK_FLAGS = (1 << 11) | (1 << 10) | (1 << 7);
    uint160 internal constant FLAG_MASK = (1 << 14) - 1;
    /// @dev Salts tried before giving up: one in 16,384 addresses matches, so a million fail with odds below e^-61.
    uint256 internal constant MAX_SALT_SEARCH = 1_000_000;
    /// @dev v4-core `LPFeeLibrary.DYNAMIC_FEE_FLAG`.
    uint24 internal constant DYNAMIC_FEE = 1 << 23;
    /// @dev Most distance, in basis points of the square-root price (about twice that in price), between a pool's price
    /// and its configured initial price before it is registered: a pool someone else initialized elsewhere is refused.
    uint256 internal constant INIT_PRICE_TOLERANCE_BPS = 10;

    string internal cfg;
    address internal manager;

    /// @dev One `loopHook.pools` entry, resolved.
    struct HookedPool {
        string name;
        UniswapV4PoolKey key;
        bytes32 id;
        uint160 sqrtPriceX96;
        ILoopHook.FeeMode mode;
        StableFeeConfig stable;
        VolatileFeeConfig volatile_;
    }

    function run() external {
        cfg = vm.readFile(_configPath(_network()));
        _useCoreNamespace();
        manager = _accessManager();
        CoreStack memory stack = _stackOf(uint32(vm.parseJsonUint(cfg, ".loopHook.integrationId")));
        require(_eq(stack.kind, "uniswap-v4"), "loopHook.integrationId: name a Uniswap v4 integration");
        IUniswapV4Integration v4 = IUniswapV4Integration(stack.lpVault);
        address permit2 = _addr(cfg, ".loopHook.permit2");
        address flashPool = _addr(cfg, ".loopHook.flashPool");
        require(permit2.code.length != 0 && flashPool.code.length != 0, "loopHook: Permit2 and the flash Pool");

        vm.startBroadcast(deployer);
        address router = _router(v4.POOL_MANAGER(), permit2);
        (address hook, bytes32 salt) = _hookSalt();
        address executor = _deployOnce(
            "LoopExecutor",
            bytes.concat(
                _artifact("LoopExecutor.sol", "LoopExecutor"),
                abi.encode(hook, stack.aaveAdapter, router, permit2, flashPool)
            )
        );
        _checkExecutor(executor, [hook, stack.aaveAdapter, router, permit2, flashPool]);
        uint256 gap = vm.parseJsonUint(cfg, ".loopHook.maxTempFeeBlockGap");
        _hook(hook, salt, abi.encode(v4.POOL_MANAGER(), stack.aaveAdapter, executor, gap, manager));
        HookedPool[] memory pools = _pools(hook);
        for (uint256 i = 0; i < pools.length; ++i) {
            (uint160 price,) = UniswapV4State.slot0(IUniswapV4PoolManager(v4.POOL_MANAGER()), pools[i].id);
            if (price != 0) continue;
            // The tick follows from the price.
            // forge-lint: disable-next-line(unused-return)
            IV4PoolInitialize(v4.POOL_MANAGER()).initialize(pools[i].key, pools[i].sqrtPriceX96);
            console2.log("initialized", pools[i].name);
        }
        vm.stopBroadcast();
        _checkInitialPrices(v4, pools);

        _write(stack, [router, hook, executor, flashPool], salt, pools);
        if (_roles(stack.lpVault, hook)) _schedule(v4, hook, pools);
    }

    // ─── Contracts ───

    /// @dev The configured Universal Router; on a local chain with none configured, the stand-in, deployed once.
    function _router(
        address poolManager,
        address permit2
    ) private returns (address router) {
        string memory configured = vm.keyExistsJson(cfg, ".loopHook.universalRouter")
            ? vm.parseJsonString(cfg, ".loopHook.universalRouter")
            : "";
        if (bytes(configured).length != 0) {
            router = _addr(cfg, ".loopHook.universalRouter");
            require(router.code.length != 0, "loopHook.universalRouter has no code");
            return router;
        }
        require(_isLocalChain(block.chainid), "loopHook.universalRouter: the chain's Universal Router");
        router = _predict("UniversalRouterStandIn");
        if (router.code.length != 0) return router;
        router = _deploy3(
            "UniversalRouterStandIn",
            bytes.concat(
                _artifact("UniversalRouterStandIn.sol", "UniversalRouterStandIn"),
                abi.encode(poolManager, permit2, _v3Factory())
            )
        );
        console2.log("UniversalRouterStandIn", router);
    }

    /// @dev The Uniswap v3 factory the stand-in's `V3_SWAP_EXACT_IN` swaps in (`loopHook.v3Factory`); zero without one.
    function _v3Factory() private view returns (address) {
        if (!vm.keyExistsJson(cfg, ".loopHook.v3Factory")) return address(0);
        if (bytes(vm.parseJsonString(cfg, ".loopHook.v3Factory")).length == 0) return address(0);
        return _addr(cfg, ".loopHook.v3Factory");
    }

    /// @dev The first salt of `keccak256(abi.encode(_salt("LoopHook"), n))` whose CREATE3 address carries exactly the
    /// hook's flags, and that address.
    function _hookSalt() private view returns (address hook, bytes32 salt) {
        bytes32 base = _salt("LoopHook");
        for (uint256 n = 0; n < MAX_SALT_SEARCH; ++n) {
            salt = keccak256(abi.encode(base, n));
            hook = CREATE3.predictDeterministicAddress(keccak256(abi.encode(deployer, salt)), address(create3));
            if (uint160(hook) & FLAG_MASK == HOOK_FLAGS) break;
        }
        require(uint160(hook) & FLAG_MASK == HOOK_FLAGS, "no LoopHook salt within the search bound");
        require(hook == create3.predict(deployer, salt), "LoopHook salt off the factory's prediction");
    }

    /// @dev The hook at `hook` (`salt`); kept when already there.
    function _hook(
        address hook,
        bytes32 salt,
        bytes memory args
    ) private {
        if (hook.code.length != 0) {
            console2.log("LoopHook: kept", hook);
            return;
        }
        require(create3.deploy(salt, bytes.concat(_artifact("LoopHook.sol", "LoopHook"), args)) == hook, "LoopHook");
        vm.label(hook, "LoopHook");
        console2.log("LoopHook", hook);
    }

    /// @dev `name` at its address in 03's namespace; kept when already there.
    function _deployOnce(
        string memory name,
        bytes memory initCode
    ) private returns (address a) {
        a = _predict(name);
        if (a.code.length != 0) {
            console2.log(string.concat(name, ": kept"), a);
            return a;
        }
        a = _deploy3(name, initCode);
        console2.log(name, a);
    }

    /// @dev A kept executor must have been built with this run's hook, adapter, router, Permit2 and flash Pool.
    function _checkExecutor(
        address executor,
        address[5] memory expected
    ) private view {
        ILoopExecutor e = ILoopExecutor(executor);
        require(e.HOOK() == expected[0], "LoopExecutor: kept with another hook");
        require(e.ADAPTER() == expected[1], "LoopExecutor: kept with another adapter");
        require(e.ROUTER() == expected[2], "LoopExecutor: kept with another loopHook.universalRouter");
        require(
            address(LoopExecutor(executor).PERMIT2()) == expected[3], "LoopExecutor: kept with another loopHook.permit2"
        );
        require(e.FLASH_POOL() == expected[4], "LoopExecutor: kept with another loopHook.flashPool");
    }

    // ─── Governance ───

    /// @dev The DAO's function roles; returns whether every role is on chain, so the Safe's operation can be checked.
    function _roles(
        address lpVault,
        address hook
    ) private returns (bool ready) {
        Operation memory op = _newOperation("loop-hook-roles", 4);
        bytes4[] memory vaultSelectors = AvanaAccess.uniswapV4GovernanceSelectors();
        bytes4[] memory hookSelectors = AvanaAccess.loopHookGovernanceSelectors();
        if (!_governed(lpVault, vaultSelectors, AvanaRoles.GOVERNANCE_ROLE)) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole, (lpVault, vaultSelectors, AvanaRoles.GOVERNANCE_ROLE)
                ),
                "Uniswap v4 LPVault setHookApproval and registerHookedPool to the governance role"
            );
        }
        bytes4[] memory revokeSelectors = AvanaAccess.uniswapV4TightenSelectors();
        bytes4[] memory hookRevokeSelectors = AvanaAccess.loopHookTightenSelectors();
        if (!_governed(lpVault, revokeSelectors, AvanaRoles.TIGHTEN_ROLE)) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole, (lpVault, revokeSelectors, AvanaRoles.TIGHTEN_ROLE)
                ),
                "Uniswap v4 LPVault revokeHook to the tighten role"
            );
        }
        if (!_governed(hook, hookSelectors, AvanaRoles.GOVERNANCE_ROLE)) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole, (hook, hookSelectors, AvanaRoles.GOVERNANCE_ROLE)
                ),
                "LoopHook setStableFeeConfig, setVolatileFeeConfig and setRoutedDebtAssetApproval to the governance role"
            );
        }
        if (!_governed(hook, hookRevokeSelectors, AvanaRoles.TIGHTEN_ROLE)) {
            _add(
                op,
                manager,
                abi.encodeCall(
                    IAccessManagerOps.setTargetFunctionRole, (hook, hookRevokeSelectors, AvanaRoles.TIGHTEN_ROLE)
                ),
                "LoopHook revokeRoutedDebtAsset to the tighten role"
            );
        }
        if (op.targets.length != 0) {
            address dao = _addr(cfg, ".governance.aaveGovernanceExecutor");
            _writeOperation(manager, dao, op);
            console2.log(op.name, _operationPath(op.name));
            if (vm.envOr("AVANA_SCHEDULE", false)) {
                vm.broadcast(_addr(cfg, ".aaveLocal.payloadsController"));
                IAaveExecutor(dao)
                    .executeTransaction(
                        manager, 0, "", abi.encodeCall(IAccessManagerOps.multicall, (op.payloads)), false
                    );
                console2.log("sent by the DAO through the governance executor", dao);
            }
        }
        ready = _governed(lpVault, vaultSelectors, AvanaRoles.GOVERNANCE_ROLE)
            && _governed(lpVault, revokeSelectors, AvanaRoles.TIGHTEN_ROLE)
            && _governed(hook, hookSelectors, AvanaRoles.GOVERNANCE_ROLE)
            && _governed(hook, hookRevokeSelectors, AvanaRoles.TIGHTEN_ROLE);
        if (!ready) console2.log("loop-hook: waits for the DAO's loop-hook-roles; rerun this step after it");
    }

    function _governed(
        address target,
        bytes4[] memory selectors,
        uint64 role
    ) private view returns (bool) {
        for (uint256 i = 0; i < selectors.length; ++i) {
            if (IAccessManagerOps(manager).getTargetFunctionRole(target, selectors[i]) != role) {
                return false;
            }
        }
        return true;
    }

    /// @dev The Safe's operation: approval, each routed debt asset, the dynamic pool's policy, then each registration
    /// not on chain yet.
    function _schedule(
        IUniswapV4Integration v4,
        address hook,
        HookedPool[] memory pools
    ) private {
        address[] memory routed = vm.keyExistsJson(cfg, ".loopHook.routedDebtAssets")
            ? _addrs(cfg, ".loopHook.routedDebtAssets")
            : new address[](0);
        Operation memory op = _newOperation("loop-hook", 1 + routed.length + 2 * pools.length);
        if (!v4.isApprovedHook(hook)) {
            _add(
                op,
                address(v4),
                abi.encodeCall(IUniswapV4Integration.setHookApproval, (hook, true)),
                "Approve the LoopHook on the Uniswap v4 LPVault"
            );
        }
        for (uint256 i = 0; i < routed.length; ++i) {
            require(routed[i].code.length != 0, "loopHook.routedDebtAssets: an ERC-20 token");
            if (ILoopHook(hook).isRoutedDebtAsset(routed[i])) continue;
            _add(
                op,
                hook,
                abi.encodeCall(ILoopHook.setRoutedDebtAssetApproval, (routed[i], true)),
                string.concat("Approve ", IERC20Metadata(routed[i]).symbol(), " as a routed debt asset of the LoopHook")
            );
        }
        for (uint256 i = 0; i < pools.length; ++i) {
            if (ILoopHook(hook).feeMode(pools[i].id) != ILoopHook.FeeMode.None) continue;
            bool stable = pools[i].mode == ILoopHook.FeeMode.Stable;
            _add(
                op,
                hook,
                stable
                    ? abi.encodeCall(ILoopHook.setStableFeeConfig, (pools[i].key, pools[i].stable))
                    : abi.encodeCall(ILoopHook.setVolatileFeeConfig, (pools[i].key, pools[i].volatile_)),
                string.concat(stable ? "StablePair fee of " : "VolatilePair fee of ", pools[i].name)
            );
        }
        for (uint256 i = 0; i < pools.length; ++i) {
            if (v4.poolKey(pools[i].id).tickSpacing != 0) continue;
            _add(
                op,
                address(v4),
                abi.encodeCall(IUniswapV4Integration.registerHookedPool, (pools[i].key)),
                string.concat("Register ", pools[i].name)
            );
        }
        _scheduleAs(manager, op, _addr(cfg, ".governance.governanceSafe"));
    }

    /// @dev Every pool not registered yet must sit within `INIT_PRICE_TOLERANCE_BPS` of its configured price: the
    /// PoolManager lets anyone initialize a key first, at any price.
    function _checkInitialPrices(
        IUniswapV4Integration v4,
        HookedPool[] memory pools
    ) private view {
        for (uint256 i = 0; i < pools.length; ++i) {
            if (v4.poolKey(pools[i].id).tickSpacing != 0) continue;
            (uint160 price,) = UniswapV4State.slot0(IUniswapV4PoolManager(v4.POOL_MANAGER()), pools[i].id);
            uint256 want = pools[i].sqrtPriceX96;
            uint256 gap = price > want ? price - want : want - price;
            require(
                gap * 10_000 <= want * INIT_PRICE_TOLERANCE_BPS,
                string.concat(pools[i].name, ": initialized at another price than its tokens' prices")
            );
        }
    }

    // ─── Config and output ───

    /// @dev `loopHook.pools`, each a dynamic-fee key on `hook` with its two tokens in address order and its initial
    /// price from the tokens' `prices` and decimals.
    function _pools(
        address hook
    ) private view returns (HookedPool[] memory pools) {
        uint256 n = _count(cfg, ".loopHook.pools");
        require(n != 0, "loopHook.pools is empty");
        pools = new HookedPool[](n);
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".loopHook.pools[", vm.toString(i), "]");
            HookedPool memory p = pools[i];
            p.name = vm.parseJsonString(cfg, string.concat(k, ".name"));
            address a = _addr(cfg, string.concat(k, ".tokens[0]"));
            address b = _addr(cfg, string.concat(k, ".tokens[1]"));
            require(a != b && a != address(0) && b != address(0), string.concat(p.name, ": two ERC-20 tokens"));
            uint256[] memory prices = vm.parseJsonUintArray(cfg, string.concat(k, ".prices"));
            require(prices.length == 2 && prices[0] != 0 && prices[1] != 0, string.concat(p.name, ": two prices"));
            (p.key.currency0, p.key.currency1) = a < b ? (a, b) : (b, a);
            (uint256 p0, uint256 p1) = a < b ? (prices[0], prices[1]) : (prices[1], prices[0]);
            p.sqrtPriceX96 = _sqrtPriceX96(p.key.currency0, p.key.currency1, p0, p1);
            p.key.fee = DYNAMIC_FEE;
            p.key.tickSpacing = int24(int256(vm.parseJsonUint(cfg, string.concat(k, ".tickSpacing"))));
            p.key.hooks = hook;
            p.id = keccak256(abi.encode(p.key));
            string memory mode = vm.parseJsonString(cfg, string.concat(k, ".mode"));
            if (_eq(mode, "stable")) {
                p.mode = ILoopHook.FeeMode.Stable;
                string memory f = string.concat(k, ".stable");
                p.stable = StableFeeConfig({
                    k: uint24(vm.parseJsonUint(cfg, string.concat(f, ".k"))),
                    optimalFeeE6: uint24(vm.parseJsonUint(cfg, string.concat(f, ".optimalFeeE6"))),
                    targetMultiplier: uint8(vm.parseJsonUint(cfg, string.concat(f, ".targetMultiplier"))),
                    referenceSqrtPriceX96: p.sqrtPriceX96
                });
            } else {
                require(_eq(mode, "volatile"), string.concat(p.name, ": mode stable or volatile"));
                p.mode = ILoopHook.FeeMode.Volatile;
                p.volatile_ = _volatileConfig(string.concat(k, ".volatile"));
            }
        }
    }

    function _volatileConfig(
        string memory f
    ) private view returns (VolatileFeeConfig memory c) {
        c.restingSpreadE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".restingSpreadE6")));
        c.backrunCaptureFractionE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".backrunCaptureFractionE6")));
        c.midFadeRateE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".midFadeRateE6")));
        c.maxMidFadeE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".maxMidFadeE6")));
        c.skewRateE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".skewRateE6")));
        c.maxSkewStepE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".maxSkewStepE6")));
        c.maxSkewE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".maxSkewE6")));
        c.backrunThresholdE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".backrunThresholdE6")));
        c.restoreFractionE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".restoreFractionE6")));
        c.restoreThresholdE6 = uint24(vm.parseJsonUint(cfg, string.concat(f, ".restoreThresholdE6")));
    }

    /// @dev The pool price of `currency1` per `currency0` in raw units, from the tokens' 8-decimal prices, as a Q64.96
    /// square root: `sqrt(p0 · 10^d1 / (p1 · 10^d0)) · 2^96`.
    function _sqrtPriceX96(
        address currency0,
        address currency1,
        uint256 p0,
        uint256 p1
    ) private view returns (uint160) {
        uint256 d0 = IERC20Metadata(currency0).decimals();
        uint256 d1 = IERC20Metadata(currency1).decimals();
        return SafeCast.toUint160(Math.sqrt(Math.mulDiv(p0 * 10 ** d1, 1 << 192, p1 * 10 ** d0)));
    }

    function _write(
        CoreStack memory stack,
        address[4] memory addrs,
        bytes32 salt,
        HookedPool[] memory pools
    ) private {
        string memory record = "loop-hook";
        string memory byName;
        for (uint256 i = 0; i < pools.length; ++i) {
            string memory e = string.concat("loop-hook-pool-", vm.toString(i));
            vm.serializeBytes32(e, "poolId", pools[i].id);
            vm.serializeAddress(e, "currency0", pools[i].key.currency0);
            vm.serializeAddress(e, "currency1", pools[i].key.currency1);
            vm.serializeUint(e, "fee", pools[i].key.fee);
            vm.serializeInt(e, "tickSpacing", pools[i].key.tickSpacing);
            vm.serializeUint(e, "sqrtPriceX96", pools[i].sqrtPriceX96);
            vm.serializeString(e, "mode", pools[i].mode == ILoopHook.FeeMode.Stable ? "stable" : "volatile");
            byName = vm.serializeString("loop-hook-pools", pools[i].name, vm.serializeAddress(e, "hooks", addrs[1]));
        }
        vm.serializeString(record, "pools", byName);
        vm.serializeUint(record, "chainId", block.chainid);
        vm.serializeUint(record, "integrationId", stack.integrationId);
        vm.serializeAddress(record, "lpVault", stack.lpVault);
        vm.serializeAddress(record, "aaveAdapter", stack.aaveAdapter);
        vm.serializeAddress(record, "universalRouter", addrs[0]);
        vm.serializeAddress(record, "executor", addrs[2]);
        vm.serializeAddress(record, "flashPool", addrs[3]);
        vm.serializeBytes32(record, "salt", salt);
        vm.writeJson(vm.serializeAddress(record, "hook", addrs[1]), _outputPath(record));
    }
}
