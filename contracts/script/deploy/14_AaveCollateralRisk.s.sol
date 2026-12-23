// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../src/dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Spoke} from "../../src/dependencies/aave/IAaveV4Spoke.sol";
import {ILPOracle} from "../../src/interfaces/ILPOracle.sol";
import {IAaveExecutor} from "./lib/AavePayloads.sol";
import {CollateralRiskMap} from "./lib/CollateralRiskMap.sol";
import {DeployBase} from "./lib/DeployBase.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {console2} from "forge-std/console2.sol";
import {IMulticall3} from "forge-std/interfaces/IMulticall3.sol";

/// @notice `SpokeConfigurator.updateCollateralRisk` (aave-v4 a3ef63e): sets one reserve's `collateralRisk` and keeps
/// its paused, frozen, borrowable and receiveSharesEnabled flags.
interface ICollateralRiskConfigurator {
    function updateCollateralRisk(
        address spoke,
        uint256 reserveId,
        uint256 collateralRisk
    ) external;
}

/// @notice The governance executor's owner (Aave's `Executor` is `Ownable`).
interface IExecutorOwner {
    function owner() external view returns (address);
}

/// @notice OpenZeppelin `AccessManager.canCall`, the Aave V4 AccessManager.
interface IAccessManagerCanCall {
    function canCall(
        address caller,
        address target,
        bytes4 selector
    ) external view returns (bool immediate, uint32 delay);
}

