// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaBase} from "./IUmbrellaBase.sol";
import {IUmbrellaConfigurationV4} from "./IUmbrellaConfigurationV4.sol";

/// @title IAvanaUmbrella
/// @notice Avana's Umbrella for Aave V4: deficit coverage of `(hub, assetId, spoke)` by a funded Avana Deficits Offset
/// held in escrow, then by slashing an `UmbrellaStakeToken`. Forked from Aave's V4 `UmbrellaSpoke` (BGD Labs,
/// aave-dao/aave-umbrella#4 at b973d4f) and changed in five ways:
/// - the offset is backed by Hub shares this contract holds in escrow, and anyone can apply them to a deficit;
/// - a funded offset survives a stake token replacement or a Spoke being covered again;
/// - offset reductions, escrow withdrawals and newly covered Spokes wait `COVERAGE_NOTICE`, longer than a cooldown
///   plus unstake window, so stakers can leave before their exposure grows;
/// - a stake of the Hub asset itself, or of its `TokenizationSpoke` shares, is slashed without an oracle and settled
///   into the Hub in the same call, so no staker can leave between a slash and its settlement;
/// - `settle` runs offset coverage and slashing in one permissionless call, which the LiquidationModule makes right
///   after a liquidation that records a deficit.
interface IAvanaUmbrella is IUmbrellaConfigurationV4, IUmbrellaBase {
    /// @notice A pending withdrawal from the offset escrow of a hub asset.
    /// @param amount Underlying to withdraw.
    /// @param to Receiver.
    /// @param readyAt Earliest execution time.
    struct OffsetWithdrawal {
        uint256 amount;
        address to;
        uint40 readyAt;
    }

    /// @notice A pending reduction of one Spoke's offset.
    /// @param newDeficitOffset The offset once applied.
    /// @param readyAt Earliest execution time.
    struct OffsetReduction {
        uint256 newDeficitOffset;
        uint40 readyAt;
    }

    /// @notice Deficit a liquidation's cover reserved: booked as pending, so it is not slashed, while the fee
    /// recipient that received the borrower's leftover liquidity eliminates it (`coverPendingDeficit`).
    /// @param amount Deficit still reserved.
    /// @param expiresAt When an unused reservation lapses and the deficit can be slashed again.
    struct DeficitReservation {
        uint256 amount;
        uint40 expiresAt;
    }

    /// @notice What one `settle` call did.
    /// @param offsetCovered Deficit eliminated from the offset escrow.
    /// @param slashed Deficit newly attributed to stakers by slashing.
    /// @param pendingCovered Pending deficit eliminated in the same call from the slashed funds.
    struct Settlement {
        uint256 offsetCovered;
        uint256 slashed;
        uint256 pendingCovered;
    }

    event DeficitOffsetCovered(address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount);
    event PendingDeficitCovered(address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount);
    event SpokeDeficitCovered(address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount);
    /// @dev `umbrellaStake` is not indexed: the covered position takes the three indexed topics.
    event StakeTokenSlashed(
        address indexed hub,
        uint256 indexed assetId,
        address indexed spoke,
        address umbrellaStake,
        uint256 amount,
        uint256 fee
    );
    event StrandedFundsWithdrawn(address indexed hub, uint256 indexed assetId, uint256 amount, uint256 shares);
    /// @notice Underlying was added to the offset escrow of a hub asset.
    event DeficitOffsetFunded(
        address indexed hub, uint256 indexed assetId, address indexed from, uint256 amount, uint256 shares
    );
    event OffsetWithdrawalRequested(
        address indexed hub, uint256 indexed assetId, uint256 amount, address to, uint256 readyAt
    );
    event OffsetWithdrawalCancelled(address indexed hub, uint256 indexed assetId);
    event OffsetWithdrawn(address indexed hub, uint256 indexed assetId, uint256 amount, uint256 shares, address to);
    event DeficitOffsetReductionScheduled(
        address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 newDeficitOffset, uint256 readyAt
    );
    event DeficitOffsetReductionCancelled(address indexed hub, uint256 indexed assetId, address indexed spoke);
    /// @notice Slashed shares of a `TokenizationSpoke` could not be redeemed and went to the slashed funds recipient.
    event SlashedSharesForwarded(address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 shares);
    /// @notice A liquidation's cover reserved `amount` of the Spoke's deficit until `expiresAt`.
    event DeficitReserved(
        address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount, uint40 expiresAt
    );
    /// @notice `amount` of a reservation was eliminated by the coverage manager.
    event ReservedDeficitCovered(address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount);
    /// @notice A reservation lapsed with `amount` not eliminated: that deficit is slashable again.
    event DeficitReservationExpired(
        address indexed hub, uint256 indexed assetId, address indexed spoke, uint256 amount
    );
    /// @notice The time a reservation lasts.
    event ReservationWindowSet(uint256 window);
    event Settled(
        address indexed hub,
        uint256 indexed assetId,
        address indexed spoke,
        uint256 offsetCovered,
        uint256 slashed,
        uint256 pendingCovered
    );

