// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAccessManagerOps} from "../../script/deploy/lib/AccessOperations.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {DeployScriptsIntegrationTest} from "./DeployScripts.integration.t.sol";

/// @title DeployWrittenOperationsIntegrationTest
/// @notice The mainnet way of the governed steps: nothing is scheduled or sent by the scripts (`AVANA_SCHEDULE`
/// off), each operation is only written to its file, and the governance Safe and the DAO sign the calldata of that
/// file. Bug hunted: a file that lacks a call, names the wrong sender or carries calldata the AccessManager refuses,
/// so a deployment that passed every rehearsal with the scripts scheduling stops at the first signature.
/// @dev Runs in a forge process of its own (`script/test-shard.sh`, `OWN_PROCESS`): the scripts read their step from
/// the process environment.
contract DeployWrittenOperationsIntegrationTest is DeployScriptsIntegrationTest {
    function _flow() internal override {
        vm.setEnv("AVANA_SCHEDULE", "false");
        _signFromFiles = true;
        _listedPools = 1;
        _writeConfig();
        _runSteps();
        vm.setEnv("AVANA_SCHEDULE", "true");
        string memory avana = vm.readFile(_out("avana"));
        IAccessManagerOps manager = IAccessManagerOps(vm.parseJsonAddress(avana, ".accessManager"));
        IRiskModule rm = IRiskModule(vm.parseJsonAddressArray(avana, ".riskModules")[0]);
        _checkAccess(manager, rm);
        _checkDebtReserve(rm);
        _checkPool(
            rm,
            manager,
            vm.parseJsonAddressArray(avana, ".aaveAdapters")[0],
            vm.parseJsonAddressArray(avana, ".liquidationModules")[0],
            address(stablePool),
            9000
        );
    }
}
