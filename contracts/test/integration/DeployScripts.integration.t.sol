// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAccessManagerOps} from "../../script/deploy/lib/AccessOperations.sol";
import {AvanaAccess} from "../../script/deploy/lib/AvanaAccess.sol";
import {DeployInputs} from "../../script/deploy/lib/DeployInputs.sol";
import {OperatorHelperInput} from "../../script/deploy/lib/DeployTypes.sol";
import {AaveGovernanceExecutorOwnedStandIn} from "../../script/deploy/local/AaveGovernanceExecutorOwnedStandIn.sol";
import {AvanaRoles} from "../../src/AvanaRoles.sol";
import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IVaultToken} from "../../src/interfaces/IVaultToken.sol";
import {BandMath} from "../../src/libraries/BandMath.sol";
import {AaveV4Fixture} from "../utils/fixtures/AaveV4Fixture.sol";
import {ClPoolFixture, ClTestToken, IClPool} from "../utils/fixtures/ClPoolFixture.sol";
import {
    CoverageHubSpokeConfig,
    CoverageInterestRateData,
    ICoverageHubConfigurator
} from "../utils/fixtures/CoverageHubFixture.sol";
import {BandTestReferenceSpoke} from "../utils/mocks/BandOracleMocks.sol";
import {MockDebtAsset} from "../utils/mocks/MockDebtAsset.sol";
import {Test} from "forge-std/Test.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";

/// @notice An 8-decimal Chainlink-style feed the AaveOracles read (`latestAnswer`).
contract DeployTestFeed {
    int256 public latestAnswer;

    constructor(
        int256 answer
    ) {
        latestAnswer = answer;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, latestAnswer, block.timestamp, block.timestamp, 1);
    }
}

/// @notice The Spoke configurator calls of the "06 done" setup.
interface IDeployTestSpokeConfigurator {
    struct ReserveConfig {
        uint24 collateralRisk;
        bool paused;
        bool frozen;
        bool borrowable;
        bool receiveSharesEnabled;
    }

    struct DynamicReserveConfig {
        uint16 collateralFactor;
        uint32 maxLiquidationBonus;
        uint16 liquidationFee;
    }

    struct LiquidationConfig {
        uint128 targetHealthFactor;
        uint64 healthFactorForMaxBonus;
        uint16 liquidationBonusFactor;
    }

    function addReserve(
        address spoke,
        address hub,
        uint256 assetId,
        address priceSource,
        ReserveConfig calldata config,
        DynamicReserveConfig calldata dynamicConfig
    ) external returns (uint256);

    function updateLiquidationConfig(
        address spoke,
        LiquidationConfig calldata config
    ) external;
}

/// @notice The `run()` every deploy script exposes.
interface IDeployStep {
    function run() external;
}

/// @notice `DeployInputs._keeperTopUp` on a config given as text.
contract KeeperTopUpCheck is DeployInputs {
    function wallet(
        string memory json
    ) external view returns (address) {
        return _keeperTopUp(json, _addrs(json, ".keepers"), new OperatorHelperInput[](0)).wallet;
    }
}

