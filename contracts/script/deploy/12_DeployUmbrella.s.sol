// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {AvanaUmbrella} from "../../src/umbrella/AvanaUmbrella.sol";
import {IUmbrellaConfigurationV4} from "../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {AaveCalls} from "./lib/AaveCalls.sol";
import {AccessOperations, IAccessManagerOps} from "./lib/AccessOperations.sol";
import {UmbrellaDeployment} from "./lib/UmbrellaDeployment.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IRewardsStructs} from "aave-umbrella-v4/rewards/interfaces/IRewardsStructs.sol";

/// @notice The HubConfigurator call that lists a Spoke on its Hub asset (aave-v4 a3ef63e).
interface IHubConfiguratorAddSpoke {
    struct SpokeConfig {
        uint40 addCap;
        uint40 drawCap;
        uint24 riskPremiumThreshold;
        bool active;
        bool halted;
    }

    function addSpoke(
        address hub,
        address spoke,
        uint256 assetId,
        SpokeConfig calldata config
    ) external;
}

/// @notice Avana's Umbrella for one Hub asset and CDP Spoke on anvil and the test networks: the Umbrella, the Aave V4
/// `TokenizationSpoke` stakers stake, their Hub listing, the funded offset escrow and rewards, and a scheduled Avana
/// operation routing the debt reserve's liquidation fee to the offset wallet and its deficits to the Umbrella.
/// @dev Refuses Ethereum and Base: there the Hub listing is an Aave governance proposal and the Umbrella's roles belong
/// to governance from the start. On test networks the deployer keeps the Umbrella's roles unless
/// `AVANA_UMBRELLA_GOVERNANCE` names another holder it can broadcast for.
contract DeployUmbrella is AaveCalls, AccessOperations {
    string internal constant VERSION = "avana-umbrella-1";
    uint64 internal constant DEFICIT_ELIMINATOR_ROLE = 103;
    uint256 internal constant SEPOLIA = 11_155_111;
    uint256 internal constant BASE_SEPOLIA = 84_532;

    struct Inputs {
        IRiskModule risk;
        address spoke;
        uint256 reserveId;
        address offsetWallet;
        address collector;
        address governance;
        address implementation;
        address tokenizationSpoke;
        uint256 initialOffset;
    }

    function run() external {
        require(
            _isLocalChain(block.chainid) || block.chainid == SEPOLIA || block.chainid == BASE_SEPOLIA,
            "Umbrella deploys on anvil and test networks; mainnet goes through Aave governance"
        );
        string memory cfg = vm.readFile(_configPath(_network()));
        Inputs memory input = _inputs();
        IRiskModule.DebtReserve memory debt = input.risk.getDebtReserve(input.spoke, input.reserveId);
        require(debt.hub != address(0) && debt.asset != address(0), "Register the debt reserve first");

        vm.startBroadcast(input.governance);
        UmbrellaDeployment.Stack memory stack =
            UmbrellaDeployment.deploy(input.governance, input.collector, input.implementation);
        bool newShares = input.tokenizationSpoke == address(0);
        if (newShares) {
            input.tokenizationSpoke = UmbrellaDeployment.deployTokenizationSpoke(
                stack.factory, debt.hub, debt.asset, "Avana Umbrella supply", "avUmb", input.governance
            );
        }
        vm.stopBroadcast();
        _register(cfg, address(stack.umbrella), newShares ? input.tokenizationSpoke : address(0), debt);

        address stakeToken = _configure(stack, input, debt);
        _scheduleRoutes(cfg, input, address(stack.umbrella));
        _write(stack, input, debt, stakeToken);
    }

    function _inputs() private view returns (Inputs memory input) {
        input.risk = IRiskModule(vm.envAddress("AVANA_UMBRELLA_RISK_MODULE"));
        input.spoke = vm.envAddress("AVANA_UMBRELLA_SPOKE");
        input.reserveId = vm.envUint("AVANA_UMBRELLA_DEBT_RESERVE_ID");
        input.offsetWallet = vm.envAddress("AVANA_UMBRELLA_OFFSET_WALLET");
        input.collector = vm.envAddress("AVANA_UMBRELLA_SLASH_COLLECTOR");
        input.governance = vm.envOr("AVANA_UMBRELLA_GOVERNANCE", vm.envOr("AVANA_DEPLOYER", msg.sender));
        input.implementation = vm.envOr("AVANA_UMBRELLA_IMPLEMENTATION", address(0));
        input.tokenizationSpoke = vm.envOr("AVANA_UMBRELLA_TOKENIZATION_SPOKE", address(0));
        input.initialOffset = vm.envOr("AVANA_UMBRELLA_INITIAL_OFFSET", uint256(0));
        require(
            input.offsetWallet != address(0) && input.collector != address(0) && input.offsetWallet != input.collector,
            "Separate fee and slash wallets required"
        );
        require(input.implementation == address(0) || input.implementation.code.length != 0, "Invalid implementation");
    }

    /// @dev The Hub side, through Aave's governance executor: the Umbrella and a new `TokenizationSpoke` listed with
    /// an uncapped add and no draw, and the deficit eliminator role for the Umbrella.
    function _register(
        string memory cfg,
        address umbrella,
        address newTokenizationSpoke,
        IRiskModule.DebtReserve memory debt
    ) private {
        IAaveV4Hub hub = IAaveV4Hub(debt.hub);
        IHubConfiguratorAddSpoke.SpokeConfig memory limits = IHubConfiguratorAddSpoke.SpokeConfig(
            hub.MAX_ALLOWED_SPOKE_CAP(), 0, hub.MAX_RISK_PREMIUM_THRESHOLD(), true, false
        );
        Calls memory calls = _newCalls("AvanaUmbrella");
        address configurator = _addr(cfg, ".aave.hubConfigurator");
        _call(
            calls,
            configurator,
            abi.encodeCall(IHubConfiguratorAddSpoke.addSpoke, (debt.hub, umbrella, debt.assetId, limits)),
            "List the Umbrella with no draw"
        );
        if (newTokenizationSpoke != address(0)) {
            _call(
                calls,
                configurator,
                abi.encodeCall(
                    IHubConfiguratorAddSpoke.addSpoke, (debt.hub, newTokenizationSpoke, debt.assetId, limits)
                ),
                "List the TokenizationSpoke stakers stake through, with no draw"
            );
        }
        _call(
            calls,
            _addr(cfg, ".aave.accessManager"),
            abi.encodeCall(IAccessManagerOps.grantRole, (DEFICIT_ELIMINATOR_ROLE, umbrella, 0)),
            "Allow the Umbrella to eliminate recorded deficits"
        );
        (address executor, address controller) = _executorOf(cfg);
        _ship(calls, executor, controller);
    }

    function _configure(
        UmbrellaDeployment.Stack memory stack,
        Inputs memory input,
        IRiskModule.DebtReserve memory debt
    ) private returns (address stakeToken) {
        AvanaUmbrella umbrella = stack.umbrella;
        // The hub asset's own feed; the Umbrella scales it by the share price for display.
        address oracle = IAaveV4Oracle(IAaveV4Spoke(input.spoke).ORACLE()).getReserveSource(input.reserveId);
        (, uint8 decimals) = IAaveV4Hub(debt.hub).getAssetUnderlyingAndDecimals(debt.assetId);
        uint256 target = vm.envOr("AVANA_UMBRELLA_TARGET_LIQUIDITY", 10_000 * 10 ** uint256(decimals));
        uint256 emission = vm.envOr("AVANA_UMBRELLA_REWARD_PER_SECOND", uint256(0));
        uint256 rewardDuration = vm.envOr("AVANA_UMBRELLA_REWARD_DURATION", uint256(365 days));
        IRewardsStructs.RewardSetupConfig[] memory rewards =
            new IRewardsStructs.RewardSetupConfig[](emission == 0 ? 0 : 1);
        if (emission != 0) {
            rewards[0] = IRewardsStructs.RewardSetupConfig(
                debt.asset, input.governance, emission, block.timestamp + rewardDuration
            );
            require(
                IERC20(debt.asset).balanceOf(input.governance) >= emission * rewardDuration + input.initialOffset,
                "Reward budget and initial offset are unfunded"
            );
        } else {
            require(IERC20(debt.asset).balanceOf(input.governance) >= input.initialOffset, "Initial offset is unfunded");
        }

        vm.startBroadcast(input.governance);
        stakeToken = UmbrellaDeployment.enable(
            umbrella,
            IUmbrellaConfigurationV4.SpokeCoverage(debt.hub, debt.assetId, input.spoke),
            input.tokenizationSpoke,
            oracle,
            20 days,
            2 days
        );
        // Wallet-paid coverage stays available: the offset wallet for the offset, the collector for slashed funds
        // it had to settle by hand.
        umbrella.grantRole(umbrella.COVERAGE_MANAGER_ROLE(), input.offsetWallet);
        umbrella.grantRole(umbrella.COVERAGE_MANAGER_ROLE(), input.collector);
        // The LiquidationModule reserves the deficit a liquidation's cover pays the offset wallet for, before it settles.
        umbrella.grantRole(umbrella.DEFICIT_RESERVER_ROLE(), input.risk.LIQUIDATION_MODULE());
        stack.rewards.configureAssetWithRewards(stakeToken, target, rewards);
        if (emission != 0) IERC20(debt.asset).approve(address(stack.rewards), emission * rewardDuration);
        if (input.initialOffset != 0) {
            IERC20(debt.asset).approve(address(umbrella), input.initialOffset);
            umbrella.fundDeficitOffset(debt.hub, debt.assetId, input.initialOffset);
            // The escrow is priced down, so it can be a wei short of the amount funded.
            uint256 escrow = umbrella.getEscrowAssets(debt.hub, debt.assetId);
            uint256 offset = input.initialOffset < escrow ? input.initialOffset : escrow;
            // An older deficit already set a larger offset when the Spoke was covered; it stays.
            if (offset > umbrella.getDeficitOffset(debt.hub, debt.assetId, input.spoke)) {
                umbrella.setDeficitOffset(debt.hub, debt.assetId, input.spoke, offset);
            }
        }
        vm.stopBroadcast();
    }

    /// @dev One Avana operation at the governance delay: the debt reserve's liquidation fee to the offset wallet and
    /// its deficits to the Umbrella's `settle` in the liquidation that records them.
    function _scheduleRoutes(
        string memory cfg,
        Inputs memory input,
        address umbrella
    ) private {
        Operation memory op = _newOperation("umbrella-fees", 2);
        _add(
            op,
            address(input.risk),
            abi.encodeCall(IRiskModule.setLiquidationFeeRecipient, (input.spoke, input.reserveId, input.offsetWallet)),
            "Route the debt reserve's liquidation fee to the offset wallet"
        );
        _add(
            op,
            address(input.risk),
            abi.encodeCall(IRiskModule.setDeficitSettler, (input.spoke, input.reserveId, umbrella)),
            "Settle the debt reserve's deficits through the Umbrella in the liquidation"
        );
        _scheduleAs(_accessManager(), op, _addr(cfg, ".governance.governanceSafe"));
    }

    function _write(
        UmbrellaDeployment.Stack memory stack,
        Inputs memory input,
        IRiskModule.DebtReserve memory debt,
        address stakeToken
    ) private {
        string memory record = "umbrella";
        vm.serializeUint(record, "chainId", block.chainid);
        vm.serializeString(
            record, "version", input.implementation == address(0) ? VERSION : vm.envString("AVANA_UMBRELLA_VERSION")
        );
        vm.serializeAddress(record, "umbrella", address(stack.umbrella));
        vm.serializeAddress(record, "rewardsController", address(stack.rewards));
        vm.serializeAddress(record, "stakeToken", stakeToken);
        vm.serializeAddress(record, "tokenizationSpoke", input.tokenizationSpoke);
        vm.serializeAddress(record, "hub", debt.hub);
        vm.serializeAddress(record, "asset", debt.asset);
        vm.serializeUint(record, "assetId", debt.assetId);
        vm.serializeAddress(record, "spoke", input.spoke);
        vm.serializeAddress(record, "riskModule", address(input.risk));
        vm.serializeUint(record, "debtReserveId", input.reserveId);
        vm.serializeAddress(record, "governance", input.governance);
        vm.serializeAddress(record, "offsetWallet", input.offsetWallet);
        vm.writeJson(vm.serializeAddress(record, "slashCollector", input.collector), _outputPath(record));
    }
}