/// @title AaveCollateralRisk
/// @notice Step 14, test networks only, the Aave-side AIP `AvanaCollateralRisk`: every vault-token reserve of every CDP
/// Spoke of a deployment gets the collateral risk `CollateralRiskMap` gives its Spoke's label and its pool's two tokens
/// (the risk `10_AaveListingPayload` lists new markets with). Markets listed before that carry 0.
/// - Inputs: `<AVANA_DEPLOYMENT>/manifest.json` (markets, debt reserves, the governance executor) and `aave.json`
///   (Spoke labels, SpokeConfigurator, AccessManager); `AVANA_DEPLOYMENT` is relative to `contracts/`, default
///   `deployments-local/<AVANA_NETWORK>`.
/// - Checks before anything is sent: the sender is the executor's `owner()`; the executor may call
///   `updateCollateralRisk` at once; each CDP Spoke's reserves on chain are the manifest's debt reserves (skipped) and
///   vault-token reserves (updated), anything else stops the run, as does a manifest market missing on chain; each debt
///   reserve's Hub `riskPremiumThreshold` on that Spoke allows the Spoke's highest new risk.
/// - Sends: per CDP Spoke, one `executeTransaction(Multicall3, 0, "", aggregate3(calls), true)` by the executor's
///   owner, a delegatecall so each `updateCollateralRisk` comes from the executor (as `relist-custom-ranges.ts`);
///   without Multicall3 (a bare anvil) one `executeTransaction` per call. A reserve already at its risk is skipped, so
///   a rerun sends nothing. After the sends the script reads each reserve back (its risk and unchanged flags).
/// - Writes `<AVANA_DEPLOYMENT>/aip-AvanaCollateralRisk.json` (targets, labels, calldatas).
/// @dev Existing borrowers keep their stored premium until their next action or `Spoke.updateUserRiskPremium`
/// (services/indexer/EXPORT.md, "Risk premium refresh"). Refused on Ethereum and Base, where the Aave DAO decides.
contract AaveCollateralRisk is DeployBase {
    address internal constant MULTICALL3 = 0xcA11bde05977b3631167028862bE2a173976CA11;
    string internal constant AIP = "AvanaCollateralRisk";

    /// @dev One row of the manifest's `markets`.
    struct Market {
        address spoke;
        uint256 reserveId;
        address vaultToken;
        address lpOracle;
        string name;
    }

    /// @dev One planned `updateCollateralRisk`, with the flags it must leave as they are.
    struct Planned {
        address spoke;
        uint256 reserveId;
        uint24 risk;
        IAaveV4Spoke.ReserveConfig before;
    }

    string internal dir;
    address internal executor;
    address internal configurator;

    Market[] internal markets;
    address[] internal debtSpokes;
    uint256[] internal debtReserveIds;

    Planned[] internal planned;
    bytes[] internal datas;
    string[] internal labels;
    /// @dev Per CDP Spoke with calls: the end (exclusive) of its calls in `planned`.
    uint256[] internal batchEnds;
    /// @dev Manifest markets found on chain, over every CDP Spoke.
    uint256 internal seenMarkets;

    function run() external {
        require(block.chainid != 1 && block.chainid != 8453, "on Ethereum and Base the Aave DAO sets collateral risk");
        dir = vm.envOr("AVANA_DEPLOYMENT", string.concat(OUTPUT_DIR, "/", _network()));
        string memory manifest = _read("manifest");
        string memory aave = _read("aave");
        require(vm.parseJsonUint(manifest, ".chainId") == block.chainid, "the RPC's chain is not the deployment's");

        executor = vm.parseJsonAddress(manifest, ".roles.aaveGovernanceExecutor");
        address controller = IExecutorOwner(executor).owner();
        (, address sender,) = vm.readCallers();
        require(
            sender == controller,
            string.concat("send as the governance executor's owner: --sender ", vm.toString(controller))
        );
        configurator = vm.parseJsonAddress(aave, ".spokeConfigurator");
        (bool immediate, uint32 delay) = IAccessManagerCanCall(vm.parseJsonAddress(aave, ".accessManager"))
            .canCall(executor, configurator, ICollateralRiskConfigurator.updateCollateralRisk.selector);
        require(immediate && delay == 0, "the governance executor cannot call updateCollateralRisk at once");

        _loadManifest(manifest);
        string[] memory spokeLabels = vm.parseJsonKeys(aave, ".spokes");
        for (uint256 i = 0; i < spokeLabels.length; ++i) {
            address spoke = vm.parseJsonAddress(aave, string.concat(".spokes.", spokeLabels[i], ".proxy"));
            // Lend Spokes and Spokes without markets.
            if (_marketCount(spoke) == 0) continue;
            _planSpoke(spokeLabels[i], spoke);
        }
        _checkAllMarketsSeen();

        if (planned.length == 0) {
            console2.log(string.concat("AIP ", AIP, ": nothing to propose, every reserve has its collateral risk"));
            return;
        }
        _write();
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

    function _loadManifest(
        string memory json
    ) private {
        uint256 n = _count(json, ".markets");
        for (uint256 i = 0; i < n; ++i) {
            string memory k = string.concat(".markets[", vm.toString(i), "]");
            markets.push(
                Market({
                    spoke: vm.parseJsonAddress(json, string.concat(k, ".spoke")),
                    reserveId: vm.parseUint(vm.parseJsonString(json, string.concat(k, ".reserveId"))),
                    vaultToken: vm.parseJsonAddress(json, string.concat(k, ".vaultToken.address")),
                    lpOracle: vm.parseJsonAddress(json, string.concat(k, ".lpOracle.address")),
                    name: _labelOf(
                        vm.parseJsonString(json, string.concat(k, ".name")),
                        vm.parseJsonString(json, string.concat(k, ".kind"))
                    )
                })
            );
        }
        uint256 d = _count(json, ".debtReserves");
        for (uint256 i = 0; i < d; ++i) {
            string memory k = string.concat(".debtReserves[", vm.toString(i), "]");
            debtSpokes.push(vm.parseJsonAddress(json, string.concat(k, ".spoke")));
            debtReserveIds.push(vm.parseUint(vm.parseJsonString(json, string.concat(k, ".debtReserveId"))));
        }
    }

    /// @notice A market's log label: its name and kind, as one pool can have a full range market and bands.
    function _labelOf(
        string memory name,
        string memory kind
    ) private pure returns (string memory) {
        return string.concat(name, keccak256(bytes(kind)) == keccak256("full-range") ? " (full range)" : " (band)");
    }

    // ─── Plan ───

    /// @notice Plans each vault-token reserve of the CDP Spoke `spoke`, then checks its Hub thresholds.
    function _planSpoke(
        string memory label,
        address spoke
    ) private {
        uint256 n = IAaveV4Spoke(spoke).getReserveCount();
        uint24 highest;
        uint256 matched;
        uint256 start = planned.length;
        for (uint256 id = 0; id < n; ++id) {
            if (_isDebtReserve(spoke, id)) continue;
            // A reserve listed on the Spoke that is not one of our markets (e.g. a Hub asset listed but switched off)
            // is not collateral we price: name it and leave it. Every manifest market must still be found below.
            address underlying = IAaveV4Spoke(spoke).getReserve(id).underlying;
            if (!_isMarketToken(spoke, underlying)) {
                console2.log(
                    string.concat(
                        label,
                        " reserve ",
                        vm.toString(id),
                        " (",
                        vm.toString(underlying),
                        "): not an Avana market, skipped"
                    )
                );
                continue;
            }
            uint24 risk = _planReserve(label, spoke, id);
            ++matched;
            if (risk > highest) highest = risk;
        }
        require(
            matched == _marketCount(spoke),
            string.concat(label, ": a manifest market has no reserve on the Spoke (wrong deployment folder?)")
        );
        seenMarkets += matched;
        _checkThresholds(label, spoke, highest);
        if (planned.length > start) batchEnds.push(planned.length);
    }

    /// @notice Plans the vault-token reserve `id` of `spoke` unless it already has its risk; returns that risk.
    function _planReserve(
        string memory label,
        address spoke,
        uint256 id
    ) private returns (uint24 risk) {
        IAaveV4Spoke.Reserve memory r = IAaveV4Spoke(spoke).getReserve(id);
        Market memory m = markets[_marketOf(label, spoke, id, r.underlying)];
        risk = _riskOf(label, m.lpOracle);
        string memory line = string.concat(
            string.concat(label, " reserve ", vm.toString(id), " ", m.name),
            string.concat(": ", vm.toString(uint256(r.collateralRisk)), " -> ", vm.toString(uint256(risk)), " bps")
        );
        if (r.collateralRisk == risk) {
            console2.log(string.concat(line, " (already set)"));
            return risk;
        }
        console2.log(line);
        planned.push(
            Planned({spoke: spoke, reserveId: id, risk: risk, before: IAaveV4Spoke(spoke).getReserveConfig(id)})
        );
        datas.push(abi.encodeCall(ICollateralRiskConfigurator.updateCollateralRisk, (spoke, id, uint256(risk))));
        labels.push(line);
    }

    /// @notice Whether `underlying` is a manifest market's vault token on `spoke`.
    function _isMarketToken(
        address spoke,
        address underlying
    ) private view returns (bool) {
        for (uint256 i = 0; i < markets.length; ++i) {
            if (markets[i].spoke == spoke && markets[i].vaultToken == underlying) return true;
        }
        return false;
    }

    /// @notice The manifest market of reserve `id` on `spoke`; reverts for a reserve that is neither a manifest debt
    /// reserve nor a manifest vault token, or whose id is not the manifest's.
    function _marketOf(
        string memory label,
        address spoke,
        uint256 id,
        address underlying
    ) private view returns (uint256) {
        for (uint256 i = 0; i < markets.length; ++i) {
            if (markets[i].spoke != spoke || markets[i].vaultToken != underlying) continue;
            require(
                markets[i].reserveId == id,
                string.concat(
                    label, " reserve ", vm.toString(id), ": the manifest gives ", markets[i].name, " another id"
                )
            );
            return i;
        }
        revert(
            string.concat(
                label,
                " reserve ",
                vm.toString(id),
                " (",
                vm.toString(underlying),
                ") is neither a manifest debt reserve nor a vault token"
            )
        );
    }

    /// @notice The risk of a market: `CollateralRiskMap` of its Spoke label and its LPOracle's two token symbols.
    function _riskOf(
        string memory label,
        address lpOracle
    ) private view returns (uint24) {
        (address token0, address token1) = ILPOracle(lpOracle).tokens();
        return CollateralRiskMap.riskBps(label, IERC20Metadata(token0).symbol(), IERC20Metadata(token1).symbol());
    }

    /// @notice Each debt reserve's Hub `riskPremiumThreshold` on `spoke` must allow a user premium of `highest`: the
    /// Hub refuses a premium change past the threshold (`Hub._applyPremiumDelta`, `InvalidPremiumChange`).
    function _checkThresholds(
        string memory label,
        address spoke,
        uint24 highest
    ) private view {
        for (uint256 i = 0; i < debtSpokes.length; ++i) {
            if (debtSpokes[i] != spoke) continue;
            uint24 threshold = _threshold(spoke, debtReserveIds[i]);
            if (threshold >= highest) continue;
            revert(
                string.concat(
                    string.concat(
                        label, ": the Hub's riskPremiumThreshold of debt reserve ", vm.toString(debtReserveIds[i])
                    ),
                    string.concat(" is ", vm.toString(uint256(threshold)), " bps, below the new collateral risk "),
                    vm.toString(uint256(highest))
                )
            );
        }
    }

    /// @notice The Hub `riskPremiumThreshold` of debt reserve `id` on `spoke`; "no threshold" as `type(uint24).max`.
    function _threshold(
        address spoke,
        uint256 id
    ) private view returns (uint24) {
        IAaveV4Spoke.Reserve memory r = IAaveV4Spoke(spoke).getReserve(id);
        IAaveV4Hub hub = IAaveV4Hub(r.hub);
        uint24 threshold = hub.getSpokeConfig(r.assetId, spoke).riskPremiumThreshold;
        return threshold == hub.MAX_RISK_PREMIUM_THRESHOLD() ? type(uint24).max : threshold;
    }

    function _isDebtReserve(
        address spoke,
        uint256 id
    ) private view returns (bool) {
        for (uint256 i = 0; i < debtSpokes.length; ++i) {
            if (debtSpokes[i] == spoke && debtReserveIds[i] == id) return true;
        }
        return false;
    }

    function _marketCount(
        address spoke
    ) private view returns (uint256 n) {
        for (uint256 i = 0; i < markets.length; ++i) {
            if (markets[i].spoke == spoke) ++n;
        }
    }

    /// @notice Every manifest market was found on a Spoke of `aave.json` (`_planSpoke` counts each Spoke's).
    function _checkAllMarketsSeen() private view {
        require(seenMarkets == markets.length, "a manifest market's Spoke is missing from aave.json");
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

    /// @notice Each updated reserve reads back with its new risk and its flags as before.
    function _verify() private view {
        for (uint256 i = 0; i < planned.length; ++i) {
            Planned memory p = planned[i];
            IAaveV4Spoke.ReserveConfig memory c = IAaveV4Spoke(p.spoke).getReserveConfig(p.reserveId);
            require(c.collateralRisk == p.risk, string.concat("not set: ", labels[i]));
            require(
                c.paused == p.before.paused && c.frozen == p.before.frozen && c.borrowable == p.before.borrowable
                    && c.receiveSharesEnabled == p.before.receiveSharesEnabled,
                string.concat("flags changed: ", labels[i])
            );
        }
    }
}
