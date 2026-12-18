// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {DeployScriptsIntegrationTest} from "./DeployScripts.integration.t.sol";

/// @title DeployInPiecesIntegrationTest
/// @notice A deployment made in pieces, as on mainnet: Avana's contracts only, on Aave's existing Hub and Spokes
/// (no step deploys Aave or a world), first one Spoke with one pool, later a second pool on a longer config. Bug
/// hunted: a later piece deploys the core again, lists or activates what is already there, replaces a vault token
/// or its LPOracle, or drops the first piece from `markets.json`; and a run with nothing new still sends something.
/// @dev Runs in a forge process of its own (`script/test-shard.sh`, `OWN_PROCESS`): the scripts read their step from
/// the process environment.
contract DeployInPiecesIntegrationTest is DeployScriptsIntegrationTest {
    function _flow() internal override {
        _listedPools = 1;
        _writeConfig();
        this.runSteps();
        string memory avana = vm.readFile(_out("avana"));
        IRiskModule rm = IRiskModule(vm.parseJsonAddressArray(avana, ".riskModules")[0]);
        bytes32 first = bytes32(uint256(uint160(address(stablePool))));
        bytes32 second = bytes32(uint256(uint160(address(daiPool))));
        IRiskModule.Market memory full = rm.getMarket(rm.marketsOf(first).fullRange);
        IRiskModule.Market memory custom = rm.getMarket(rm.marketsOf(first).customRange);
        assertTrue(full.active && custom.active, "first piece: both markets of the one pool are active");
        assertEq(rm.marketsOf(second).fullRange, 0, "a pool the config does not name is not listed");
        assertEq(vm.parseJsonUintArray(vm.readFile(_out("markets")), ".marketIds").length, 2, "two markets recorded");

        // Second piece: the same config with one more pool, every step run again.
        _listedPools = 2;
        _writeConfig();
        uint256 from = _gas.length;
        this.runSteps();
        assertEq(vm.readFile(_out("avana")), avana, "the core record is unchanged");
        assertEq(_gas[from].txs, 0, "00-factories sends nothing");
        assertEq(_gas[from + 1].txs, 0, "03-avana deploys nothing again");
        assertEq(_gas[from + 2].txs, 0, "listing-setup has nothing new");
        IRiskModule.Market memory fullAfter = rm.getMarket(rm.marketsOf(first).fullRange);
        IRiskModule.Market memory customAfter = rm.getMarket(rm.marketsOf(first).customRange);
        assertEq(fullAfter.vaultToken, full.vaultToken, "the first pool keeps its vault token");
        assertEq(fullAfter.lpOracle, full.lpOracle, "and its LPOracle");
        assertEq(customAfter.vaultToken, custom.vaultToken);
        assertEq(customAfter.lpOracle, custom.lpOracle);
        assertTrue(fullAfter.active && customAfter.active, "the first piece stays active");
        assertTrue(rm.getMarket(rm.marketsOf(second).fullRange).active, "second piece: Full range active");
        assertTrue(rm.getMarket(rm.marketsOf(second).customRange).active, "second piece: Custom range active");
        uint256[] memory ids = vm.parseJsonUintArray(vm.readFile(_out("markets")), ".marketIds");
        assertEq(ids.length, 4, "markets.json holds both pieces");
        assertEq(ids[0], rm.marketsOf(first).fullRange, "the first piece keeps its place in the record");

        // Nothing new: no step sends a transaction.
        from = _gas.length;
        this.runSteps();
        for (uint256 i = from; i < _gas.length; ++i) {
            assertEq(_gas[i].txs, 0, string.concat(_gas[i].step, " sends nothing when nothing is new"));
        }
        _logGas();
    }
}