    /// @dev `coverSpokeDeficit` of a Spoke that is covered or still has a pending deficit or offset.
    error SpokeIsConfigured();
    /// @dev The covered Spokes' offsets would exceed the escrow.
    error OffsetExceedsEscrow(uint256 totalOffset, uint256 escrowAssets);
    /// @dev No withdrawal or reduction is scheduled.
    error NothingScheduled();
    /// @dev The scheduled change is not ready.
    error NoticeNotElapsed(uint256 readyAt);
    /// @dev A covered Spoke has a deficit the offset still owes.
    error OffsetDeficitOutstanding(address spoke, uint256 owed);
    /// @dev The amount is above what the escrow or stranded balance holds.
    error InsufficientFunds(uint256 requested, uint256 available);
    /// @dev A zero amount or receiver.
    error ZeroAmount();
    /// @dev A reservation window outside `[MIN_RESERVATION_WINDOW, MAX_RESERVATION_WINDOW]`.
    error InvalidReservationWindow(uint256 window);

    /// @notice Initializes the proxy: `governance` gets `DEFAULT_ADMIN_ROLE` and is the stake tokens' proxy admin,
    /// slashed funds go to `slashedFundsRecipient`, and stake tokens are created from `umbrellaStakeTokenImpl` through
    /// `transparentProxyFactory`.
    function initialize(
        address governance,
        address slashedFundsRecipient,
        address umbrellaStakeTokenImpl,
        address transparentProxyFactory
    ) external;

    // ─── OFFSET_MANAGER_ROLE ───

