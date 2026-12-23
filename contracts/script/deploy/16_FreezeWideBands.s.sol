// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IRiskModule} from "../../src/interfaces/IRiskModule.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {DeployBase} from "./lib/DeployBase.sol";
import {Vm} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";
import {IMulticall3} from "forge-std/interfaces/IMulticall3.sol";

/// @notice `SpokeConfigurator.updateFrozen` (aave-v4 a3ef63e): sets one reserve's `frozen` flag, keeps the others.
interface IFreezeConfigurator {
    function updateFrozen(
        address spoke,
        uint256 reserveId,
        bool frozen
    ) external;
}

/// @notice The governance executor's owner (Aave's `Executor` is `Ownable`).
interface IFreezeExecutorOwner {
    function owner() external view returns (address);
}

/// @notice OpenZeppelin `AccessManager.canCall`, the Aave V4 AccessManager.
interface IFreezeAccessManager {
    function canCall(
        address caller,
        address target,
        bytes4 selector
    ) external view returns (bool immediate, uint32 delay);
}

/// @title FreezeWideBands
/// @notice Step 16, test networks only: the 21 Dec custom-range relist (`relist-custom-ranges.ts`) gave pools a narrow
/// band and moved their route to it, and left the old wide band active. This freezes each old band's vault-token
/// reserve on its CDP Spoke (`SpokeConfigurator.updateFrozen(spoke, reserveId, true)` by the governance executor): no
/// new supply, so no new pledge into it. Nothing is removed. A frozen reserve still allows withdraw, repay, turning
/// collateral off and liquidation (Aave V4 `Spoke._validateWithdraw`, `_validateRepay`, `LiquidationLogic`), so open
/// positions stay withdrawable and repayable.
/// - Old band: a band (`kind` custom-range) market of a pool that is not the pool's band in `RiskModule.marketsOf`
///   and whose band is wider than that one. An older band that is not wider stops the run.
/// - Open positions: each old band's `Supply` logs (from `AVANA_FROM_BLOCK`, default the deployment's first block, in
///   `AVANA_LOG_RANGE` blocks, default 10,000) give its accounts; each with supplied shares is listed with its supply and
///   its debt on the Spoke.
/// - Checks: the sender is the executor's `owner()`; the executor may call `updateFrozen` at once.
/// - Sends: one `executeTransaction(Multicall3, 0, "", aggregate3(calls), true)` per CDP Spoke. A reserve frozen
///   already is skipped. `AVANA_DRY_RUN=1` lists and sends nothing. After the sends each reserve reads back frozen with
///   its other flags and its collateral risk as before.
/// - Writes `<AVANA_DEPLOYMENT>/aip-AvanaFreezeWideBands.json` (targets, labels, calldatas).
contract FreezeWideBands is DeployBase {
    address internal constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;
    string internal constant AIP = "AvanaFreezeWideBands";
    bytes32 internal constant SUPPLY_TOPIC = keccak256("Supply(uint256,address,address,uint256,uint256)");

    /// @dev One band market of the manifest.
    struct Band {
        uint256 marketId;
        uint256 integrationId;
        bytes32 pool;
        address spoke;
        uint256 reserveId;
        int256 lower;
        int256 upper;
        string name;
    }

    struct Planned {
        address spoke;
        uint256 reserveId;
        IAaveV4Spoke.ReserveConfig before;
    }

    string internal dir;
    string internal manifest;
    address internal executor;
    address internal configurator;

    Band[] internal bands;
    address[] internal debtSpokes;
    uint256[] internal debtReserveIds;
    uint256[] internal integrationIds;
    address[] internal riskModules;

    Planned[] internal planned;
    bytes[] internal datas;
    string[] internal labels;
    uint256[] internal batchEnds;
    uint256 internal openPositions;

    function run() external {
        require(block.chainid != 1 && block.chainid != 8453, "on Ethereum and Base the Aave DAO freezes reserves");
        dir = vm.envOr("AVANA_DEPLOYMENT", string.concat(OUTPUT_DIR, "/", _network()));
        manifest = _read("manifest");
        string memory aave = _read("aave");
        require(vm.parseJsonUint(manifest, ".chainId") == block.chainid, "the RPC's chain is not the deployment's");

        executor = vm.parseJsonAddress(manifest, ".roles.aaveGovernanceExecutor");
        address controller = IFreezeExecutorOwner(executor).owner();
        (, address sender,) = vm.readCallers();
        require(
            sender == controller,
            string.concat("send as the governance executor's owner: --sender ", vm.toString(controller))
        );
        configurator = vm.parseJsonAddress(aave, ".spokeConfigurator");
        (bool immediate, uint32 delay) = IFreezeAccessManager(vm.parseJsonAddress(aave, ".accessManager"))
            .canCall(executor, configurator, IFreezeConfigurator.updateFrozen.selector);
        require(immediate && delay == 0, "the governance executor cannot call updateFrozen at once");

        _loadManifest();
        uint256 from = vm.envOr("AVANA_FROM_BLOCK", vm.parseJsonUint(manifest, ".avana.accessManager.startBlock"));
        uint256 range = vm.envOr("AVANA_LOG_RANGE", uint256(10_000));
        require(range != 0, "AVANA_LOG_RANGE must be above 0");

        string[] memory spokeLabels = vm.parseJsonKeys(aave, ".spokes");
        uint256 old;
        for (uint256 s = 0; s < spokeLabels.length; ++s) {
            address spoke = vm.parseJsonAddress(aave, string.concat(".spokes.", spokeLabels[s], ".proxy"));
            uint256 start = planned.length;
            for (uint256 i = 0; i < bands.length; ++i) {
                if (bands[i].spoke != spoke || !_isOldBand(i)) continue;
                ++old;
                _plan(spokeLabels[s], bands[i], from, range);
            }
            if (planned.length > start) batchEnds.push(planned.length);
        }
        console2.log(string.concat("AIP ", AIP, ": old wide bands, to freeze"), old, planned.length);
        console2.log(string.concat("AIP ", AIP, ": open positions on old wide bands"), openPositions);
        if (planned.length == 0) {
            console2.log(string.concat("AIP ", AIP, ": nothing to freeze"));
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
        console2.log(string.concat("AIP ", AIP, ": executed by the governance executor"), executor, planned.length);
    }

    // ─── Inputs ───

    function _read(
        string memory file
    ) private view returns (string memory) {
        string memory path = string.concat(vm.projectRoot(), "/", dir, "/", file, ".json");
        require(vm.exists(path), string.concat("missing ", path, ": set AVANA_DEPLOYMENT to the deployment's folder"));
        return vm.readFile(path);
    }

    function _loadManifest() private {
        uint256 n = _count(manifest, ".markets");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".markets[", vm.toString(i), "]");
            string memory kind = vm.parseJsonString(manifest, string.concat(k, ".kind"));
            if (keccak256(bytes(kind)) != keccak256("custom-range")) continue;
            bands.push(
                Band({
                    marketId: vm.parseUint(vm.parseJsonString(manifest, string.concat(k, ".marketId"))),
                    integrationId: vm.parseJsonUint(manifest, string.concat(k, ".integrationId")),
                    pool: vm.parseJsonBytes32(manifest, string.concat(k, ".pool")),
                    spoke: vm.parseJsonAddress(manifest, string.concat(k, ".spoke")),
                    reserveId: vm.parseUint(vm.parseJsonString(manifest, string.concat(k, ".reserveId"))),
                    lower: vm.parseJsonInt(manifest, string.concat(k, ".bandLower")),
                    upper: vm.parseJsonInt(manifest, string.concat(k, ".bandUpper")),
                    name: vm.parseJsonString(manifest, string.concat(k, ".name"))
                })
            );
        }
        uint256 g = _count(manifest, ".avana.integrations");
        for (uint256 i = 0; i < g; ++i) {
            string memory k = string.concat(".avana.integrations[", vm.toString(i), "]");
            integrationIds.push(vm.parseJsonUint(manifest, string.concat(k, ".integrationId")));
            riskModules.push(vm.parseJsonAddress(manifest, string.concat(k, ".riskModule.address")));
        }
        uint256 d = _count(manifest, ".debtReserves");
        for (uint256 i = 0; i < d; ++i) {
            string memory k = string.concat(".debtReserves[", vm.toString(i), "]");
            debtSpokes.push(vm.parseJsonAddress(manifest, string.concat(k, ".spoke")));
            debtReserveIds.push(vm.parseUint(vm.parseJsonString(manifest, string.concat(k, ".debtReserveId"))));
        }
    }

    /// @notice The RiskModule of integration `id`, from the manifest's `avana.integrations`.
    function _riskModule(
        uint256 id
    ) private view returns (address) {
        for (uint256 i = 0; i < integrationIds.length; ++i) {
            if (integrationIds[i] == id) return riskModules[i];
        }
        revert(string.concat("no RiskModule for integration ", vm.toString(id)));
    }

    // ─── Plan ───

    /// @notice Whether band `i` is an old band: its pool's RiskModule routes to another band, which is narrower.
    function _isOldBand(
        uint256 i
    ) private view returns (bool) {
        Band memory b = bands[i];
        uint256 current = IRiskModule(_riskModule(b.integrationId)).marketsOf(b.pool).customRange;
        if (current == b.marketId) return false;
        for (uint256 j = 0; j < bands.length; ++j) {
            Band memory c = bands[j];
            if (c.marketId != current || c.integrationId != b.integrationId || c.pool != b.pool) continue;
            require(
                b.upper - b.lower > c.upper - c.lower,
                string.concat(
                    _label(b), ": an older band that is not wider than the current one, market ", vm.toString(current)
                )
            );
            return true;
        }
        revert(
            string.concat(
                _label(b), ": the pool's current band, market ", vm.toString(current), ", is not in the manifest"
            )
        );
    }

    function _plan(
        string memory spokeLabel,
        Band memory b,
        uint256 from,
        uint256 range
    ) private {
        IAaveV4Spoke.ReserveConfig memory c = IAaveV4Spoke(b.spoke).getReserveConfig(b.reserveId);
        string memory line = string.concat(spokeLabel, " reserve ", vm.toString(b.reserveId), " ", _label(b));
        _listOpen(line, b, from, range);
        if (c.frozen) {
            console2.log(string.concat(line, ": frozen already"));
            return;
        }
        console2.log(string.concat(line, ": freeze"));
        planned.push(Planned({spoke: b.spoke, reserveId: b.reserveId, before: c}));
        datas.push(abi.encodeCall(IFreezeConfigurator.updateFrozen, (b.spoke, b.reserveId, true)));
        labels.push(string.concat(line, ": freeze"));
    }

    /// @notice Logs each account with supplied shares in band `b`'s reserve, with its supply and Spoke debt.
    function _listOpen(
        string memory line,
        Band memory b,
        uint256 from,
        uint256 range
    ) private {
        bytes32[] memory topics = new bytes32[](2);
        topics[0] = SUPPLY_TOPIC;
        topics[1] = bytes32(b.reserveId);
        uint256 head = block.number;
        address[] memory seen = new address[](0);
        for (uint256 lo = from; lo <= head; lo += range) {
            uint256 hi = lo + range - 1;
            if (hi > head) hi = head;
            Vm.EthGetLogs[] memory logs = vm.eth_getLogs(lo, hi, b.spoke, topics);
            for (uint256 j = 0; j < logs.length; ++j) {
                address user = address(uint160(uint256(logs[j].topics[3])));
                if (_contains(seen, user)) continue;
                seen = _append(seen, user);
                _logOpen(line, b.spoke, b.reserveId, user);
            }
        }
    }

    /// @notice Logs `user` when it has supplied shares in reserve `reserveId` of `spoke`, with its supply and debt.
    function _logOpen(
        string memory line,
        address spoke,
        uint256 reserveId,
        address user
    ) private {
        if (IAaveV4Spoke(spoke).getUserSuppliedShares(reserveId, user) == 0) return;
        ++openPositions;
        string memory supplied = vm.toString(IAaveV4Spoke(spoke).getUserSuppliedAssets(reserveId, user));
        console2.log(
            string.concat(
                line,
                ": open position ",
                vm.toString(user),
                " supplied ",
                supplied,
                " debt ",
                vm.toString(_debt(spoke, user))
            )
        );
    }

    /// @notice `user`'s drawn plus premium debt over `spoke`'s debt reserves, in each reserve's own units, summed.
    function _debt(
        address spoke,
        address user
    ) private view returns (uint256 total) {
        for (uint256 i = 0; i < debtSpokes.length; ++i) {
            if (debtSpokes[i] == spoke) total += IAaveV4Spoke(spoke).getUserTotalDebt(debtReserveIds[i], user);
        }
    }

    /// @notice A band's log label: market id, name and kind.
    function _label(
        Band memory b
    ) private pure returns (string memory) {
        return string.concat(
            "market ",
            vm.toString(b.integrationId),
            ".",
            vm.toString(b.marketId),
            " ",
            b.name,
            " (band ",
            vm.toString(b.lower),
            " to ",
            vm.toString(b.upper),
            ")"
        );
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
        address[] memory targets = new address[](planned.length);
        for (uint256 i = 0; i < planned.length; ++i) {
            targets[i] = configurator;
        }
        string memory o = string.concat("aip.", AIP);
        vm.serializeString(o, "name", AIP);
        vm.serializeAddress(o, "executor", executor);
        vm.serializeAddress(o, "targets", targets);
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
                    calls[i - from] = IMulticall3.Call3({target: configurator, allowFailure: false, callData: datas[i]});
                }
                IAaveExecutor(executor)
                    .executeTransaction(MULTICALL3, 0, "", abi.encodeCall(IMulticall3.aggregate3, (calls)), true);
            } else {
                for (uint256 i = from; i < end; ++i) {
                    IAaveExecutor(executor).executeTransaction(configurator, 0, "", datas[i], false);
                }
            }
            from = end;
        }
        vm.stopBroadcast();
    }

    /// @notice Each reserve reads back frozen, with its collateral risk and other flags as before.
    function _verify() private view {
        for (uint256 i = 0; i < planned.length; ++i) {
            Planned memory p = planned[i];
            IAaveV4Spoke.ReserveConfig memory c = IAaveV4Spoke(p.spoke).getReserveConfig(p.reserveId);
            require(c.frozen, string.concat("not frozen: ", labels[i]));
            require(
                c.collateralRisk == p.before.collateralRisk && c.paused == p.before.paused
                    && c.borrowable == p.before.borrowable && c.receiveSharesEnabled == p.before.receiveSharesEnabled,
                string.concat("other settings changed: ", labels[i])
            );
        }
    }
}
