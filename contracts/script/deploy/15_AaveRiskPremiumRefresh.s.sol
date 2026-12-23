// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {DeployBase} from "./lib/DeployBase.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {IMulticall3} from "forge-std/interfaces/IMulticall3.sol";

/// @notice Aave V4 `ISpoke` (a3ef63e) calls the refresh uses; `IAaveV4Spoke` carries only Avana's own.
interface ISpokeRiskPremium {
    /// @dev Caller: `onBehalfOf`, its position manager, or a holder of SPOKE_USER_POSITION_UPDATER_ROLE (302).
    function updateUserRiskPremium(
        address onBehalfOf
    ) external;

    function getUserLastRiskPremium(
        address user
    ) external view returns (uint256);
}

/// @notice The governance executor's owner (Aave's `Executor` is `Ownable`).
interface IRefreshExecutorOwner {
    function owner() external view returns (address);
}

/// @notice OpenZeppelin `AccessManager.canCall`, the Aave V4 AccessManager.
interface IRefreshAccessManager {
    function canCall(
        address caller,
        address target,
        bytes4 selector
    ) external view returns (bool immediate, uint32 delay);
}

/// @title AaveRiskPremiumRefresh
/// @notice Step 15, test networks only: after `14-collateral-risk`, every borrower of every CDP Spoke whose stored risk
/// premium is not the one its collateral gives now gets `Spoke.updateUserRiskPremium`, so existing debt pays the new
/// collateral risk (a borrower keeps the stored premium until its next action otherwise).
/// - Borrowers: each CDP Spoke's `Borrow` logs (the `user` topic) from `AVANA_FROM_BLOCK` (default the deployment's
///   first block, the manifest's AccessManager `startBlock`) to the head, in `AVANA_LOG_RANGE` blocks (default 10,000,
///   the RPC's limit). A user with no drawn or premium debt on any of the Spoke's debt reserves is left out, as is one
///   whose `getUserLastRiskPremium` already equals `getUserAccountData().riskPremium`.
/// - Checks: the sender is the executor's `owner()`; the executor may call `updateUserRiskPremium` on each Spoke at once.
/// - Sends: per CDP Spoke, `executeTransaction(Multicall3, 0, "", aggregate3(calls), true)` by the executor's owner, at
///   most `AVANA_REFRESH_BATCH` (default 25, under the 2^24 transaction gas cap) users per transaction. `AVANA_DRY_RUN=1` lists them and sends nothing.
///   After the sends each user reads back with its new premium.
/// - Writes `<AVANA_DEPLOYMENT>/aip-AvanaRiskPremiumRefresh.json` (users, spokes, calldatas).
/// @dev Inputs as `14_AaveCollateralRisk`: `AVANA_DEPLOYMENT` (from `contracts/`), its `manifest.json` and `aave.json`.
contract AaveRiskPremiumRefresh is DeployBase {
    address internal constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;
    string internal constant AIP = "AvanaRiskPremiumRefresh";
    bytes32 internal constant BORROW_TOPIC = keccak256("Borrow(uint256,address,address,uint256,uint256)");

    string internal dir;
    address internal executor;

    address[] internal marketSpokes;
    address[] internal debtSpokes;
    uint256[] internal debtReserveIds;

    address[] internal spokes;
    address[] internal users;
    uint256[] internal premiums;
    string[] internal labels;
    bytes[] internal datas;
    /// @dev Per transaction: the end (exclusive) of its calls in `users`.
    uint256[] internal batchEnds;

    function run() external {
        require(block.chainid != 1 && block.chainid != 8453, "on Ethereum and Base the Aave DAO refreshes premiums");
        dir = vm.envOr("AVANA_DEPLOYMENT", string.concat(OUTPUT_DIR, "/", _network()));
        string memory manifest = _read("manifest");
        string memory aave = _read("aave");
        require(vm.parseJsonUint(manifest, ".chainId") == block.chainid, "the RPC's chain is not the deployment's");

        executor = vm.parseJsonAddress(manifest, ".roles.aaveGovernanceExecutor");
        address controller = IRefreshExecutorOwner(executor).owner();
        (, address sender,) = vm.readCallers();
        require(
            sender == controller,
            string.concat("send as the governance executor's owner: --sender ", vm.toString(controller))
        );
        address accessManager = vm.parseJsonAddress(aave, ".accessManager");
        _loadManifest(manifest);

        uint256 from = vm.envOr("AVANA_FROM_BLOCK", vm.parseJsonUint(manifest, ".avana.accessManager.startBlock"));
        uint256 range = vm.envOr("AVANA_LOG_RANGE", uint256(10_000));
        uint256 batch = vm.envOr("AVANA_REFRESH_BATCH", uint256(25));
        require(range != 0 && batch != 0, "AVANA_LOG_RANGE and AVANA_REFRESH_BATCH must be above 0");

        string[] memory spokeLabels = vm.parseJsonKeys(aave, ".spokes");
        uint256 borrowersSeen;
        for (uint256 i = 0; i < spokeLabels.length; ++i) {
            address spoke = vm.parseJsonAddress(aave, string.concat(".spokes.", spokeLabels[i], ".proxy"));
            if (!_hasMarkets(spoke)) continue;
            (bool immediate, uint32 delay) = IRefreshAccessManager(accessManager)
                .canCall(executor, spoke, ISpokeRiskPremium.updateUserRiskPremium.selector);
            require(
                immediate && delay == 0,
                string.concat(spokeLabels[i], ": the governance executor cannot call updateUserRiskPremium at once")
            );
            borrowersSeen += _planSpoke(spokeLabels[i], spoke, from, range, batch);
        }
        console2.log(string.concat("AIP ", AIP, ": borrowers with debt, users to refresh"), borrowersSeen, users.length);
        if (users.length == 0) {
            console2.log(string.concat("AIP ", AIP, ": nothing to refresh, every premium is current"));
            return;
        }
        _write();
        console2.log(string.concat("AIP ", AIP, ": executor transactions"), batchEnds.length);
        if (vm.envOr("AVANA_DRY_RUN", false)) {
            console2.log(string.concat("AIP ", AIP, ": dry run, nothing sent"));
            return;
        }
        _send(controller);
        _verify();
        console2.log(string.concat("AIP ", AIP, ": executed by the governance executor"), executor, users.length);
    }

    // ─── Inputs ───

    function _read(
        string memory file
    ) private view returns (string memory) {
        string memory path = string.concat(vm.projectRoot(), "/", dir, "/", file, ".json");
        require(vm.exists(path), string.concat("missing ", path, ": set AVANA_DEPLOYMENT to the deployment's folder"));
        return vm.readFile(path);
    }

    function _loadManifest(
        string memory json
    ) private {
        uint256 n = _count(json, ".markets");
        for (uint256 i = 0; i < n; ++i) {
            marketSpokes.push(vm.parseJsonAddress(json, string.concat(".markets[", vm.toString(i), "].spoke")));
        }
        uint256 d = _count(json, ".debtReserves");
        for (uint256 i = 0; i < d; ++i) {
            string memory k = string.concat(".debtReserves[", vm.toString(i), "]");
            debtSpokes.push(vm.parseJsonAddress(json, string.concat(k, ".spoke")));
            debtReserveIds.push(vm.parseUint(vm.parseJsonString(json, string.concat(k, ".debtReserveId"))));
        }
    }

    function _hasMarkets(
        address spoke
    ) private view returns (bool) {
        for (uint256 i = 0; i < marketSpokes.length; ++i) {
            if (marketSpokes[i] == spoke) return true;
        }
        return false;
    }

    // ─── Plan ───

    /// @notice Plans each borrower of `spoke` whose premium is stale; returns the number of borrowers with debt.
    function _planSpoke(
        string memory label,
        address spoke,
        uint256 from,
        uint256 range,
        uint256 batch
    ) private returns (uint256 withDebt) {
        address[] memory seen = _borrowers(spoke, from, range);
        uint256 start = users.length;
        for (uint256 i = 0; i < seen.length; ++i) {
            if (!_hasDebt(spoke, seen[i])) continue;
            ++withDebt;
            uint256 stored = ISpokeRiskPremium(spoke).getUserLastRiskPremium(seen[i]);
            uint256 current = IAaveV4Spoke(spoke).getUserAccountData(seen[i]).riskPremium;
            string memory line = string.concat(
                label,
                " ",
                vm.toString(seen[i]),
                ": premium ",
                vm.toString(stored),
                " -> ",
                vm.toString(current),
                " bps"
            );
            if (stored == current) {
                console2.log(string.concat(line, " (current)"));
                continue;
            }
            console2.log(line);
            spokes.push(spoke);
            users.push(seen[i]);
            premiums.push(current);
            labels.push(line);
            datas.push(abi.encodeCall(ISpokeRiskPremium.updateUserRiskPremium, (seen[i])));
            if ((users.length - start) % batch == 0) batchEnds.push(users.length);
        }
        if (users.length > start && (batchEnds.length == 0 || batchEnds[batchEnds.length - 1] != users.length)) {
            batchEnds.push(users.length);
        }
        console2.log(string.concat(label, ": borrowers seen, with debt"), seen.length, withDebt);
    }

    /// @notice The distinct `user` topics of `spoke`'s `Borrow` logs from block `from` to the head.
    function _borrowers(
        address spoke,
        uint256 from,
        uint256 range
    ) private view returns (address[] memory found) {
        bytes32[] memory topics = new bytes32[](1);
        topics[0] = BORROW_TOPIC;
        uint256 head = block.number;
        found = new address[](0);
        for (uint256 lo = from; lo <= head; lo += range) {
            uint256 hi = lo + range - 1;
            if (hi > head) hi = head;
            Vm.EthGetLogs[] memory logs = vm.eth_getLogs(lo, hi, spoke, topics);
            for (uint256 j = 0; j < logs.length; ++j) {
                address user = address(uint160(uint256(logs[j].topics[3])));
                if (!_contains(found, user)) found = _append(found, user);
            }
        }
    }

    function _hasDebt(
        address spoke,
        address user
    ) private view returns (bool) {
        for (uint256 i = 0; i < debtSpokes.length; ++i) {
            if (debtSpokes[i] != spoke) continue;
            if (IAaveV4Spoke(spoke).getUserTotalDebt(debtReserveIds[i], user) != 0) return true;
        }
        return false;
    }

    function _contains(
        address[] memory list,
        address a
    ) private pure returns (bool) {
        for (uint256 i = 0; i < list.length; ++i) {
            if (list[i] == a) return true;
        }
        return false;
    }

    function _append(
        address[] memory list,
        address a
    ) private pure returns (address[] memory out) {
        out = new address[](list.length + 1);
        for (uint256 i = 0; i < list.length; ++i) {
            out[i] = list[i];
        }
        out[list.length] = a;
    }

    // ─── Send ───

    function _write() private {
        string memory o = string.concat("aip.", AIP);
        vm.serializeString(o, "name", AIP);
        vm.serializeAddress(o, "executor", executor);
        vm.serializeAddress(o, "targets", spokes);
        vm.serializeAddress(o, "users", users);
        vm.serializeString(o, "labels", labels);
        vm.writeJson(
            vm.serializeBytes(o, "calldatas", datas), string.concat(vm.projectRoot(), "/", dir, "/aip-", AIP, ".json")
        );
    }

    function _send(
        address controller
    ) private {
        bool multicall = MULTICALL3.code.length != 0;
        uint256 from;
        vm.startBroadcast(controller);
        for (uint256 b = 0; b < batchEnds.length; ++b) {
            uint256 end = batchEnds[b];
            if (multicall) {
                IMulticall3.Call3[] memory calls = new IMulticall3.Call3[](end - from);
                for (uint256 i = from; i < end; ++i) {
                    calls[i - from] = IMulticall3.Call3({target: spokes[i], allowFailure: false, callData: datas[i]});
                }
                IAaveExecutor(executor)
                    .executeTransaction(MULTICALL3, 0, "", abi.encodeCall(IMulticall3.aggregate3, (calls)), true);
            } else {
                for (uint256 i = from; i < end; ++i) {
                    IAaveExecutor(executor).executeTransaction(spokes[i], 0, "", datas[i], false);
                }
            }
            from = end;
        }
        vm.stopBroadcast();
    }

    /// @notice Each refreshed user reads back with the premium planned for it.
    function _verify() private view {
        for (uint256 i = 0; i < users.length; ++i) {
            require(
                ISpokeRiskPremium(spokes[i]).getUserLastRiskPremium(users[i]) == premiums[i],
                string.concat("not refreshed: ", labels[i])
            );
        }
    }
}