    /// @notice Raises a Spoke's offset at once, within the escrow, or schedules a reduction after `COVERAGE_NOTICE`.
    /// @dev An increase reverts `OffsetExceedsEscrow` if the covered Spokes' offsets would exceed the escrow. A
    /// reduction never goes below `spokeDeficit - pendingDeficit` when applied.
    function setDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 newDeficitOffset
    ) external;

    /// @notice Cancels a scheduled offset reduction.
    function cancelDeficitOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external;

    /// @notice Schedules a withdrawal from the escrow, replacing any earlier one; executable after `COVERAGE_NOTICE`.
    function requestOffsetWithdrawal(
        address hub,
        uint256 assetId,
        uint256 amount,
        address to
    ) external;

    /// @notice Cancels the scheduled escrow withdrawal.
    function cancelOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external;

    /// @notice Executes the scheduled withdrawal. Reverts while a covered Spoke has a deficit the offset owes, or if
    /// the remaining escrow would be below the covered Spokes' offsets.
    function executeOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external returns (uint256 shares);

    // ─── DEFAULT_ADMIN_ROLE ───

    /// @notice Withdraws this contract's Hub funds that are not escrow (rounding remainders) to the slashed funds
    /// recipient.
    function withdrawStrandedFunds(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external returns (uint256 shares);

    // ─── COVERAGE_MANAGER_ROLE ───

    /// @notice Pulls the caller's underlying to eliminate up to `amount` of a Spoke's pending deficit.
    function coverPendingDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256);

    /// @notice Pulls the caller's underlying to eliminate up to `amount` of a Spoke's offset deficit, as Aave's
    /// `UmbrellaSpoke` does.
    function coverDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256);

    /// @notice Pulls the caller's underlying to eliminate up to `amount` of an unconfigured Spoke's deficit.
    function coverSpokeDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256);

    // ─── Permissionless ───

    /// @notice Adds the caller's underlying to the offset escrow of a hub asset, as Hub supply.
    function fundDeficitOffset(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external returns (uint256 shares);

    /// @notice Applies a scheduled offset reduction once `COVERAGE_NOTICE` has passed, never below
    /// `spokeDeficit - pendingDeficit`.
    function executeDeficitOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external returns (uint256 newDeficitOffset);

    /// @notice Eliminates up to `amount` of a covered Spoke's offset deficit from the escrow. The escrow backs only
    /// covered Spokes' offsets.
    function coverDeficitOffsetFromEscrow(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256);

    /// @notice Slashes for the Spoke's new deficit, `spokeDeficit - (pendingDeficit + deficitOffset)`, and settles the
    /// slashed funds into the Hub at once when the stake is the Hub asset or its `TokenizationSpoke` shares.
    /// @dev Reverts `CannotSlash` if nothing is slashable.
    function slash(
        address hub,
        uint256 assetId,
        address spoke
    ) external returns (uint256);

    /// @notice Covers the offset deficit from the escrow, then slashes and settles the rest. Never reverts for lack of
    /// work, so it can follow any liquidation.
    function settle(
        address hub,
        uint256 assetId,
        address spoke
    ) external returns (Settlement memory s);

    // ─── Views ───

    /// @notice Hub shares held in the offset escrow of a hub asset.
    function getEscrowShares(
        address hub,
        uint256 assetId
    ) external view returns (uint256);

    /// @notice Underlying value of the offset escrow of a hub asset.
    function getEscrowAssets(
        address hub,
        uint256 assetId
    ) external view returns (uint256);

    function getOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external view returns (OffsetWithdrawal memory);

    function getOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external view returns (OffsetReduction memory);

    // ─── Liquidation cover (DEFICIT_RESERVER_ROLE: the LiquidationModule) ───

    /// @notice Reserves up to `amount` of a covered Spoke's deficit that is neither offset nor pending, after a
    /// liquidation paid the borrower's leftover liquidity worth it to the fee recipient: the reserved part is booked as
    /// pending, so `settle` and `slash` do not slash stakers for it, until `expiresAt`. The coverage manager eliminates
    /// it with `coverPendingDeficit`; a reservation not used by then lapses on the next `slash` or `settle`, and that
    /// deficit can be slashed again. Each reservation sets the Spoke's expiry to now plus the reservation window.
    /// @return reserved The deficit reserved (zero for a Spoke the Umbrella does not cover).
    function reserveDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external returns (uint256 reserved);

    /// @notice Sets how long a reservation lasts, within `[MIN_RESERVATION_WINDOW, MAX_RESERVATION_WINDOW]`.
    /// DEFAULT_ADMIN_ROLE.
    function setReservationWindow(
        uint256 window
    ) external;

    /// @notice The Spoke's open reservation: the deficit still reserved and when it lapses (both zero when none). The
    /// monitor pages on a reservation close to `expiresAt`.
    function getDeficitReservation(
        address hub,
        uint256 assetId,
        address spoke
    ) external view returns (DeficitReservation memory);

    /// @notice How long a reservation lasts: the window governance set, or `DEFAULT_RESERVATION_WINDOW` (72 hours).
    function getReservationWindow() external view returns (uint256);

    /// @notice The token deficits of this hub asset are covered in: its underlying.
    function tokenForDeficitCoverage(
        address hub,
        uint256 assetId
    ) external view returns (address);
}
