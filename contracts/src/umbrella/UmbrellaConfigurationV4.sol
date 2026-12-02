// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4PriceFeed as AggregatorInterface} from "../dependencies/aave/IAaveV4PriceFeed.sol";
import {IAaveV4Spoke} from "../dependencies/aave/IAaveV4Spoke.sol";
import {IAaveV4TokenizationSpoke} from "../dependencies/aave/IAaveV4TokenizationSpoke.sol";
import {UmbrellaMath} from "./libraries/UmbrellaMath.sol";

import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {EnumerableMap} from "@openzeppelin/contracts/utils/structs/EnumerableMap.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import {IUmbrellaConfigurationBase} from "./interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "./interfaces/IUmbrellaConfigurationV4.sol";

import {UmbrellaBase} from "./UmbrellaBase.sol";

/**
 * @title UmbrellaConfigurationV4
 * @notice This abstract contract provides base configuration for covering `spoke`s of an Aave V4 `Hub`,
 * including setting `UmbrellaStakeToken`s, `liquidationFee`s, `underlyingOracle`s for pricing, and tracking deficit.
 * @dev Deficit is tracked per `spoke`, while slashing configurations are shared by every `spoke` covered by a
 * hub asset, i.e. an `assetId` of a `hub`. A single instance can cover several `Hub`s.
 * @author BGD labs; forked and extended by Avana Labs
 */
