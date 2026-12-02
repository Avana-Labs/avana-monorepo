// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../../dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4PriceFeed} from "../../dependencies/aave/IAaveV4PriceFeed.sol";
import {IAaveV4Spoke} from "../../dependencies/aave/IAaveV4Spoke.sol";
import {IAaveV4TokenizationSpoke} from "../../dependencies/aave/IAaveV4TokenizationSpoke.sol";
import {IUmbrellaConfigurationBase} from "../interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "../interfaces/IUmbrellaConfigurationV4.sol";
import {UmbrellaMath} from "./UmbrellaMath.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/// @title UmbrellaConfigLogic
/// @notice The Umbrella's configuration checks and stake pricing, run by delegatecall so the Umbrella stays within
/// EIP-170: Aave's one-time safety checks of a slashing configuration and of a covered Spoke, the kind of a stake, and
/// a stake's underlying price. It only reads; the Umbrella writes the configuration. `address(this)` is the Umbrella.
library UmbrellaConfigLogic {
    using SafeCast for uint256;

    // Governance's batch setters (and their views) run these once per entry of the batch it submits; a failed check
    // reverts the whole batch, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)

    /// @notice Aave's checks of a slashing configuration, in Aave's order (`isStakeToken`: the Umbrella created the
    /// stake), and the stake's kind: `Underlying` for a stake of the hub asset, `HubShares` for shares of a
    /// `TokenizationSpoke` of the same hub asset, else `Priced`.
    /// @return kind The stake's kind.
    function checkSlashingConfig(
        IUmbrellaConfigurationV4.SlashingConfigUpdate calldata c,
        bool isStakeToken
    ) external view returns (IUmbrellaConfigurationV4.StakeKind kind) {
        require(
            c.hub != address(0) && c.umbrellaStake != address(0) && c.umbrellaStakeUnderlyingOracle != address(0),
            IUmbrellaConfigurationBase.ZeroAddress()
        );
        require(c.liquidationFee <= UmbrellaMath.PERCENTAGE_FACTOR, IUmbrellaConfigurationBase.InvalidLiquidationFee());
        require(isStakeToken, IUmbrellaConfigurationBase.InvalidStakeToken());

        // one-time safety checks
        (address underlying, uint8 decimals) = IAaveV4Hub(c.hub).getAssetUnderlyingAndDecimals(c.assetId);
        require(underlying != address(0), IUmbrellaConfigurationV4.InvalidAsset());
        require(
            IERC20Metadata(c.umbrellaStake).decimals() == decimals, IUmbrellaConfigurationBase.InvalidNumberOfDecimals()
        );
        require(
            IAaveV4PriceFeed(c.umbrellaStakeUnderlyingOracle).latestAnswer() > 0,
            IUmbrellaConfigurationBase.InvalidOraclePrice()
        );
        require(
            IAaveV4PriceFeed(c.umbrellaStakeUnderlyingOracle).decimals() == UmbrellaMath.ORACLE_DECIMALS,
            IUmbrellaConfigurationV4.OracleDecimalsMismatch()
        );
        kind = _stakeKind(c.umbrellaStake, c.hub, c.assetId, underlying);
    }

    /// @notice Aave's checks of a Spoke to cover: listed on the hub asset, the Umbrella listed too (a deficit is
    /// eliminated through `Hub.add()` and `Hub.eliminateDeficit()`), a reserve for the asset on the Spoke (it prices the
    /// asset when slashing; the call is made for its revert only), and the Spoke oracle's decimals.
    function checkSpokeCoverage(
        IUmbrellaConfigurationV4.SpokeCoverage calldata coverage
    ) external view {
        require(
            IAaveV4Hub(coverage.hub).isSpokeListed(coverage.assetId, coverage.spoke),
            IUmbrellaConfigurationV4.InvalidSpoke()
        );
        require(
            IAaveV4Hub(coverage.hub).isSpokeListed(coverage.assetId, address(this)),
            IUmbrellaConfigurationV4.UmbrellaNotListedOnHub()
        );
        // forge-lint: disable-next-line(unused-return)
        IAaveV4Spoke(coverage.spoke).getReserveId(coverage.hub, coverage.assetId);
        require(
            IAaveV4Oracle(IAaveV4Spoke(coverage.spoke).ORACLE()).decimals() == UmbrellaMath.ORACLE_DECIMALS,
            IUmbrellaConfigurationV4.OracleDecimalsMismatch()
        );
    }

    /// @notice The stake's underlying price from its oracle. For a `HubShares` stake the oracle prices the hub asset,
    /// and one share is worth `convertToAssets(10 ** decimals)` of it.
    function underlyingAnswer(
        address umbrellaStake,
        address oracle,
        IUmbrellaConfigurationV4.StakeKind kind
    ) external view returns (int256 answer) {
        answer = IAaveV4PriceFeed(oracle).latestAnswer();
        if (kind != IUmbrellaConfigurationV4.StakeKind.HubShares || answer <= 0) return answer;
        IERC4626 shares = IERC4626(IERC4626(umbrellaStake).asset());
        uint256 unit = 10 ** IERC20Metadata(address(shares)).decimals();
        // `answer` is positive here.
        // forge-lint: disable-next-line(unsafe-typecast)
        answer = ((uint256(answer) * shares.convertToAssets(unit)) / unit).toInt256();
    }

    function _stakeKind(
        address umbrellaStake,
        address hub,
        uint256 assetId,
        address underlying
    ) private view returns (IUmbrellaConfigurationV4.StakeKind) {
        address held = IERC4626(umbrellaStake).asset();
        if (held == underlying) return IUmbrellaConfigurationV4.StakeKind.Underlying;
        try IAaveV4TokenizationSpoke(held).hub() returns (address shareHub) {
            if (
                shareHub == hub && IAaveV4TokenizationSpoke(held).assetId() == assetId
                    && IERC4626(held).asset() == underlying
            ) return IUmbrellaConfigurationV4.StakeKind.HubShares;
        } catch {}
        return IUmbrellaConfigurationV4.StakeKind.Priced;
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)
}