/// @title DeployScriptsIntegrationTest
/// @notice The step-9 deploy scripts end to end on a local chain: the real Aave V4 (pinned build) with its governance
/// executor stand-in, real Uniswap v3 pools, and every Avana step from `00-factories` to `11-fund-keepers` in order,
/// run as `script/deploy/step.sh` runs them on anvil (the operations scheduled as the governance Safe and executed once
/// the governance delay has passed, the Aave AIPs run through the executor). Each step's gas is logged (`-vv`) for the
/// gas table of script/README.md.
/// @dev Runs in the test's own chain by default and on a fork of a local anvil node with `AVANA_DEPLOY_TEST_RPC`.
/// The scripts read a config this test writes to `deployments-local/deploy-test/` and write their outputs next to
/// it. Aave's side of `06-aave-deployment-aip` (GHO on the Hub, the Lend and CDP Spokes, the credit line) is set up
/// directly: 06 runs on Aave's config engine, which the fixture does not deploy. Script contracts exceed EIP-170, so
/// their runtime code is placed with `vm.etch`.
contract DeployScriptsIntegrationTest is AaveV4Fixture, ClPoolFixture {
    string internal constant NETWORK = "deploy-test";
    string internal constant DIR = "deployments-local/deploy-test";
    uint40 internal constant GHO_DRAW_CAP = 1_000_000;

    address internal deployer = makeAddr("deployer");
    address internal controller = makeAddr("payloadsController");
    address internal tokenMinter = makeAddr("tokenMinter");
    address internal riskSteward = makeAddr("riskSteward");
    address internal topUpWallet = makeAddr("keeperTopUpWallet");
    /// @dev Permit2 stand-in for the borrow router 03 deploys (its constructor only checks that Permit2 has code).
    address internal permit2 = makeAddr("Permit2");

    uint256 internal constant KEEPER_MIN = 1 ether;
    uint256 internal constant KEEPER_TARGET = 3 ether;
    uint256 internal constant TOP_UP_FUNDS = 10 ether;

    AaveGovernanceExecutorOwnedStandIn internal executor;
    address internal nfpm;
    MockDebtAsset internal gho;
    uint256 internal ghoAssetId;
    ClTestToken internal usdc;
    ClTestToken internal usdt;
    ClTestToken internal dai;
    IClPool internal stablePool;
    IClPool internal daiPool;
    DeployTestFeed internal usdFeed;
    /// @dev Aave's main V4 Spoke (on the pinned AaveOracle): the CDP Spoke's reference Spoke, listing the pool tokens.
    BandTestReferenceSpoke internal referenceSpoke;

    struct StepGas {
        string step;
        uint256 gas;
        uint256 txs;
    }

    StepGas[] internal _gas;

    /// @dev Pools the config lists: 2 by default, 1 for the first piece of a deployment made in pieces.
    uint256 internal _listedPools = 2;

    /// @dev The test signs each written operation as the Safe or the DAO, as on mainnet, instead of the scripts.
    bool internal _signFromFiles;

    function setUp() public virtual {
        // `AVANA_DEPLOY_TEST_RPC=http://127.0.0.1:8545` runs the same flow on a fork of a local anvil node.
        string memory rpc = vm.envOr("AVANA_DEPLOY_TEST_RPC", string(""));
        if (bytes(rpc).length != 0) vm.createSelectFork(rpc);
        executor = new AaveGovernanceExecutorOwnedStandIn(controller);
        aaveDao = address(executor);
        _deployAaveV4();
        _deployWorld();
        _aaveDeploymentDone();
        vm.etch(permit2, hex"00");
        _freshOutputs();
        vm.setEnv("AVANA_NETWORK", NETWORK);
        vm.setEnv("AVANA_CONFIG", string.concat(DIR, "/config.json"));
        vm.setEnv("AVANA_DEPLOYER", vm.toString(deployer));
        vm.setEnv("AVANA_SCHEDULE", "true");
    }

    function test_deployScriptsListEveryPoolAsTwoActiveMarkets() public {
        _flow();
    }

    /// @dev Every step in order, in a call of its own: the memory a pass uses is released when it returns.
    function runSteps() external {
        require(msg.sender == address(this));
        _runSteps();
    }

    /// @dev An empty output directory holding the config.
    function _freshOutputs() internal {
        string memory root = string.concat(vm.projectRoot(), "/", DIR);
        if (vm.exists(root)) vm.removeDir(root, true);
        vm.createDir(root, true);
        vm.writeFile(string.concat(root, "/config.json"), _config());
    }

    /// @dev Every step once, on a config naming both pools. The files deriving from this one run another flow: the
    /// scripts read their step from the process environment, so each flow is a file run in a forge process of its own
    /// (`script/test-shard.sh`, `OWN_PROCESS`).
    function _flow() internal virtual {
        _runSteps();
        string memory avana = vm.readFile(_out("avana"));
        IAccessManagerOps manager = IAccessManagerOps(vm.parseJsonAddress(avana, ".accessManager"));
        IRiskModule rm = IRiskModule(vm.parseJsonAddressArray(avana, ".riskModules")[0]);
        address adapter = vm.parseJsonAddressArray(avana, ".aaveAdapters")[0];
        address module = vm.parseJsonAddressArray(avana, ".liquidationModules")[0];
        assertEq(rm.LIQUIDATION_MODULE(), module, "RiskModule names the LiquidationModule");
        assertEq(rm.LP_VAULT(), vm.parseJsonAddressArray(avana, ".lpVaults")[0], "RiskModule names the LPVault");
        assertTrue(vm.parseJsonAddressArray(avana, ".flashloanRepays")[0].code.length != 0, "FlashloanRepay deployed");
        // 03 deploys the borrow router the adapter forwards for, in the same run, with the adapter and FlashloanRepay.
        IAvanaRouter router = IAvanaRouter(IAaveAdapter(adapter).ROUTER());
        assertTrue(address(router).code.length != 0, "borrow router deployed by 03");
        assertEq(address(router.PERMIT2()), permit2, "borrow router Permit2");
        assertEq(router.FEE_SOURCE(), address(rm), "borrow router fee source: the first RiskModule");
        assertEq(uint8(router.targetKind(adapter)), uint8(IAvanaRouter.TargetKind.Adapter), "adapter registered");
        assertEq(
            uint8(router.targetKind(vm.parseJsonAddressArray(avana, ".flashloanRepays")[0])),
            uint8(IAvanaRouter.TargetKind.Operator),
            "FlashloanRepay registered as an operator"
        );
        assertEq(uint8(router.targetKind(nfpm)), uint8(IAvanaRouter.TargetKind.PositionManagerV3), "NFPM registered");

        _checkAccess(manager, rm);
        _checkDebtReserve(rm);
        address[2] memory pools = [address(stablePool), address(daiPool)];
        uint16[2] memory ltvs = [uint16(9000), uint16(8500)];
        // The higher of the two tokens' max bonus on the reference Spoke: USDC/USDT 4.5%, DAI/USDC DAI's 5%.
        uint32[2] memory bonuses = [uint32(10_450), uint32(10_500)];
        IAaveV4Spoke.LiquidationConfig memory lc = IAaveV4Spoke(aave.cdpSpoke).getLiquidationConfig();
        assertEq(lc.targetHealthFactor, 1.05e18, "CDP Spoke target health factor copied from the reference Spoke");
        assertEq(lc.healthFactorForMaxBonus, 0.95e18, "health factor for the max bonus copied");
        assertEq(lc.liquidationBonusFactor, 10_000, "bonus factor copied");
        for (uint256 i = 0; i < 2; ++i) {
            IRiskModule.Market memory f = rm.getMarket(rm.marketsOf(bytes32(uint256(uint160(pools[i])))).fullRange);
            IRiskModule.Market memory c = rm.getMarket(rm.marketsOf(bytes32(uint256(uint160(pools[i])))).customRange);
            assertEq(_reserveBonus(f.reserveId), bonuses[i], "Full range max bonus: the higher token's");
            assertEq(_reserveBonus(c.reserveId), bonuses[i], "Custom range max bonus: the higher token's");
            _checkPool(rm, manager, adapter, module, pools[i], ltvs[i]);
        }
        assertEq(vm.parseJsonUintArray(vm.readFile(_out("markets")), ".marketIds").length, 4, "four markets recorded");
        // 11-fund-keepers: the keeper, below its minimum, is refilled to its target by the top-up wallet only.
        assertEq(keeper.balance, KEEPER_TARGET, "keeper signer at its target");
        assertEq(topUpWallet.balance, TOP_UP_FUNDS - KEEPER_TARGET, "the top-up wallet paid the refill");
        uint256 sent = _gas.length;
        _run("11-fund-keepers (rerun)", "11_FundKeepers.s.sol:FundKeepers");
        assertEq(_gas[sent].txs, 0, "a signer at its target gets nothing");
        _logGas();
    }

    /// @dev Signs the written operation `name` as the account its file names: the DAO sends an operation on the
    /// manager's own functions at once (`directCalldata`), the Safe schedules any other (`scheduleCalldata`).
    function _signWritten(
        string memory name
    ) internal {
        if (!_signFromFiles) return;
        string memory json = vm.readFile(_out(string.concat("operation-", name)));
        assertEq(vm.parseJsonUint(json, ".chainId"), block.chainid, "the file names this chain");
        address scheduler = vm.parseJsonAddress(json, ".scheduler");
        bool direct = vm.keyExistsJson(json, ".directCalldata");
        assertEq(scheduler, direct ? address(executor) : governanceMultisig, "the file names its signer");
        vm.prank(scheduler);
        (bool ok,) = vm.parseJsonAddress(json, ".accessManager")
            .call(vm.parseJsonBytes(json, direct ? ".directCalldata" : ".scheduleCalldata"));
        assertTrue(ok, string.concat(name, ": the AccessManager takes the written calldata"));
    }

    function _writeConfig() internal {
        vm.writeFile(string.concat(vm.projectRoot(), "/", DIR, "/config.json"), _config());
    }

    // ─── Steps ───

    function _runSteps() internal {
        _run("00-factories", "00_Factories.s.sol:Factories");
        _run("03-avana", "03_DeployAvana.s.sol:DeployAvana");
        _governed("setup", "listing-setup");
        _governed("markets", "listing-markets");
        vm.setEnv("AVANA_LISTING_STEP", "vault-tokens");
        _run("09-vault-tokens", "09_ListMarkets.s.sol:ListMarkets");
        _signWritten("vault-token-roles");
        _run("10-aave-markets-aip", "10_AaveListingPayload.s.sol:AaveListingPayload");
        _governed("activate", "listing-activate");
        // The keeper starts empty on the first pass only: a later pass finds it at its target.
        if (topUpWallet.balance == 0) {
            vm.deal(keeper, 0);
            vm.deal(topUpWallet, TOP_UP_FUNDS);
        }
        _run("11-fund-keepers", "11_FundKeepers.s.sol:FundKeepers");
    }

    /// @dev A `09_ListMarkets` step that schedules an operation, then `05_ExecuteOperations` once it is ready.
    function _governed(
        string memory step,
        string memory operation
    ) internal {
        vm.setEnv("AVANA_LISTING_STEP", step);
        _run(string.concat("09-listing-", step), "09_ListMarkets.s.sol:ListMarkets");
        _signWritten(operation);
        vm.warp(block.timestamp + NORMAL_DELAY + 1);
        vm.roll(block.number + 1);
        vm.setEnv("AVANA_OPERATIONS", operation);
        _run(string.concat("09-execute-listing-", step), "05_ExecuteOperations.s.sol:ExecuteOperations");
    }

    /// @dev Runs one step and records its gas: the execution gas of the run (an upper bound: it includes the script's
    /// own reads and string building) plus, for each transaction the step broadcasts (a call or create the script sends
    /// as another account), the intrinsic 21,000 gas and its calldata (EIP-2028; a create adds 32,000 and the EIP-3860
    /// init-code words). The gas reaches the log (`-vv`); script/README.md quotes it.
    function _run(
        string memory step,
        string memory artifact
    ) internal {
        // A new address each run: a script run starts with empty storage, also when the step runs again.
        address at = makeAddr(string.concat(artifact, "#", vm.toString(_gas.length)));
        vm.etch(at, vm.getDeployedCode(artifact));
        // On a fork a contract placed during the test reaches the cheatcodes only once allowed.
        vm.allowCheatcodes(at);
        vm.startStateDiffRecording();
        uint256 g = gasleft();
        IDeployStep(at).run();
        g -= gasleft();
        (uint256 txs, uint256 intrinsic) = _broadcasts(vm.stopAndReturnStateDiff(), at);
        _gas.push(StepGas(step, g + intrinsic, txs));
    }

    /// @dev The transactions a step broadcast and their intrinsic and calldata gas, from its recorded accesses: the
    /// calls and creates one level below the script whose sender is not the script itself.
    function _broadcasts(
        VmSafe.AccountAccess[] memory acc,
        address script
    ) internal view returns (uint256 txs, uint256 intrinsic) {
        uint64 top = type(uint64).max - 1;
        for (uint256 i = 0; i < acc.length; ++i) {
            if (acc[i].account == script && acc[i].accessor == address(this)) {
                top = acc[i].depth;
                break;
            }
        }
        for (uint256 i = 0; i < acc.length; ++i) {
            VmSafe.AccountAccess memory a = acc[i];
            if (a.depth != top + 1 || a.accessor == script || a.account == address(vm)) continue;
            bool create = a.kind == VmSafe.AccountAccessKind.Create;
            if (!create && a.kind != VmSafe.AccountAccessKind.Call) continue;
            ++txs;
            intrinsic += 21_000;
            for (uint256 j = 0; j < a.data.length; ++j) {
                intrinsic += a.data[j] == 0 ? 4 : 16;
            }
            if (create) intrinsic += 32_000 + 2 * ((a.data.length + 31) / 32);
        }
    }

    function _logGas() internal view {
        uint256 total;
        uint256 txs;
        for (uint256 i = 0; i < _gas.length; ++i) {
            console2.log(
                string.concat("gas ", _gas[i].step, " ", vm.toString(_gas[i].gas), " txs ", vm.toString(_gas[i].txs))
            );
            total += _gas[i].gas;
            txs += _gas[i].txs;
        }
        console2.log(string.concat("gas total ", vm.toString(total), " txs ", vm.toString(txs)));
    }

    function _out(
        string memory file
    ) internal view returns (string memory) {
        return string.concat(vm.projectRoot(), "/", DIR, "/", file, ".json");
    }

    // ─── Checks ───

    function _checkAccess(
        IAccessManagerOps manager,
        IRiskModule rm
    ) internal view {
        (bool deployerAdmin,) = manager.hasRole(AvanaRoles.ADMIN_ROLE, deployer);
        assertFalse(deployerAdmin, "the deployer renounced the admin role");
        (bool daoAdmin,) = manager.hasRole(AvanaRoles.ADMIN_ROLE, address(executor));
        assertTrue(daoAdmin, "the DAO is the manager's admin");
        (bool gov, uint32 govDelay) = manager.hasRole(AvanaRoles.GOVERNANCE_ROLE, governanceMultisig);
        assertTrue(gov, "the Safe holds the governance role");
        assertEq(govDelay, NORMAL_DELAY, "governance delay");
        (bool tighten, uint32 tightenDelay) = manager.hasRole(AvanaRoles.TIGHTEN_ROLE, riskSteward);
        assertTrue(tighten && tightenDelay == 0, "the risk steward tightens at once");
        assertEq(
            manager.getTargetFunctionRole(address(rm), IRiskModule.listPool.selector),
            AvanaRoles.GOVERNANCE_ROLE,
            "listPool takes the governance role"
        );
        assertEq(
            manager.getTargetFunctionRole(address(rm), IRiskModule.setDeficitSettler.selector),
            AvanaRoles.GOVERNANCE_ROLE,
            "setDeficitSettler takes the governance role"
        );
        (bool steward,) = manager.canCall(riskSteward, address(rm), IRiskModule.listPool.selector);
        assertFalse(steward, "the risk steward cannot list");
    }

    function _checkDebtReserve(
        IRiskModule rm
    ) internal view {
        uint256 debtReserve = IAaveV4Spoke(aave.cdpSpoke).getReserveId(aave.hub, ghoAssetId);
        assertEq(rm.getDebtReserve(aave.cdpSpoke, debtReserve).hub, aave.hub, "GHO is a registered debt reserve");
        assertTrue(IAaveV4Spoke(aave.cdpSpoke).getReserveConfig(debtReserve).borrowable, "GHO borrowable");
        rm.checkBorrow(aave.cdpSpoke, debtReserve);
    }

    function _checkPool(
        IRiskModule rm,
        IAccessManagerOps manager,
        address adapter,
        address module,
        address pool,
        uint16 ltv
    ) internal view {
        bytes32 id = bytes32(uint256(uint160(pool)));
        IRiskModule.PoolMarkets memory pm = rm.marketsOf(id);
        IRiskModule.Market memory full = rm.getMarket(pm.fullRange);
        IRiskModule.Market memory custom = rm.getMarket(pm.customRange);
        int24 spacing = IClPool(pool).tickSpacing();
        (int24 fullLower, int24 fullUpper) = BandMath.fullRange(spacing);
        assertEq(full.bandLower, fullLower, "Full range: lowest usable tick");
        assertEq(full.bandUpper, fullUpper, "Full range: highest usable tick");
        assertEq(uint8(full.kind), uint8(IRiskModule.MarketKind.FullRange));
        assertEq(uint8(custom.kind), uint8(IRiskModule.MarketKind.CustomRange));
        // Stable Spoke width: 101 ticks below and 100 above the listing tick (about ±1%).
        assertApproxEqAbs(int256(custom.bandUpper) - int256(custom.bandLower), 201, 2 * uint256(int256(spacing)));
        assertEq(full.ltvBps, ltv, "LTV: the lower of the two tokens'");
        assertEq(custom.ltvBps, ltv, "both markets carry the same LTV");
        assertEq(rm.routeOf(id, full.bandLower, full.bandUpper), pm.fullRange, "full-range ticks route to Full");
        assertEq(rm.routeOf(id, custom.bandLower, custom.bandUpper), pm.customRange, "band ticks route to Custom");
        _checkMarket(full, manager, adapter, module);
        _checkMarket(custom, manager, adapter, module);
        assertTrue(
            IAaveV4Spoke(aave.cdpSpoke).getReserve(full.reserveId).underlying == full.vaultToken,
            "Full range reserve holds its vault token"
        );
        assertEq(AvanaAccess.coreRole(1, AvanaAccess.CORE_ADAPTER), 102);
    }

    function _reserveBonus(
        uint256 reserveId
    ) internal view returns (uint32) {
        IAaveV4Spoke s = IAaveV4Spoke(aave.cdpSpoke);
        return s.getDynamicReserveConfig(reserveId, s.getReserve(reserveId).dynamicConfigKey).maxLiquidationBonus;
    }

    function _checkMarket(
        IRiskModule.Market memory m,
        IAccessManagerOps manager,
        address adapter,
        address module
    ) internal view {
        assertTrue(m.active, "market active");
        assertEq(IVaultToken(m.vaultToken).liquidationModule(), module, "vault token names the module");
        assertEq(IVaultToken(m.vaultToken).hub(), aave.hub, "vault token names the Hub");
        assertEq(
            IAaveV4Oracle(IAaveV4Spoke(aave.cdpSpoke).ORACLE()).getReserveSource(m.reserveId),
            m.lpOracle,
            "the reserve is priced by the LPOracle"
        );
        (bool mint,) = manager.canCall(adapter, m.vaultToken, IVaultToken.mint.selector);
        (bool adapterBurn,) = manager.canCall(adapter, m.vaultToken, IVaultToken.burn.selector);
        (bool moduleBurn,) = manager.canCall(module, m.vaultToken, IVaultToken.burn.selector);
        (bool moduleMint,) = manager.canCall(module, m.vaultToken, IVaultToken.mint.selector);
        assertTrue(mint && adapterBurn && moduleBurn, "adapter mints and burns, module burns");
        assertFalse(moduleMint, "the module cannot mint");
    }

    // ─── World ───

    /// @dev Real Uniswap v3: USDC/USDT and DAI/USDC at 0.01%, both at $1, and the NonfungiblePositionManager; a price
    /// Spoke listing the three tokens at $1.
    function _deployWorld() internal {
        _deployFactory();
        usdc = new ClTestToken("USDC", 6);
        usdt = new ClTestToken("USDT", 6);
        dai = new ClTestToken("DAI", 18);
        stablePool = _pool(usdc, usdt);
        daiPool = _pool(dai, usdc);
        address at = makeAddr("NonfungiblePositionManager");
        vm.etch(
            at,
            bytes.concat(
                vm.getCode("out-univ3-periphery/NonfungiblePositionManager.sol/NonfungiblePositionManager.json"),
                abi.encode(address(factory), makeAddr("WETH9"), address(0))
            )
        );
        (bool ok, bytes memory runtime) = at.call("");
        require(ok && runtime.length != 0, "NonfungiblePositionManager constructor");
        vm.etch(at, runtime);
        nfpm = at;
        usdFeed = new DeployTestFeed(1e8);
        gho = new MockDebtAsset("Gho Token", "GHO", 18);
        referenceSpoke = new BandTestReferenceSpoke(8);
        referenceSpoke.init();
        uint256 usdcId = referenceSpoke.addReserve(address(usdc), 6, address(usdFeed));
        uint256 usdtId = referenceSpoke.addReserve(address(usdt), 6, address(usdFeed));
        uint256 daiId = referenceSpoke.addReserve(address(dai), 18, address(usdFeed));
        referenceSpoke.setDynamicReserveConfig(usdcId, IAaveV4Spoke.DynamicReserveConfig(9000, 10_450, 0));
        referenceSpoke.setDynamicReserveConfig(usdtId, IAaveV4Spoke.DynamicReserveConfig(9000, 10_450, 0));
        referenceSpoke.setDynamicReserveConfig(daiId, IAaveV4Spoke.DynamicReserveConfig(8500, 10_500, 0));
        // Aave V4's config-engine default.
        referenceSpoke.setLiquidationConfig(IAaveV4Spoke.LiquidationConfig(1.05e18, 0.95e18, 10_000));
    }

    function _pool(
        ClTestToken a,
        ClTestToken b
    ) internal returns (IClPool) {
        (ClTestToken t0, ClTestToken t1) = address(a) < address(b) ? (a, b) : (b, a);
        return _createPool(t0, t1, 100, 1e8, 1e8, 1, 1e18);
    }

    /// @dev What `06-aave-deployment-aip` leaves: GHO on the Hub, supplied through the Lend Spoke and drawn by the CDP
    /// Spoke (its reserve not borrowable yet), the CDP Spoke's liquidation configuration and a credit line.
    function _aaveDeploymentDone() internal {
        IAaveV4Hub hub = IAaveV4Hub(aave.hub);
        uint40 maxCap = hub.MAX_ALLOWED_SPOKE_CAP();
        uint24 maxRp = hub.MAX_RISK_PREMIUM_THRESHOLD();
        ICoverageHubConfigurator hc = ICoverageHubConfigurator(aave.hubConfigurator);
        IDeployTestSpokeConfigurator sc = IDeployTestSpokeConfigurator(aave.spokeConfigurator);
        vm.startPrank(aaveDao);
        ghoAssetId = hc.addAssetWithDecimals(
            aave.hub,
            address(gho),
            18,
            aave.treasurySpoke,
            0,
            aave.irStrategy,
            abi.encode(CoverageInterestRateData(9000, 0, 400, 6000))
        );
        hc.addSpoke(aave.hub, aave.lendSpoke, ghoAssetId, CoverageHubSpokeConfig(maxCap, 0, maxRp, true, false));
        hc.addSpoke(aave.hub, aave.cdpSpoke, ghoAssetId, CoverageHubSpokeConfig(0, GHO_DRAW_CAP, maxRp, true, false));
        sc.addReserve(
            aave.lendSpoke,
            aave.hub,
            ghoAssetId,
            address(usdFeed),
            IDeployTestSpokeConfigurator.ReserveConfig(0, false, false, true, false),
            IDeployTestSpokeConfigurator.DynamicReserveConfig(0, 10_000, 0)
        );
        sc.addReserve(
            aave.cdpSpoke,
            aave.hub,
            ghoAssetId,
            address(usdFeed),
            IDeployTestSpokeConfigurator.ReserveConfig(0, false, false, false, false),
            IDeployTestSpokeConfigurator.DynamicReserveConfig(0, 10_000, 0)
        );
        // 06 copies the reference Spoke's liquidation config to the CDP Spoke.
        IAaveV4Spoke.LiquidationConfig memory lc = referenceSpoke.getLiquidationConfig();
        sc.updateLiquidationConfig(
            aave.cdpSpoke,
            IDeployTestSpokeConfigurator.LiquidationConfig(
                lc.targetHealthFactor, lc.healthFactorForMaxBonus, lc.liquidationBonusFactor
            )
        );
        vm.stopPrank();
        gho.mint(aave.hub, 10_000_000e18);
        vm.prank(aave.lendSpoke);
        hub.add(ghoAssetId, 10_000_000e18);
    }

    // ─── Config ───

    function _config() internal virtual returns (string memory) {
        return string.concat(
            string.concat(
                '{"network":"',
                NETWORK,
                '","chainId":',
                vm.toString(block.chainid),
                ',"release":"v0.1.0-local","governance":',
                _governance(),
                ',"aaveLocal":',
                _aaveLocal(),
                ',"aave":',
                _aave()
            ),
            string.concat(
                ',"parameters":',
                _parameters(),
                ',"keepers":[',
                _q(keeper),
                '],"operatorHelpers":[],"keeperTopUp":',
                _keeperTopUp(topUpWallet),
                ',"integrations":[',
                _integration(),
                '],"aavePayload":',
                _aavePayload(),
                ',"listing":',
                _listing(),
                ',"loopHook":{"permit2":',
                _q(permit2),
                "}}"
            )
        );
    }

    function _keeperTopUp(
        address wallet
    ) internal pure returns (string memory) {
        return string.concat(
            '{"wallet":',
            _q(wallet),
            ',"minBalanceWei":"',
            vm.toString(KEEPER_MIN),
            '","targetBalanceWei":"',
            vm.toString(KEEPER_TARGET),
            '"}'
        );
    }

    function _q(
        address a
    ) internal pure returns (string memory) {
        return string.concat('"', vm.toString(a), '"');
    }

    function _governance() internal view returns (string memory) {
        return string.concat(
            '{"governanceSafe":',
            _q(governanceMultisig),
            ',"emergencyGuardian":',
            _q(emergencyGuardian),
            ',"aaveProtocolGuardian":',
            _q(aaveGuardian),
            ',"aaveGovernanceExecutor":',
            _q(address(executor)),
            ',"jointConfigSafe":',
            _q(riskSteward),
            "}"
        );
    }

    function _aaveLocal() internal view returns (string memory) {
        return string.concat('{"aaveDao":', _q(address(executor)), ',"payloadsController":', _q(controller), "}");
    }

    function _aave() internal returns (string memory) {
        return string.concat(
            '{"accessManager":',
            _q(aave.accessManager),
            ',"governanceExecutor":',
            _q(address(executor)),
            ',"hubConfigurator":',
            _q(aave.hubConfigurator),
            ',"spokeConfigurator":',
            _q(aave.spokeConfigurator),
            ',"treasurySpoke":',
            _q(aave.treasurySpoke),
            ',"v3Pool":',
            _q(makeAddr("aaveV3Pool")),
            ',"hubs":[{"label":"stable","tier":1,"hub":',
            _q(aave.hub),
            '}],"irStrategies":{"stable":',
            _q(aave.irStrategy),
            '},"spokes":{"cdpStable":',
            _q(aave.cdpSpoke),
            ',"lendStable":',
            _q(aave.lendSpoke),
            "}}"
        );
    }

    function _parameters() internal view returns (string memory) {
        return string.concat(
            '{"timelockNormalDelay":',
            vm.toString(NORMAL_DELAY),
            ',"globals":{"avanaFeeShareBps":2000,"feeRecipient":',
            _q(feeRecipient),
            "}}"
        );
    }

    function _integration() internal view returns (string memory) {
        return string.concat(
            '{"integrationId":1,"kind":"uniswap-v3","positionManagers":[',
            _q(nfpm),
            '],"factories":[',
            _q(address(factory)),
            "]}"
        );
    }

    function _aavePayload() internal view returns (string memory) {
        return string.concat(
            '{"tokenMinter":',
            _q(tokenMinter),
            ',"hubs":[{"label":"stable","lendSpoke":"lendStable","cdpSpokes":["cdpStable"]}],',
            '"debtAssets":[{"symbol":"GHO","decimals":18,"token":',
            _q(address(gho)),
            "}]}"
        );
    }

    function _listing() internal view returns (string memory) {
        string memory spokes = string.concat(
            '{"spokes":[{"label":"cdpStable","hub":"stable","integrationId":1,"tier":1,"spoke":',
            _q(aave.cdpSpoke),
            ',"referenceSpoke":',
            _q(address(referenceSpoke)),
            "}]"
        );
        return string.concat(
            spokes,
            ',"debtAssets":[{"symbol":"GHO","address":',
            _q(address(gho)),
            '}],"debtReserves":[{"spoke":"cdpStable","symbol":"GHO"}],"tokens":[',
            _token("USDC", address(usdc), 9000),
            ",",
            _token("USDT", address(usdt), 9000),
            ",",
            _token("DAI", address(dai), 8500),
            '],"markets":[',
            _market("uni-USDC-USDT-100", "USDC-USDT-100"),
            _listedPools == 2 ? string.concat(",", _market("uni-DAI-USDC-100", "DAI-USDC-100")) : "",
            '],"pools":{"USDC-USDT-100":',
            _q(address(stablePool)),
            ',"DAI-USDC-100":',
            _q(address(daiPool)),
            "}}"
        );
    }

    function _token(
        string memory symbol,
        address token,
        uint256 ltv
    ) internal view returns (string memory) {
        return string.concat(
            '{"symbol":"',
            symbol,
            '","isUsdStable":true,"collateralFactorBps":',
            vm.toString(ltv),
            ',"address":',
            _q(token),
            ',"feeds":{"primary":',
            _q(address(usdFeed)),
            "}}"
        );
    }

    function _market(
        string memory name,
        string memory pool
    ) internal pure returns (string memory) {
        return string.concat(
            '{"name":"', name, '","integrationId":1,"spoke":"cdpStable","pool":"', pool, '","marketUsdCap":5000000}'
        );
    }
}

