// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../src/dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IHubConfiguratorAddSpoke} from "./08_AaveLossLayersPayload.s.sol";
import {AaveCalls} from "./lib/AaveCalls.sol";
import {AccessOperations, IAccessManagerOps} from "./lib/AccessOperations.sol";
import {UmbrellaDeployment} from "./lib/UmbrellaDeployment.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IRewardsStructs} from "aave-umbrella-v4/rewards/interfaces/IRewardsStructs.sol";
import {UmbrellaSpoke} from "aave-umbrella-v4/umbrella/UmbrellaSpoke.sol";
import {IUmbrellaConfigurationV4} from "aave-umbrella-v4/umbrella/interfaces/IUmbrellaConfigurationV4.sol";

/// @notice Local-only deployment for one approved Hub asset and Spoke, with a separately scheduled Avana fee route.
contract DeployUmbrella is AaveCalls, AccessOperations {
    string internal constant DRAFT_COMMIT = "b973d4fa8aafb048ee9023ffc6ecfcf7c4773c75";
    uint64 internal constant DEFICIT_ELIMINATOR_ROLE = 103;

    struct Inputs {
        IRiskModule risk;
        address spoke;
        uint256 reserveId;
        address feeWallet;
        address collector;
        address admin;
        address implementation;
        uint256 initialOffset;
    }

    function run() external {
        require(_isLocalChain(block.chainid), "Umbrella draft is for local testing");
        string memory cfg = vm.readFile(_configPath(_network()));
        Inputs memory input = _inputs();
        IRiskModule.DebtReserve memory debt = input.risk.getDebtReserve(input.spoke, input.reserveId);
        require(debt.hub != address(0) && debt.asset != address(0), "Register the debt reserve first");
        require(IERC20(debt.asset).balanceOf(input.feeWallet) >= input.initialOffset, "Initial offset is unfunded");

        vm.startBroadcast(input.admin);
        UmbrellaDeployment.Stack memory stack =
            UmbrellaDeployment.deploy(input.admin, input.collector, input.implementation);
        vm.stopBroadcast();
        _register(cfg, address(stack.umbrella), debt);

        address stakeToken = _configure(stack, input, debt);
        _scheduleFee(cfg, input);
        _write(stack, input, debt, stakeToken);
    }

    function _inputs() private view returns (Inputs memory input) {
        input.risk = IRiskModule(vm.envAddress("AVANA_UMBRELLA_RISK_MODULE"));
        input.spoke = vm.envAddress("AVANA_UMBRELLA_SPOKE");
        input.reserveId = vm.envUint("AVANA_UMBRELLA_DEBT_RESERVE_ID");
        input.feeWallet = vm.envAddress("AVANA_UMBRELLA_OFFSET_WALLET");
        input.collector = vm.envAddress("AVANA_UMBRELLA_SLASH_COLLECTOR");
        input.admin = vm.envOr("AVANA_DEPLOYER", msg.sender);
        input.implementation = vm.envOr("AVANA_UMBRELLA_IMPLEMENTATION", address(0));
        input.initialOffset = vm.envOr("AVANA_UMBRELLA_INITIAL_OFFSET", uint256(0));
        require(
            input.feeWallet != address(0) && input.collector != address(0) && input.feeWallet != input.collector,
            "Separate fee and slash wallets required"
        );
        require(input.implementation == address(0) || input.implementation.code.length != 0, "Invalid implementation");
    }

    function _register(
        string memory cfg,
        address umbrella,
        IRiskModule.DebtReserve memory debt
    ) private {
        IAaveV4Hub hub = IAaveV4Hub(debt.hub);
        IHubConfiguratorAddSpoke.SpokeConfig memory limits = IHubConfiguratorAddSpoke.SpokeConfig(
            hub.MAX_ALLOWED_SPOKE_CAP(), 0, hub.MAX_RISK_PREMIUM_THRESHOLD(), true, false
        );
        Calls memory calls = _newCalls("AvanaUmbrella");
        _call(
            calls,
            _addr(cfg, ".aave.hubConfigurator"),
            abi.encodeCall(IHubConfiguratorAddSpoke.addSpoke, (debt.hub, umbrella, debt.assetId, limits)),
            "Register Umbrella with zero draw cap"
        );
        _call(
            calls,
            _addr(cfg, ".aave.accessManager"),
            abi.encodeCall(IAccessManagerOps.grantRole, (DEFICIT_ELIMINATOR_ROLE, umbrella, 0)),
            "Allow Umbrella to settle recorded deficits"
        );
        (address executor, address controller) = _executorOf(cfg);
        _ship(calls, executor, controller);
    }

    function _configure(
        UmbrellaDeployment.Stack memory stack,
        Inputs memory input,
        IRiskModule.DebtReserve memory debt
    ) private returns (address stakeToken) {
        UmbrellaSpoke umbrella = stack.umbrella;
        address oracle = IAaveV4Oracle(IAaveV4Spoke(input.spoke).ORACLE()).getReserveSource(input.reserveId);
        (, uint8 decimals) = IAaveV4Hub(debt.hub).getAssetUnderlyingAndDecimals(debt.assetId);
        uint256 target = vm.envOr("AVANA_UMBRELLA_TARGET_LIQUIDITY", 10_000 * 10 ** uint256(decimals));
        uint256 emission = vm.envOr("AVANA_UMBRELLA_REWARD_PER_SECOND", uint256(0));
        IRewardsStructs.RewardSetupConfig[] memory rewards =
            new IRewardsStructs.RewardSetupConfig[](emission == 0 ? 0 : 1);
        if (emission != 0) {
            rewards[0] =
                IRewardsStructs.RewardSetupConfig(debt.asset, input.admin, emission, block.timestamp + 365 days);
        }

        vm.startBroadcast(input.admin);
        stakeToken = UmbrellaDeployment.enable(
            umbrella,
            IUmbrellaConfigurationV4.SpokeCoverage(debt.hub, debt.assetId, input.spoke),
            debt.asset,
            oracle,
            20 days,
            2 days
        );
        umbrella.grantRole(umbrella.COVERAGE_MANAGER_ROLE(), input.feeWallet);
        umbrella.grantRole(umbrella.COVERAGE_MANAGER_ROLE(), input.collector);
        if (input.initialOffset != 0) {
            umbrella.setDeficitOffset(debt.hub, debt.assetId, input.spoke, input.initialOffset);
        }
        stack.rewards.configureAssetWithRewards(stakeToken, target, rewards);
        vm.stopBroadcast();
    }

    function _scheduleFee(
        string memory cfg,
        Inputs memory input
    ) private {
        Operation memory op = _newOperation("umbrella-fees", 1);
        _add(
            op,
            address(input.risk),
            abi.encodeCall(IRiskModule.setLiquidationFeeRecipient, (input.spoke, input.reserveId, input.feeWallet)),
            "Route selected liquidation fees to the offset wallet"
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
            record,
            "version",
            input.implementation == address(0) ? DRAFT_COMMIT : vm.envString("AVANA_UMBRELLA_VERSION")
        );
        vm.serializeAddress(record, "umbrella", address(stack.umbrella));
        vm.serializeAddress(record, "rewardsController", address(stack.rewards));
        vm.serializeAddress(record, "stakeToken", stakeToken);
        vm.serializeAddress(record, "hub", debt.hub);
        vm.serializeAddress(record, "asset", debt.asset);
        vm.serializeUint(record, "assetId", debt.assetId);
        vm.serializeAddress(record, "spoke", input.spoke);
        vm.serializeAddress(record, "riskModule", address(input.risk));
        vm.serializeUint(record, "debtReserveId", input.reserveId);
        vm.serializeAddress(record, "offsetWallet", input.feeWallet);
        vm.writeJson(vm.serializeAddress(record, "slashCollector", input.collector), _outputPath(record));
    }
}