abstract contract UmbrellaConfigurationV4 is UmbrellaBase, IUmbrellaConfigurationV4 {
    using EnumerableMap for EnumerableMap.AddressToUintMap;
    using EnumerableSet for EnumerableSet.AddressSet;
    using SafeCast for uint256;
    using UmbrellaMath for uint256;

    /// @custom:storage-location erc7201:umbrella.storage.UmbrellaConfigurationV4
    struct UmbrellaConfigurationV4Storage {
        /// @notice Map of hub assets and their data
        mapping(address hub => mapping(uint256 assetId => AssetData)) assetsData;
        /// @notice Map of stake addresses and their data
        mapping(address umbrellaStake => StakeTokenData) stakesData;
        /// @notice Address that is receiving the slashed funds
        address slashedFundsRecipient;
    }

    // keccak256(abi.encode(uint256(keccak256("umbrella.storage.UmbrellaConfigurationV4")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant UMBRELLA_CONFIGURATION_V4_STORAGE =
        0x79ae8116f23f55540731e4e4a7167ee397486dbd01fb916cafa204d8e498b900;

    function _getUmbrellaConfigurationV4Storage() private pure returns (UmbrellaConfigurationV4Storage storage $) {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            $.slot := UMBRELLA_CONFIGURATION_V4_STORAGE
        }
    }

    function __UmbrellaConfigurationV4_init(
        address slashedFundsRecipient
    ) internal onlyInitializing {
        require(slashedFundsRecipient != address(0), ZeroAddress());

        _getUmbrellaConfigurationV4Storage().slashedFundsRecipient = slashedFundsRecipient;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function updateSlashingConfigs(
        SlashingConfigUpdate[] calldata slashingConfigs
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        for (uint256 i; i < slashingConfigs.length; ++i) {
            _updateSlashingConfig(slashingConfigs[i]);
        }
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function removeSlashingConfigs(
        SlashingConfigRemoval[] calldata removalPairs
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        UmbrellaConfigurationV4Storage storage $ = _getUmbrellaConfigurationV4Storage();

        for (uint256 i; i < removalPairs.length; ++i) {
            AssetData storage assetData = $.assetsData[removalPairs[i].hub][removalPairs[i].assetId];

            bool configRemoved = assetData.configurationMap.remove(removalPairs[i].umbrellaStake);
            if (configRemoved) {
                // `StakeTokenData` is only flagged as deactivated, so that `underlyingOracle` remains readable
                // and function `latestAnswer` inside `UmbrellaStakeToken` stays workable after config removal
                // This oracle should not be the only source of price and should not be used after removing the config, however, for the full functionality of `UmbrellaStakeToken`, we will leave it
                $.stakesData[removalPairs[i].umbrellaStake].deactivated = true;

                // DEFAULT_ADMIN_ROLE only, and nothing in this setter calls out of the contract; the event reports the
                // flag just written.
                // forge-lint: disable-start(reentrancy-events)
                emit SlashingConfigurationRemoved(
                    removalPairs[i].hub, removalPairs[i].assetId, removalPairs[i].umbrellaStake
                );
                // forge-lint: disable-end(reentrancy-events)
            }
        }
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function addCoveredSpokes(
        SpokeCoverage[] calldata spokes
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        for (uint256 i; i < spokes.length; ++i) {
            _addCoveredSpoke(spokes[i]);
        }
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function removeCoveredSpokes(
        SpokeCoverage[] calldata spokes
    ) external onlyRole(DEFAULT_ADMIN_ROLE) {
        UmbrellaConfigurationV4Storage storage $ = _getUmbrellaConfigurationV4Storage();

        for (uint256 i; i < spokes.length; ++i) {
            AssetData storage assetData = $.assetsData[spokes[i].hub][spokes[i].assetId];
            SpokeData storage spokeData = assetData.spokesData[spokes[i].spoke];

            // `deficitOffset` and `pendingDeficit` of the `spoke` are kept, so that a re-addition of the same
            // `spoke` takes the funds already slashed for it into account
            if (assetData.listedSpokes.contains(spokes[i].spoke) && !spokeData.deactivated) {
                spokeData.deactivated = true;

                // DEFAULT_ADMIN_ROLE only, and nothing in this setter calls out of the contract; the event reports the
                // flag just written.
                // forge-lint: disable-next-line(reentrancy-events)
                emit SpokeCoverageRemoved(spokes[i].hub, spokes[i].assetId, spokes[i].spoke);
            }
        }
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getAssetSlashingConfig(
        address hub,
        uint256 assetId,
        address umbrellaStake
    ) external view returns (SlashingConfig memory) {
        UmbrellaConfigurationV4Storage storage $ = _getUmbrellaConfigurationV4Storage();
        (bool exist, uint256 value) = $.assetsData[hub][assetId].configurationMap.tryGet(umbrellaStake);
        require(exist, ConfigurationNotExist());

        return SlashingConfig({
            umbrellaStake: umbrellaStake,
            umbrellaStakeUnderlyingOracle: $.stakesData[umbrellaStake].underlyingOracle,
            liquidationFee: value
        });
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getCoveredSpokes(
        address hub,
        uint256 assetId
    ) external view returns (address[] memory) {
        return _coveredSpokes(hub, assetId);
    }

    function _coveredSpokes(
        address hub,
        uint256 assetId
    ) internal view returns (address[] memory) {
        return _getCoveredSpokes(_getUmbrellaConfigurationV4Storage().assetsData[hub][assetId]);
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getTotalDeficitOffset(
        address hub,
        uint256 assetId
    ) external view returns (uint256) {
        return _getTotalDeficitOffset(hub, assetId);
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getTotalPendingDeficit(
        address hub,
        uint256 assetId
    ) external view returns (uint256) {
        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId];
        address[] memory coveredSpokes = _getCoveredSpokes(assetData);
        uint256 totalPendingDeficit;

        for (uint256 i; i < coveredSpokes.length; ++i) {
            // A sum starting at zero.
            // forge-lint: disable-next-line(uninitialized-local)
            totalPendingDeficit += assetData.spokesData[coveredSpokes[i]].pendingDeficit;
        }

        return totalPendingDeficit;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getTotalSlashableDeficit(
        address hub,
        uint256 assetId
    ) external view returns (uint256) {
        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId];
        if (assetData.configurationMap.length() != 1) {
            return 0;
        }

        address[] memory coveredSpokes = _getCoveredSpokes(assetData);
        uint256 totalSlashableDeficit;

        for (uint256 i; i < coveredSpokes.length; ++i) {
            // A sum starting at zero.
            // forge-lint: disable-next-line(uninitialized-local)
            totalSlashableDeficit += _getSlashableSpokeDeficit(
                assetData.spokesData[coveredSpokes[i]], hub, assetId, coveredSpokes[i]
            );
        }

        return totalSlashableDeficit;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getStakeTokenData(
        address umbrellaStake
    ) external view returns (StakeTokenData memory) {
        return _getUmbrellaConfigurationV4Storage().stakesData[umbrellaStake];
    }

    /// @inheritdoc IUmbrellaConfigurationBase
    function latestUnderlyingAnswer(
        address umbrellaStake
    ) external view returns (int256) {
        StakeTokenData storage data = _getUmbrellaConfigurationV4Storage().stakesData[umbrellaStake];
        address underlyingOracle = data.underlyingOracle;
        require(underlyingOracle != address(0), ConfigurationHasNotBeenSet());

        int256 answer = AggregatorInterface(underlyingOracle).latestAnswer();
        if (data.kind != StakeKind.HubShares || answer <= 0) return answer;
        // The oracle prices the hub asset; one share is worth `convertToAssets(10 ** decimals)` of it
        IERC4626 shares = IERC4626(IERC4626(umbrellaStake).asset());
        uint256 unit = 10 ** IERC20Metadata(address(shares)).decimals();
        // `answer` is positive here.
        // forge-lint: disable-next-line(unsafe-typecast)
        return ((uint256(answer) * shares.convertToAssets(unit)) / unit).toInt256();
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getAssetSlashingConfigs(
        address hub,
        uint256 assetId
    ) public view returns (SlashingConfig[] memory) {
        UmbrellaConfigurationV4Storage storage $ = _getUmbrellaConfigurationV4Storage();
        EnumerableMap.AddressToUintMap storage map = $.assetsData[hub][assetId].configurationMap;
        SlashingConfig[] memory configs = new SlashingConfig[](map.length());

        for (uint256 i; i < configs.length; ++i) {
            (address umbrellaStake, uint256 config) = map.at(i);

            configs[i] = SlashingConfig({
                umbrellaStake: umbrellaStake,
                umbrellaStakeUnderlyingOracle: $.stakesData[umbrellaStake].underlyingOracle,
                liquidationFee: config
            });
        }

        return configs;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function isSpokeCovered(
        address hub,
        uint256 assetId,
        address spoke
    ) public view returns (bool) {
        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId];

        return assetData.listedSpokes.contains(spoke) && !assetData.spokesData[spoke].deactivated;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function isSpokeSlashable(
        address hub,
        uint256 assetId,
        address spoke
    ) public view returns (bool, uint256) {
        if (!isSpokeCovered(hub, assetId, spoke)) {
            return (false, 0);
        }

        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId];
        uint256 newDeficit = _getSlashableSpokeDeficit(assetData.spokesData[spoke], hub, assetId, spoke);

        if (assetData.configurationMap.length() == 1 && newDeficit > 0) {
            return (true, newDeficit);
        }

        return (false, newDeficit);
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke
    ) public view returns (uint256) {
        return _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId].spokesData[spoke].deficitOffset;
    }

    /// @inheritdoc IUmbrellaConfigurationV4
    function getPendingDeficit(
        address hub,
        uint256 assetId,
        address spoke
    ) public view returns (uint256) {
        return _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId].spokesData[spoke].pendingDeficit;
    }

    /// @inheritdoc IUmbrellaConfigurationBase
    function SLASHED_FUNDS_RECIPIENT() public view returns (address) {
        return _getUmbrellaConfigurationV4Storage().slashedFundsRecipient;
    }

    function _getStakeKind(
        address umbrellaStake
    ) internal view returns (StakeKind) {
        return _getUmbrellaConfigurationV4Storage().stakesData[umbrellaStake].kind;
    }

    /// @dev Sum of the offsets of the covered `spoke`s of a hub asset.
    function _getTotalDeficitOffset(
        address hub,
        uint256 assetId
    ) internal view returns (uint256 total) {
        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId];
        address[] memory coveredSpokes = _getCoveredSpokes(assetData);
        for (uint256 i; i < coveredSpokes.length; ++i) {
            total += assetData.spokesData[coveredSpokes[i]].deficitOffset;
        }
    }

    function _getAssetSlashingConfigsCount(
        address hub,
        uint256 assetId
    ) internal view returns (uint256) {
        return _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId].configurationMap.length();
    }

    // Governance's batch setters run these once per entry of the batch it submits, and a failed check reverts the whole
    // batch, as intended. The calls before each event are to the Hub, Spokes, oracles and stake tokens governance names,
    // inside a DEFAULT_ADMIN_ROLE call; the events report the state written after them.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop, reentrancy-events)
    function _updateSlashingConfig(
        SlashingConfigUpdate calldata slashConfig
    ) internal {
        require(
            slashConfig.hub != address(0) && slashConfig.umbrellaStake != address(0)
                && slashConfig.umbrellaStakeUnderlyingOracle != address(0),
            ZeroAddress()
        );

        require(slashConfig.liquidationFee <= UmbrellaMath.PERCENTAGE_FACTOR, InvalidLiquidationFee());
        require(_isUmbrellaStkToken(slashConfig.umbrellaStake), InvalidStakeToken());

        // one-time safety checks
        (address underlying, uint8 decimals) =
            IAaveV4Hub(slashConfig.hub).getAssetUnderlyingAndDecimals(slashConfig.assetId);
        require(underlying != address(0), InvalidAsset());
        require(IERC20Metadata(slashConfig.umbrellaStake).decimals() == decimals, InvalidNumberOfDecimals());

        require(AggregatorInterface(slashConfig.umbrellaStakeUnderlyingOracle).latestAnswer() > 0, InvalidOraclePrice());
        require(
            AggregatorInterface(slashConfig.umbrellaStakeUnderlyingOracle).decimals() == UmbrellaMath.ORACLE_DECIMALS,
            OracleDecimalsMismatch()
        );

        UmbrellaConfigurationV4Storage storage $ = _getUmbrellaConfigurationV4Storage();

        // Using the same `UmbrellaStakeToken` for several different hub assets is prohibited
        // Cause of this we check the `hub` address of the current hub asset:
        // If it's empty, then this stake has never been configured
        // If `slashConfig.hub` and `slashConfig.assetId` match the current hub asset, then we are trying to update `slashingConfig`
        // `revert` otherwise
        StakeTokenData storage stakeData = $.stakesData[slashConfig.umbrellaStake];
        require(
            stakeData.hub == address(0)
                || (stakeData.hub == slashConfig.hub && stakeData.assetId == slashConfig.assetId),
            UmbrellaStakeAlreadySetForAnotherAsset()
        );

        AssetData storage assetData = $.assetsData[slashConfig.hub][slashConfig.assetId];

        // When a hub asset is initialized the deficit of each covered `spoke` is set to its `deficitOffset`, as otherwise an immediate slashing could be triggered.
        // Initialization should happen whenever a first stk is added to the coverage map.
        // If for some reason, all stake tokens are removed after initialization, then it is fine and correct to re-initialize `deficitOffset` for the same reason during this setup.
        if (assetData.configurationMap.length() == 0) {
            address[] memory coveredSpokes = _getCoveredSpokes(assetData);

            for (uint256 i; i < coveredSpokes.length; ++i) {
                _initDeficitOffset(assetData, slashConfig.hub, slashConfig.assetId, coveredSpokes[i]);
            }
        }

        assetData.configurationMap.set(slashConfig.umbrellaStake, slashConfig.liquidationFee);
        $.stakesData[slashConfig.umbrellaStake] = StakeTokenData({
            underlyingOracle: slashConfig.umbrellaStakeUnderlyingOracle,
            deactivated: false,
            kind: _stakeKind(slashConfig.umbrellaStake, slashConfig.hub, slashConfig.assetId, underlying),
            hub: slashConfig.hub,
            assetId: slashConfig.assetId.toUint96()
        });

        emit SlashingConfigurationChanged(
            slashConfig.hub,
            slashConfig.assetId,
            slashConfig.umbrellaStake,
            slashConfig.liquidationFee,
            slashConfig.umbrellaStakeUnderlyingOracle
        );
    }

    function _addCoveredSpoke(
        SpokeCoverage calldata coverage
    ) internal {
        require(IAaveV4Hub(coverage.hub).isSpokeListed(coverage.assetId, coverage.spoke), InvalidSpoke());
        // A deficit is eliminated through `Hub.add()` and `Hub.eliminateDeficit()`, so this contract must be
        // a `spoke` of the hub asset itself, otherwise a slashed deficit could never be eliminated
        require(IAaveV4Hub(coverage.hub).isSpokeListed(coverage.assetId, address(this)), UmbrellaNotListedOnHub());
        // The asset is priced by the oracle of the `spoke` when slashing, so it must have a reserve for it: the call is
        // made for its revert only.
        // forge-lint: disable-next-line(unused-return)
        IAaveV4Spoke(coverage.spoke).getReserveId(coverage.hub, coverage.assetId);
        require(
            IAaveV4Oracle(IAaveV4Spoke(coverage.spoke).ORACLE()).decimals() == UmbrellaMath.ORACLE_DECIMALS,
            OracleDecimalsMismatch()
        );

        AssetData storage assetData = _getUmbrellaConfigurationV4Storage().assetsData[coverage.hub][coverage.assetId];
        SpokeData storage spokeData = assetData.spokesData[coverage.spoke];

        if (assetData.listedSpokes.add(coverage.spoke) || spokeData.deactivated) {
            delete spokeData.deactivated;
            // Stakers who are already in get `COVERAGE_NOTICE` to leave before a new `spoke` can be slashed
            // A timestamp a notice period ahead stays below 2^40 (the year 36812).
            // forge-lint: disable-next-line(unsafe-typecast)
            spokeData.slashableFrom = _hasStakers(assetData) ? uint40(block.timestamp + COVERAGE_NOTICE) : 0;

            // The deficit already reported by the `spoke` becomes its `deficitOffset`, as otherwise an immediate slashing could be triggered.
            // If the hub asset has no `SlashingConfig` yet, the `deficitOffset` is initialized again when the first one is installed.
            _initDeficitOffset(assetData, coverage.hub, coverage.assetId, coverage.spoke);

            emit SpokeCoverageAdded(coverage.hub, coverage.assetId, coverage.spoke);
        }
    }

    /// @dev Raises the `deficitOffset` of the `spoke` to its current deficit not yet pending, so a deficit accrued before
    /// cannot be slashed. Unlike Aave's `UmbrellaSpoke`, a funded offset above that deficit is kept: replacing the
    /// stake token or covering the `spoke` again does not hand Avana's first loss to stakers.
    function _initDeficitOffset(
        AssetData storage assetData,
        address hub,
        uint256 assetId,
        address spoke
    ) private {
        SpokeData storage spokeData = assetData.spokesData[spoke];
        uint256 unslashable = _getSpokeDeficit(hub, assetId, spoke).zeroFloorSub(spokeData.pendingDeficit);
        if (unslashable > spokeData.deficitOffset) _setDeficitOffset(hub, assetId, spoke, unslashable);
    }

    /// @dev Whether any `UmbrellaStakeToken` configured for the hub asset has stake.
    function _hasStakers(
        AssetData storage assetData
    ) private view returns (bool) {
        uint256 n = assetData.configurationMap.length();
        for (uint256 i; i < n; ++i) {
            (address stake,) = assetData.configurationMap.at(i);
            if (IERC20(stake).totalSupply() != 0) return true;
        }
        return false;
    }

    /// @dev `Underlying` for a stake of the hub asset, `HubShares` for shares of a `TokenizationSpoke` of the same hub
    /// asset, else `Priced`.
    function _stakeKind(
        address umbrellaStake,
        address hub,
        uint256 assetId,
        address underlying
    ) private view returns (StakeKind) {
        address held = IERC4626(umbrellaStake).asset();
        if (held == underlying) return StakeKind.Underlying;
        try IAaveV4TokenizationSpoke(held).hub() returns (address shareHub) {
            if (
                shareHub == hub && IAaveV4TokenizationSpoke(held).assetId() == assetId
                    && IERC4626(held).asset() == underlying
            ) return StakeKind.HubShares;
        } catch {}
        return StakeKind.Priced;
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop, reentrancy-events)

    function _setDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 newSpokeDeficit
    ) internal {
        _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId].spokesData[spoke].deficitOffset = newSpokeDeficit;

        // Reached from nonReentrant or role-gated paths after Hub reads; the event reports the value just written.
        // forge-lint: disable-next-line(reentrancy-events)
        emit DeficitOffsetChanged(hub, assetId, spoke, newSpokeDeficit);
    }

    function _setPendingDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 newSpokeDeficit
    ) internal {
        _getUmbrellaConfigurationV4Storage().assetsData[hub][assetId].spokesData[spoke].pendingDeficit = newSpokeDeficit;

        // Reached from nonReentrant or role-gated paths after Hub calls; the event reports the value just written.
        // forge-lint: disable-next-line(reentrancy-events)
        emit PendingDeficitChanged(hub, assetId, spoke, newSpokeDeficit);
    }

    /// @dev Returns the deficit reported by the `spoke` to the `hub`, expressed in asset units and rounded up,
    /// i.e. the same way the `Hub` itself converts it whenever the deficit is eliminated
    function _getSpokeDeficit(
        address hub,
        uint256 assetId,
        address spoke
    ) internal view returns (uint256) {
        // A view of the Hub, read once per covered Spoke of one hub asset, a set governance bounds.
        // forge-lint: disable-next-line(calls-loop)
        return IAaveV4Hub(hub).getSpokeDeficitRay(assetId, spoke).fromRayUp();
    }

    /// @dev Returns the part of the `spoke` deficit that is neither excluded from coverage by its `deficitOffset`
    /// nor already slashed for through its `pendingDeficit`
    function _getSlashableSpokeDeficit(
        SpokeData storage spokeData,
        address hub,
        uint256 assetId,
        address spoke
    ) private view returns (uint256) {
        if (block.timestamp < spokeData.slashableFrom) return 0;
        return _getSpokeDeficit(hub, assetId, spoke).zeroFloorSub(spokeData.deficitOffset + spokeData.pendingDeficit);
    }

    function _getCoveredSpokes(
        AssetData storage assetData
    ) private view returns (address[] memory) {
        address[] memory spokes = assetData.listedSpokes.values();
        uint256 coveredNumber;

        for (uint256 i; i < spokes.length; ++i) {
            if (!assetData.spokesData[spokes[i]].deactivated) {
                // A count starting at zero.
                // forge-lint: disable-next-line(uninitialized-local)
                spokes[coveredNumber++] = spokes[i];
            }
        }

        // shrink the array to the `spoke`s that are still covered, the deactivated ones are moved past its end
        // solhint-disable-next-line no-inline-assembly
        assembly ("memory-safe") {
            mstore(spokes, coveredNumber)
        }

        return spokes;
    }
}