/// @title KeeperTopUpRequirementTest
/// @notice `DeployInputs._keeperTopUp`: off anvil the keeper top-up wallet is required, with its two balances, and is
/// never a keeper signer; on anvil a config may leave it out. The config is passed as text, so nothing here touches the
/// environment or the files the deploy test reads.
contract KeeperTopUpRequirementTest is Test {
    address internal keeper = makeAddr("keeper");
    address internal topUpWallet = makeAddr("keeperTopUpWallet");

    function test_keeperTopUpWalletIsRequiredOffAnvil() public {
        KeeperTopUpCheck check = new KeeperTopUpCheck();
        string memory k = string.concat('{"keepers":["', vm.toString(keeper), '"]');
        string memory noWallet = string.concat(k, "}");
        assertEq(check.wallet(noWallet), address(0), "anvil runs without one");
        vm.chainId(11_155_111);
        vm.expectRevert(
            bytes(
                "KEEPER_TOPUP_WALLET is missing: set keeperTopUp.wallet in the network config, or the KEEPER_TOPUP_WALLET environment variable, to the address that funds the keeper signers (required on test networks and mainnet)"
            )
        );
        check.wallet(noWallet);
        vm.expectRevert(
            bytes(
                "keeperTopUp: set minBalanceWei above 0 and targetBalanceWei above minBalanceWei (script/README.md, Keeper gas)"
            )
        );
        check.wallet(string.concat(k, ',"keeperTopUp":{"wallet":"', vm.toString(topUpWallet), '"}}'));
        vm.expectRevert(bytes("KEEPER_TOPUP_WALLET is a keeper: the top-up wallet is its own account"));
        check.wallet(string.concat(k, ',"keeperTopUp":', _topUp(keeper), "}"));
        assertEq(check.wallet(string.concat(k, ',"keeperTopUp":', _topUp(topUpWallet), "}")), topUpWallet);
    }

    function _topUp(
        address wallet
    ) private pure returns (string memory) {
        return string.concat(
            '{"wallet":"',
            vm.toString(wallet),
            '","minBalanceWei":"1000000000000000000","targetBalanceWei":"3000000000000000000"}'
        );
    }
}
