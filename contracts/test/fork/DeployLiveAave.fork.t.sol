// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AaveGovernanceExecutorOwnedStandIn} from "../../script/deploy/local/AaveGovernanceExecutorOwnedStandIn.sol";
import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {INonfungiblePositionManager} from "../../src/dependencies/uniswap/INonfungiblePositionManager.sol";
import {IAaveAdapter} from "../../src/interfaces/IAaveAdapter.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {ILiquidationModule} from "../../src/interfaces/ILiquidationModule.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {DeployScriptsIntegrationTest} from "../integration/DeployScripts.integration.t.sol";
import {ForkConstants} from "../utils/fixtures/ForkConstants.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface IDeployForkFeed {
    function latestAnswer() external view returns (int256);
}

/// @title DeployLiveAaveForkTest
/// @notice The deploy scripts as they run for Ethereum, on mainnet at the pinned block, against Aave's own Core Hub and
/// Main Spoke: `00-factories`, `03-avana`, the `09` listing steps and `10-aave-markets-aip`, on a config that names
/// every Aave address literally and deploys nothing of Aave. Chain 1 makes the scripts write each governance
/// operation and the AIP's calls and send none of them: the test sends each file's calldata as the account the file
/// names (the governance Safe schedules and, after the delay the file states, executes; Aave's executor sends the
/// manager-admin operation and the AIP's calls). A wallet then pledges a live Uniswap v3 WBTC/WETH position, borrows
/// the Main Spoke's USDC and is liquidated.
/// @dev Off anvil the scripts check that HEAD is the release tag: run with a tag on HEAD named in
/// `AVANA_REHEARSAL_RELEASE` (`git tag v0.1.0-rehearsal.<sha>`), `RPC_MAINNET` and `--ffi`; skipped otherwise. Its own
/// forge process (the scripts read their step from the process environment).
contract DeployLiveAaveForkTest is DeployScriptsIntegrationTest {
    using SafeERC20 for IERC20;

    address internal constant AAVE_AUTHORITY = 0x08aE3BE30958cDd1847ec58fFfd4C451a87fDF01;
    address internal constant AAVE_EXECUTOR = 0x5300A1a15135EA4dc7aD5a167152C01EFc9b192A;
    address internal constant CORE_HUB = 0xCca852Bc40e560adC3b1Cc58CA5b55638ce826c9;
    address internal constant MAIN_SPOKE = 0x94e7A5dCbE816e498b89aB752661904E2F56c485;
    address internal constant HUB_CONFIGURATOR = 0x1F0753480bB03EaA00863224602267B7E0525C3d;
    address internal constant SPOKE_CONFIGURATOR = 0x9BFFf48BFb5A7AE70c348d4d4cb97E8DEFa5389a;
    address internal constant TREASURY_SPOKE = 0xB9B0b8616f6Bf6841972a52058132BE08d723155;
    address internal constant CORE_IR_STRATEGY = 0xAD88791B0F81D1FA242f637eB05bee0cbc53fe2f;
    address internal constant AAVE_V3_POOL = 0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2;
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address internal constant NPM = 0xC36442b4a4522E871399CD717aBDD847Ab11FE88;
    address internal constant V3_FACTORY = 0x1F98431c8aD98523631AE4a59f267346ea31F984;
    address internal constant USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    address internal constant WETH = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
    address internal constant WBTC = 0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599;
    address internal constant WBTC_WETH_500 = 0x4585FE77225b41b697C938B018E2Ac67Ac5a20c0;
    address internal constant USDC_WETH_500 = 0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640;

    string internal release;
    /// @dev The config also lists the USDC/WETH pool.
    bool internal _withStablePool;
    address internal liquidator = makeAddr("liquidator");

    function setUp() public override {
        string memory rpc = vm.envOr("RPC_MAINNET", string(""));
        release = vm.envOr("AVANA_REHEARSAL_RELEASE", string(""));
        if (bytes(rpc).length == 0 || bytes(release).length == 0) vm.skip(true);
        vm.createSelectFork(rpc, ForkConstants.mainnetForkBlock());
        // Well-known test keys can carry delegated code on mainnet.
        address[10] memory actors = [
            deployer,
            keeper,
            topUpWallet,
            feeRecipient,
            governanceMultisig,
            emergencyGuardian,
            aaveGuardian,
            riskSteward,
            alice,
            liquidator
        ];
        for (uint256 i; i < actors.length; ++i) {
            vm.etch(actors[i], "");
        }
        executor = AaveGovernanceExecutorOwnedStandIn(payable(AAVE_EXECUTOR));
        permit2 = PERMIT2;
        nfpm = NPM;
        _signFromFiles = true;
        _freshOutputs();
        vm.setEnv("AVANA_NETWORK", NETWORK);
        vm.setEnv("AVANA_CONFIG", string.concat(DIR, "/config.json"));
        vm.setEnv("AVANA_DEPLOYER", vm.toString(deployer));
        vm.setEnv("AVANA_SCHEDULE", "false");
        vm.setEnv("AVANA_RELEASE", release);
    }

    function _flow() internal override {
        _run("00-factories", "00_Factories.s.sol:Factories");
        _run("03-avana", "03_DeployAvana.s.sol:DeployAvana");
        _safeStep("setup", "listing-setup");
        _safeStep("markets", "listing-markets");
        vm.setEnv("AVANA_LISTING_STEP", "vault-tokens");
        _run("09-vault-tokens", "09_ListMarkets.s.sol:ListMarkets");
        _signWritten("vault-token-roles");
        _run("10-aave-markets-aip", "10_AaveListingPayload.s.sol:AaveListingPayload");
        _aaveExecutes("AvanaMarkets");
        _safeStep("activate", "listing-activate");
        vm.deal(keeper, 0);
        vm.deal(topUpWallet, TOP_UP_FUNDS);
        _run("11-fund-keepers", "11_FundKeepers.s.sol:FundKeepers");
        assertEq(keeper.balance, KEEPER_TARGET, "keeper signer at its target");

        string memory avana = vm.readFile(_out("avana"));
        assertEq(vm.parseJsonUint(avana, ".chainId"), 1, "the record names Ethereum");
        IRiskModule rm = IRiskModule(vm.parseJsonAddressArray(avana, ".riskModules")[0]);
        IRiskModule.Market memory m = rm.getMarket(rm.marketsOf(bytes32(uint256(uint160(WBTC_WETH_500)))).fullRange);
        assertTrue(m.active, "the Full range market is active on Aave's own Main Spoke");
        assertEq(m.spoke, MAIN_SPOKE);
        assertEq(
            IAaveV4Hub(CORE_HUB).getAssetId(m.vaultToken), IAaveV4Spoke(MAIN_SPOKE).getReserve(m.reserveId).assetId
        );
        assertEq(m.ltvBps, 8400, "LTV: the lower of WBTC's and WETH's collateral factors on the Main Spoke");
        _use(avana, rm, m);
        _stablePoolTakesWethFactor(rm);
        // A rerun with everything on chain proposes nothing.
        _withStablePool = false;
        _writeConfig();
        vm.setEnv("AVANA_LISTING_STEP", "markets");
        vm.removeFile(_out("operation-listing-markets"));
        _run("09-listing-markets (rerun)", "09_ListMarkets.s.sol:ListMarkets");
        assertFalse(vm.exists(_out("operation-listing-markets")), "nothing to schedule");
        _logGas();
    }

    /// @dev A `09` step that writes an operation for the governance Safe: the Safe schedules the file's calldata, waits
    /// the delay the file states and sends the file's execute calldata.
    function _safeStep(
        string memory step,
        string memory operation
    ) private {
        vm.setEnv("AVANA_LISTING_STEP", step);
        _run(string.concat("09-listing-", step), "09_ListMarkets.s.sol:ListMarkets");
        string memory json = vm.readFile(_out(string.concat("operation-", operation)));
        assertEq(vm.parseJsonAddress(json, ".scheduler"), governanceMultisig, "the Safe is the scheduler");
        assertGe(vm.parseJsonUint(json, ".delay"), 4 days, "mainnet's governance delay");
        _signWritten(operation);
        vm.warp(block.timestamp + vm.parseJsonUint(json, ".delay") + 1);
        vm.roll(block.number + 1);
        vm.prank(governanceMultisig);
        (bool ok,) = vm.parseJsonAddress(json, ".accessManager").call(vm.parseJsonBytes(json, ".executeCalldata"));
        assertTrue(ok, string.concat(operation, ": the Safe executes the written calldata"));
    }

    /// @dev Aave's executor makes the AIP's written calls, in order, with the roles it holds on mainnet.
    function _aaveExecutes(
        string memory name
    ) private {
        string memory json = vm.readFile(_out(string.concat("aip-", name)));
        assertEq(vm.parseJsonAddress(json, ".executor"), AAVE_EXECUTOR, "the AIP names Aave's executor");
        address[] memory targets = vm.parseJsonAddressArray(json, ".targets");
        bytes[] memory data = vm.parseJsonBytesArray(json, ".calldatas");
        // The adapter as position manager, then per market: Hub asset, Spoke on the asset, reserve.
        assertEq(targets.length, 1 + 3 * 2, "one position manager and two markets");
        for (uint256 i; i < targets.length; ++i) {
            assertTrue(targets[i] == HUB_CONFIGURATOR || targets[i] == SPOKE_CONFIGURATOR, "Aave's configurators only");
            vm.prank(AAVE_EXECUTOR);
            (bool ok,) = targets[i].call(data[i]);
            assertTrue(ok, string.concat("AIP call ", vm.toString(i), " reverted on Aave's own contracts"));
        }
    }

    /// @dev A wallet pledges a WBTC/WETH position, borrows the Main Spoke's USDC, both prices fall 40% at Aave's
    /// sources and the LiquidationModule liquidates the account.
    function _use(
        string memory avana,
        IRiskModule rm,
        IRiskModule.Market memory m
    ) private {
        IAaveAdapter adapter = IAaveAdapter(vm.parseJsonAddressArray(avana, ".aaveAdapters")[0]);
        address vault = vm.parseJsonAddressArray(avana, ".lpVaults")[0];
        IAaveV4Spoke spoke = IAaveV4Spoke(MAIN_SPOKE);
        uint256 usdcReserve = spoke.getReserveId(CORE_HUB, IAaveV4Hub(CORE_HUB).getAssetId(USDC));
        assertEq(rm.getDebtReserve(MAIN_SPOKE, usdcReserve).hub, CORE_HUB, "USDC is a registered debt reserve");

        deal(WBTC, alice, 0.2e8);
        deal(WETH, alice, 6 ether);
        vm.startPrank(alice);
        IERC20(WBTC).forceApprove(NPM, 0.2e8);
        IERC20(WETH).forceApprove(NPM, 6 ether);
        (uint256 id,,,) = INonfungiblePositionManager(NPM)
            .mint(
                INonfungiblePositionManager.MintParams({
                    token0: WBTC,
                    token1: WETH,
                    fee: 500,
                    tickLower: m.bandLower,
                    tickUpper: m.bandUpper,
                    amount0Desired: 0.2e8,
                    amount1Desired: 6 ether,
                    amount0Min: 0,
                    amount1Min: 0,
                    recipient: alice,
                    deadline: block.timestamp
                })
            );
        INonfungiblePositionManager(NPM).setApprovalForAll(vault, true);
        (uint256 marketId, uint128 credit) = adapter.pledge(bytes32(id));
        vm.stopPrank();
        assertEq(rm.getMarket(marketId).vaultToken, m.vaultToken, "pledged into the Full range market");
        address account = adapter.accountOf(alice, marketId);
        assertEq(spoke.getUserSuppliedAssets(m.reserveId, account), credit, "credit supplied to Aave");

        uint256 valueUsd = uint256(credit) * uint256(ILPOracle(m.lpOracle).latestAnswer()) / 10 ** m.unitDecimals;
        emit log_named_decimal_uint("position value at the LPOracle, USD", valueUsd, 8);
        assertGt(valueUsd, 15_000e8);
        // 97% of what the LTV allows, in USDC (6 decimals) at about $1.
        uint256 debt = valueUsd * m.ltvBps / 10_000 * 97 / 100 / 100;
        vm.prank(alice);
        adapter.borrow(marketId, usdcReserve, debt, alice);
        assertEq(IERC20(USDC).balanceOf(alice), debt, "the Core Hub's own USDC paid out");

        _fall(spoke, m);
        assertLt(spoke.getUserAccountData(account).healthFactor, 1e18, "liquidatable");
        _liquidateAccount(avana, marketId, usdcReserve, account);
        vm.clearMockedCalls();
    }

    /// @dev Both pool tokens fall 40% at the sources Aave prices them from.
    function _fall(
        IAaveV4Spoke spoke,
        IRiskModule.Market memory m
    ) private {
        IAaveV4Oracle oracle = IAaveV4Oracle(spoke.ORACLE());
        address[2] memory sources =
            [oracle.getReserveSource(m.priceReserveId0), oracle.getReserveSource(m.priceReserveId1)];
        for (uint256 i; i < 2; ++i) {
            int256 p = IDeployForkFeed(sources[i]).latestAnswer();
            vm.mockCall(sources[i], abi.encodeWithSignature("latestAnswer()"), abi.encode(p * 60 / 100));
        }
    }

    function _liquidateAccount(
        string memory avana,
        uint256 marketId,
        uint256 usdcReserve,
        address account
    ) private {
        IAaveV4Spoke spoke = IAaveV4Spoke(MAIN_SPOKE);
        ILiquidationModule module = ILiquidationModule(vm.parseJsonAddressArray(avana, ".liquidationModules")[0]);
        uint256 owed = spoke.getUserTotalDebt(usdcReserve, account);
        deal(USDC, liquidator, owed);
        vm.startPrank(liquidator);
        IERC20(USDC).forceApprove(address(module), owed);
        ILiquidationModule.LiquidationResult memory r = module.liquidate(
            ILiquidationModule.LiquidationParams({
                marketId: marketId,
                debtReserveId: usdcReserve,
                account: account,
                debtToCover: owed,
                minAmount0: 0,
                minAmount1: 0,
                receiver: liquidator
            })
        );
        vm.stopPrank();
        assertGt(r.debtRepaid, 0, "debt repaid");
        assertGt(r.amount0 + r.amount1, 0, "the liquidator is paid in the pool's tokens");
        assertLt(spoke.getUserTotalDebt(usdcReserve, account), owed, "the account owes less");
    }

    /// @dev Adding the USDC/WETH pool: Aave lists USDC on the Main Spoke for borrowing only (collateral factor 0), so
    /// the market takes WETH's collateral factor there.
    function _stablePoolTakesWethFactor(
        IRiskModule rm
    ) private {
        _withStablePool = true;
        _writeConfig();
        _safeStep("markets", "listing-markets");
        IAaveV4Spoke spoke = IAaveV4Spoke(MAIN_SPOKE);
        uint256 wethReserve = spoke.getReserveId(CORE_HUB, IAaveV4Hub(CORE_HUB).getAssetId(WETH));
        uint16 wethFactor =
            spoke.getDynamicReserveConfig(wethReserve, spoke.getReserve(wethReserve).dynamicConfigKey).collateralFactor;
        assertGt(wethFactor, 0, "WETH counts as collateral on the Main Spoke");
        IRiskModule.Market memory m = rm.getMarket(rm.marketsOf(bytes32(uint256(uint160(USDC_WETH_500)))).fullRange);
        assertEq(m.ltvBps, wethFactor, "LTV: WETH's collateral factor, USDC being borrow-only on the Main Spoke");
    }

    // ─── Config: every Aave address literal, nothing of Aave deployed ───

    function _config() internal view override returns (string memory) {
        return string.concat(
            string.concat(
                '{"network":"',
                NETWORK,
                '","chainId":1,"release":"',
                release,
                '","governance":',
                _governance(),
                ',"aave":',
                _liveAave(),
                ',"parameters":',
                _parameters()
            ),
            string.concat(
                ',"keepers":[',
                _q(keeper),
                '],"operatorHelpers":[],"keeperTopUp":',
                _keeperTopUp(topUpWallet),
                ',"integrations":[{"integrationId":1,"kind":"uniswap-v3","positionManagers":[',
                _q(NPM),
                '],"factories":[',
                _q(V3_FACTORY),
                ']}],"listing":',
                _liveListing(),
                ',"loopHook":{"permit2":',
                _q(PERMIT2),
                "}}"
            )
        );
    }

    function _liveAave() private pure returns (string memory) {
        return string.concat(
            string.concat(
                '{"accessManager":',
                _q(AAVE_AUTHORITY),
                ',"governanceExecutor":',
                _q(AAVE_EXECUTOR),
                ',"hubConfigurator":',
                _q(HUB_CONFIGURATOR),
                ',"spokeConfigurator":',
                _q(SPOKE_CONFIGURATOR)
            ),
            string.concat(
                ',"treasurySpoke":',
                _q(TREASURY_SPOKE),
                ',"v3Pool":',
                _q(AAVE_V3_POOL),
                ',"hubs":[{"label":"core","tier":3,"hub":',
                _q(CORE_HUB),
                '}],"irStrategies":{"core":',
                _q(CORE_IR_STRATEGY),
                '},"spokes":{"main":',
                _q(MAIN_SPOKE),
                "}}"
            )
        );
    }

    function _liveListing() private view returns (string memory) {
        return string.concat(
            string.concat(
                '{"spokes":[{"label":"main","hub":"core","integrationId":1,"tier":3,"spoke":',
                _q(MAIN_SPOKE),
                ',"referenceSpoke":',
                _q(MAIN_SPOKE),
                '}],"debtAssets":[{"symbol":"USDC","address":',
                _q(USDC),
                '}],"debtReserves":[{"spoke":"main","symbol":"USDC"}],"tokens":[',
                _liveToken("WBTC", WBTC),
                ",",
                _liveToken("WETH", WETH),
                ",",
                _liveToken("USDC", USDC)
            ),
            string.concat(
                '],"markets":[',
                _liveMarket("uni-WBTC-WETH-500", "WBTC-WETH-500"),
                _withStablePool ? string.concat(",", _liveMarket("uni-USDC-WETH-500", "USDC-WETH-500")) : "",
                '],"pools":{"WBTC-WETH-500":',
                _q(WBTC_WETH_500),
                ',"USDC-WETH-500":',
                _q(USDC_WETH_500),
                "}}"
            )
        );
    }

    function _liveToken(
        string memory symbol,
        address token
    ) private pure returns (string memory) {
        return string.concat('{"symbol":"', symbol, '","address":', _q(token), "}");
    }

    function _liveMarket(
        string memory name,
        string memory pool
    ) private pure returns (string memory) {
        return string.concat(
            '{"name":"', name, '","integrationId":1,"spoke":"main","pool":"', pool, '","marketUsdCap":5000000}'
        );
    }
}
