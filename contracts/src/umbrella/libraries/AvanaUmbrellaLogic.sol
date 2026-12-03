// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaStakeTokenCalls} from "../../dependencies/aave-umbrella/IUmbrellaStakeTokenCalls.sol";
import {IAaveV4Hub} from "../../dependencies/aave/IAaveV4Hub.sol";
import {IAaveV4Oracle} from "../../dependencies/aave/IAaveV4Oracle.sol";
import {IAaveV4PriceFeed} from "../../dependencies/aave/IAaveV4PriceFeed.sol";
import {IAaveV4Spoke} from "../../dependencies/aave/IAaveV4Spoke.sol";
import {IAvanaUmbrella} from "../interfaces/IAvanaUmbrella.sol";
import {IUmbrellaConfigurationBase} from "../interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaConfigurationV4} from "../interfaces/IUmbrellaConfigurationV4.sol";
import {UmbrellaMath} from "./UmbrellaMath.sol";
import {IERC4626} from "@openzeppelin/contracts/interfaces/IERC4626.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/// @title AvanaUmbrellaLogic
/// @notice AvanaUmbrella's slashing amounts and the movement of funds into the `Hub`, run by delegatecall so the
/// Umbrella stays within EIP-170. It writes no storage: the Umbrella keeps all deficit accounting.
library AvanaUmbrellaLogic {
    using SafeERC20 for IERC20;
    using UmbrellaMath for uint256;

    /// @notice The stake to slash for `newDeficit` and the slashing fee on top. A stake of the hub asset or of its
    /// `TokenizationSpoke` shares is settled in the slashing call, so it also pays the few wei of `Hub` share rounding
    /// and is valued without an oracle (shares rounded up); any other asset is priced by its oracle as Aave's
    /// `UmbrellaSpoke` does.
    function amountToSlash(
        address hub,
        uint256 assetId,
        address spoke,
        IUmbrellaConfigurationBase.SlashingConfig memory config,
        IUmbrellaConfigurationV4.StakeKind kind,
        uint256 newDeficit
    ) public view returns (uint256 amount, uint256 fee) {
        if (config.liquidationFee != 0) {
            fee = newDeficit.percentMulDown(config.liquidationFee + UmbrellaMath.PERCENTAGE_FACTOR) - newDeficit;
        }
        if (kind == IUmbrellaConfigurationV4.StakeKind.Underlying) {
            return (paymentFor(hub, assetId, newDeficit) + fee, fee);
        }
        if (kind == IUmbrellaConfigurationV4.StakeKind.HubShares) {
            uint256 assets = paymentFor(hub, assetId, newDeficit) + fee;
            return (IERC4626(IERC4626(config.umbrellaStake).asset()).previewWithdraw(assets), fee);
        }
        int256 answer = IAaveV4PriceFeed(config.umbrellaStakeUnderlyingOracle).latestAnswer();
        require(answer > 0, IUmbrellaConfigurationBase.InvalidOraclePrice());
        uint256 reserveId = IAaveV4Spoke(spoke).getReserveId(hub, assetId);
        // `answer` is positive (checked above).
        // forge-lint: disable-start(unsafe-typecast)
        amount = (IAaveV4Oracle(IAaveV4Spoke(spoke).ORACLE()).getReservePrice(reserveId) * (newDeficit + fee))
            / uint256(answer);
        // forge-lint: disable-end(unsafe-typecast)
    }

    /// @notice Slashes the stake of `config` for `newDeficit` into `destination`: `amountToSlash`, then the stake token's
    /// `slash`. A stake that pays less than asked covers the deficit and the fee in proportion. Nothing to slash, or with
    /// `quiet` a slash that reverts, returns `slashed` false and changes nothing.
    /// @return slashed Whether the stake was slashed.
    /// @return received The amount the stake token sent to `destination`, at most the amount asked.
    /// @return covered The part of `newDeficit` the slash covers.
    /// @return fee The slashing fee included in `received`.
    function slash(
        address hub,
        uint256 assetId,
        address spoke,
        IUmbrellaConfigurationBase.SlashingConfig memory config,
        IUmbrellaConfigurationV4.StakeKind kind,
        uint256 newDeficit,
        address destination,
        bool quiet
    ) external returns (bool slashed, uint256 received, uint256 covered, uint256 fee) {
        uint256 amount;
        (amount, fee) = amountToSlash(hub, assetId, spoke, config, kind, newDeficit);
        if (amount == 0) return (false, 0, 0, 0);
        if (quiet) {
            try IUmbrellaStakeTokenCalls(config.umbrellaStake).slash(destination, amount) returns (uint256 r) {
                received = r;
            } catch {
                return (false, 0, 0, 0);
            }
        } else {
            received = IUmbrellaStakeTokenCalls(config.umbrellaStake).slash(destination, amount);
        }
        // `received` is at most `amount`.
        if (received == amount) {
            covered = newDeficit;
        } else {
            covered = (newDeficit * received) / amount;
            fee = (fee * received) / amount;
        }
        slashed = true;
    }

    /// @notice Removes `amount` of the Umbrella's `Hub` supply that is not escrow (`escrowShares`) to `recipient`.
    /// Reverts `InsufficientFunds` above what those shares are worth, priced down.
    /// @return shares The `Hub` shares removed.
    function withdrawStranded(
        address hub,
        uint256 assetId,
        uint256 escrowShares,
        uint256 amount,
        address recipient
    ) external returns (uint256 shares) {
        uint256 stranded = IAaveV4Hub(hub).getSpokeAddedShares(assetId, address(this)).zeroFloorSub(escrowShares);
        uint256 available = stranded == 0 ? 0 : IAaveV4Hub(hub).previewRemoveByShares(assetId, stranded);
        require(amount <= available, IAvanaUmbrella.InsufficientFunds(amount, available));
        shares = IAaveV4Hub(hub).remove(assetId, amount, recipient);
    }

    /// @notice Eliminates up to `pending` of the Spoke's deficit with the Hub shares just minted: the amount is priced
    /// down, so the shares the `Hub` burns (rounded up) are at most `minted`. Nothing to eliminate returns `eliminated`
    /// false.
    /// @return eliminated Whether `eliminateDeficit` ran.
    /// @return covered The deficit it covered.
    function eliminateMinted(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 minted,
        uint256 pending
    ) external returns (bool eliminated, uint256 covered) {
        uint256 amount = IAaveV4Hub(hub).previewRemoveByShares(assetId, minted);
        if (pending < amount) amount = pending;
        if (amount == 0) return (false, 0);
        // The shares burned come out of the ones just minted; only the deficit covered is returned.
        // forge-lint: disable-next-line(unused-return)
        (, covered) = IAaveV4Hub(hub).eliminateDeficit(assetId, amount, spoke);
        eliminated = true;
    }

    /// @notice Checks a scheduled escrow withdrawal of `amount` against the Umbrella's state, read through its own views:
    /// no covered Spoke still owed part of its offset (`OffsetDeficitOutstanding`), the escrow holds `amount`
    /// (`InsufficientFunds`), and the offsets left stay within the escrow left (`OffsetExceedsEscrow`).
    function checkOffsetWithdrawal(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external view {
        IAvanaUmbrella umbrella = IAvanaUmbrella(address(this));
        address[] memory spokes = umbrella.getCoveredSpokes(hub, assetId);
        // One covered Spoke still owed its offset blocks the whole withdrawal, as intended; the Spokes of one hub
        // asset are a set governance bounds.
        // forge-lint: disable-start(calls-loop, require-revert-in-loop)
        for (uint256 i; i < spokes.length; ++i) {
            uint256 open = _spokeDeficit(hub, assetId, spokes[i])
                .zeroFloorSub(umbrella.getPendingDeficit(hub, assetId, spokes[i]));
            uint256 offset = umbrella.getDeficitOffset(hub, assetId, spokes[i]);
            uint256 owed = offset < open ? offset : open;
            require(owed == 0, IAvanaUmbrella.OffsetDeficitOutstanding(spokes[i], owed));
        }
        // forge-lint: disable-end(calls-loop, require-revert-in-loop)
        uint256 escrow = umbrella.getEscrowAssets(hub, assetId);
        require(amount <= escrow, IAvanaUmbrella.InsufficientFunds(amount, escrow));
        uint256 total = umbrella.getTotalDeficitOffset(hub, assetId);
        require(total <= escrow - amount, IAvanaUmbrella.OffsetExceedsEscrow(total, escrow - amount));
    }

    /// @notice The part of a Spoke's deficit stakers could be slashed for: neither offset nor pending.
    function openDeficit(
        address hub,
        uint256 assetId,
        address spoke
    ) external view returns (uint256) {
        IAvanaUmbrella umbrella = IAvanaUmbrella(address(this));
        return _spokeDeficit(hub, assetId, spoke)
            .zeroFloorSub(
                umbrella.getDeficitOffset(hub, assetId, spoke) + umbrella.getPendingDeficit(hub, assetId, spoke)
            );
    }

    /// @dev The Spoke's deficit at the `Hub`, in asset units rounded up (UmbrellaConfigurationV4._getSpokeDeficit).
    function _spokeDeficit(
        address hub,
        uint256 assetId,
        address spoke
    ) private view returns (uint256) {
        // Read once per covered Spoke of one hub asset in checkOffsetWithdrawal, a set governance bounds.
        // forge-lint: disable-next-line(calls-loop)
        return IAaveV4Hub(hub).getSpokeDeficitRay(assetId, spoke).fromRayUp();
    }

    /// @notice The underlying the `Hub` must receive so `add()` mints at least the shares eliminating `amount` burns:
    /// `eliminateDeficit` rounds the shares it burns up, `add` rounds the shares it mints down.
    function paymentFor(
        address hub,
        uint256 assetId,
        uint256 amount
    ) public view returns (uint256) {
        return IAaveV4Hub(hub).previewAddByShares(assetId, IAaveV4Hub(hub).previewRemoveByAssets(assetId, amount));
    }

    /// @notice Adds slashed funds held by the Umbrella to the `Hub` as its own supply: what eliminating `covered` needs,
    /// or all of it if less. `TokenizationSpoke` shares are redeemed first; if the `Hub` cannot pay them out now they go
    /// to `recipient` and nothing is added. Anything above (the slashing fee and rounding) goes to `recipient`.
    /// @return minted Hub shares added for the Umbrella, which it may burn to eliminate deficit.
    /// @return forwarded Whether the shares were forwarded unredeemed.
    function addSlashedFunds(
        address hub,
        uint256 assetId,
        IUmbrellaConfigurationV4.StakeKind kind,
        address umbrellaStake,
        uint256 received,
        uint256 covered,
        address recipient
    ) external returns (uint256 minted, bool forwarded) {
        // Only the underlying is asked for; the decimals are not.
        // forge-lint: disable-next-line(unused-return)
        (address underlying,) = IAaveV4Hub(hub).getAssetUnderlyingAndDecimals(assetId);
        uint256 assets = received;
        if (kind == IUmbrellaConfigurationV4.StakeKind.HubShares) {
            address shares = IERC4626(umbrellaStake).asset();
            try IERC4626(shares).redeem(received, address(this), address(this)) returns (uint256 redeemed) {
                assets = redeemed;
            } catch {
                IERC20(shares).safeTransfer(recipient, received);
                return (0, true);
            }
        }
        uint256 needed = covered == 0 ? 0 : paymentFor(hub, assetId, covered);
        uint256 toAdd = assets < needed ? assets : needed;
        if (assets > toAdd) IERC20(underlying).safeTransfer(recipient, assets - toAdd);
        if (toAdd == 0) return (0, false);
        // `Hub` expects the underlying to be transferred before the `add()` call
        IERC20(underlying).safeTransfer(hub, toAdd);
        minted = IAaveV4Hub(hub).add(assetId, toAdd);
    }

    /// @notice Pulls `amount` of underlying from the Umbrella's caller (`msg.sender`, kept by the delegatecall) into the
    /// `Hub` as the Umbrella's supply.
    function addFunding(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external returns (uint256 shares) {
        // Only the underlying is asked for; the decimals are not.
        // forge-lint: disable-next-line(unused-return)
        (address underlying,) = IAaveV4Hub(hub).getAssetUnderlyingAndDecimals(assetId);
        // `Hub` expects the underlying to be transferred before the `add()` call
        IERC20(underlying).safeTransferFrom(msg.sender, hub, amount);
        shares = IAaveV4Hub(hub).add(assetId, amount);
    }

    /// @notice Pulls from the Umbrella's caller (`msg.sender`, kept by the delegatecall) the underlying worth the shares
    /// eliminating `amount` burns (rounded up), adds it to the `Hub`, so `add()` mints at least the shares the
    /// elimination burns, and eliminates `amount` of the Spoke's deficit. The caller can pay a few wei above `amount`.
    /// @return eliminated The deficit eliminated.
    function coverFromCaller(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256 eliminated) {
        // Only the underlying is asked for; the decimals are not.
        // forge-lint: disable-next-line(unused-return)
        (address underlying,) = IAaveV4Hub(hub).getAssetUnderlyingAndDecimals(assetId);
        uint256 assetsToAdd = paymentFor(hub, assetId, amount);
        IERC20(underlying).safeTransferFrom(msg.sender, hub, assetsToAdd);
        // The shares minted are the Umbrella's; the elimination that follows burns them.
        // forge-lint: disable-next-line(unused-return)
        IAaveV4Hub(hub).add(assetId, assetsToAdd);
        // The shares burned come out of the ones the payment just minted; only the deficit eliminated is returned.
        // forge-lint: disable-next-line(unused-return)
        (, eliminated) = IAaveV4Hub(hub).eliminateDeficit(assetId, amount, spoke);
    }
}
