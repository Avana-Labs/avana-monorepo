// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Hub} from "../dependencies/aave/IAaveV4Hub.sol";
import {UmbrellaConfigurationV4} from "./UmbrellaConfigurationV4.sol";
import {UmbrellaStkManager} from "./UmbrellaStkManager.sol";
import {IAvanaUmbrella} from "./interfaces/IAvanaUmbrella.sol";
import {AvanaUmbrellaLogic} from "./libraries/AvanaUmbrellaLogic.sol";
import {UmbrellaMath} from "./libraries/UmbrellaMath.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title AvanaUmbrella
/// @notice Avana's deficit coverage for Aave V4 Spokes: an escrowed Avana Deficits Offset takes the first loss, then an
/// `UmbrellaStakeToken` is slashed. See `IAvanaUmbrella` for what changed from Aave's `UmbrellaSpoke`.
/// @dev Covers deficits by adding liquidity to the `Hub` and removing the resulting shares through `eliminateDeficit`, so
/// it must be a listed, active Spoke of every covered hub asset and hold the Hub's deficit eliminator role. Its own Hub
/// position holds the offset escrow (tracked in `escrowShares`) and rounding remainders; every path that burns shares
/// burns at most the shares it is entitled to, so no path spends the escrow except offset coverage. AvanaUmbrellaLogic
/// is a linked library, to fit EIP-170: it has no storage, delegatecall, selfdestruct or assembly, and is deployed and
/// reviewed with each implementation, hence the OpenZeppelin upgrades allowance below.
/// @author BGD labs; forked and extended by Avana Labs
/// @custom:oz-upgrades-unsafe-allow external-library-linking
contract AvanaUmbrella is UmbrellaConfigurationV4, UmbrellaStkManager, ReentrancyGuardTransient, IAvanaUmbrella {
    using Math for uint256;
    using UmbrellaMath for uint256;

    /// @custom:storage-location erc7201:avana.storage.AvanaUmbrella
    struct AvanaUmbrellaStorage {
        mapping(address hub => mapping(uint256 assetId => uint256 shares)) escrowShares;
        mapping(address hub => mapping(uint256 assetId => OffsetWithdrawal)) withdrawals;
        mapping(address hub => mapping(uint256 assetId => mapping(address spoke => OffsetReduction))) reductions;
        mapping(address hub => mapping(uint256 assetId => mapping(address spoke => DeficitReservation))) reservations;
        uint40 reservationWindow;
    }

    /// @notice How long a reservation lasts when governance has set none: the monitor's 72-hour coverage window.
    uint256 private constant DEFAULT_RESERVATION_WINDOW = 72 hours;
    /// @notice The bounds of a reservation window governance sets.
    uint256 private constant MIN_RESERVATION_WINDOW = 1 hours;
    uint256 private constant MAX_RESERVATION_WINDOW = 7 days;

    // keccak256(abi.encode(uint256(keccak256("avana.storage.AvanaUmbrella")) - 1)) & ~bytes32(uint256(0xff))
    bytes32 private constant AVANA_UMBRELLA_STORAGE =
        0xd35d8a0691f819787690d647c0342081efadd9a47b88a799b621eb1b1e1e8b00;

    constructor() {
        _disableInitializers();
    }

    function initialize(
        address governance,
        address slashedFundsRecipient,
        address umbrellaStakeTokenImpl,
        address transparentProxyFactory
    ) external virtual override initializer {
        __UmbrellaStkManager_init(governance, umbrellaStakeTokenImpl, transparentProxyFactory);
        __UmbrellaConfigurationV4_init(slashedFundsRecipient);
    }

    // Every external call before an event below goes to a Hub, a covered Spoke, a configured stake token or
    // AvanaUmbrellaLogic, from an entry point that is nonReentrant or restricted to a governance role; each event reports
    // the state the call produced.
    // forge-lint: disable-start(reentrancy-events)

    // ─── OFFSET_MANAGER_ROLE ───

    /// @inheritdoc IAvanaUmbrella
    function setDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 newDeficitOffset
    ) external override onlyRole(OFFSET_MANAGER_ROLE) {
        require(_getAssetSlashingConfigsCount(hub, assetId) != 0, AssetCoverageNotSetup());
        require(isSpokeCovered(hub, assetId, spoke), SpokeNotCovered());
        uint256 current = getDeficitOffset(hub, assetId, spoke);
        AvanaUmbrellaStorage storage $ = _avana();

        if (newDeficitOffset >= current) {
            uint256 total = _getTotalDeficitOffset(hub, assetId) - current + newDeficitOffset;
            uint256 escrow = _escrowAssets(hub, assetId);
            require(newDeficitOffset == current || total <= escrow, OffsetExceedsEscrow(total, escrow));
            delete $.reductions[hub][assetId][spoke];
            _setDeficitOffset(hub, assetId, spoke, newDeficitOffset);
            return;
        }
        require(
            newDeficitOffset + getPendingDeficit(hub, assetId, spoke) >= _getSpokeDeficit(hub, assetId, spoke),
            TooMuchDeficitOffsetReduction()
        );
        // A timestamp a notice period ahead stays below 2^40 (the year 36812).
        // forge-lint: disable-next-line(unsafe-typecast)
        uint40 readyAt = uint40(block.timestamp + COVERAGE_NOTICE);
        $.reductions[hub][assetId][spoke] = OffsetReduction({newDeficitOffset: newDeficitOffset, readyAt: readyAt});
        emit DeficitOffsetReductionScheduled(hub, assetId, spoke, newDeficitOffset, readyAt);
    }

    /// @inheritdoc IAvanaUmbrella
    function cancelDeficitOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external override onlyRole(OFFSET_MANAGER_ROLE) {
        AvanaUmbrellaStorage storage $ = _avana();
        require($.reductions[hub][assetId][spoke].readyAt != 0, NothingScheduled());
        delete $.reductions[hub][assetId][spoke];
        emit DeficitOffsetReductionCancelled(hub, assetId, spoke);
    }

    /// @inheritdoc IAvanaUmbrella
    function requestOffsetWithdrawal(
        address hub,
        uint256 assetId,
        uint256 amount,
        address to
    ) external override onlyRole(OFFSET_MANAGER_ROLE) {
        require(amount != 0 && to != address(0), ZeroAmount());
        // A timestamp a notice period ahead stays below 2^40 (the year 36812).
        // forge-lint: disable-next-line(unsafe-typecast)
        uint40 readyAt = uint40(block.timestamp + COVERAGE_NOTICE);
        _avana().withdrawals[hub][assetId] = OffsetWithdrawal({amount: amount, to: to, readyAt: readyAt});
        emit OffsetWithdrawalRequested(hub, assetId, amount, to, readyAt);
    }

    /// @inheritdoc IAvanaUmbrella
    function cancelOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external override onlyRole(OFFSET_MANAGER_ROLE) {
        AvanaUmbrellaStorage storage $ = _avana();
        require($.withdrawals[hub][assetId].readyAt != 0, NothingScheduled());
        delete $.withdrawals[hub][assetId];
        emit OffsetWithdrawalCancelled(hub, assetId);
    }

    /// @inheritdoc IAvanaUmbrella
    function executeOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external override nonReentrant onlyRole(OFFSET_MANAGER_ROLE) returns (uint256 shares) {
        AvanaUmbrellaStorage storage $ = _avana();
        OffsetWithdrawal memory w = $.withdrawals[hub][assetId];
        require(w.readyAt != 0, NothingScheduled());
        require(block.timestamp >= w.readyAt, NoticeNotElapsed(w.readyAt));

        AvanaUmbrellaLogic.checkOffsetWithdrawal(hub, assetId, w.amount);

        delete $.withdrawals[hub][assetId];
        // `amount` is at most the escrow's shares priced down, so the shares removed (rounded up) fit in the escrow.
        shares = IAaveV4Hub(hub).remove(assetId, w.amount, w.to);
        $.escrowShares[hub][assetId] -= shares;
        emit OffsetWithdrawn(hub, assetId, w.amount, shares, w.to);
    }

    // ─── DEFAULT_ADMIN_ROLE ───

    /// @inheritdoc IAvanaUmbrella
    function withdrawStrandedFunds(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external override nonReentrant onlyRole(DEFAULT_ADMIN_ROLE) returns (uint256 shares) {
        shares = AvanaUmbrellaLogic.withdrawStranded(
            hub, assetId, _avana().escrowShares[hub][assetId], amount, SLASHED_FUNDS_RECIPIENT()
        );
        emit StrandedFundsWithdrawn(hub, assetId, amount, shares);
    }

    // ─── COVERAGE_MANAGER_ROLE ───

    /// @inheritdoc IAvanaUmbrella
    function coverPendingDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external override nonReentrant onlyRole(COVERAGE_MANAGER_ROLE) returns (uint256) {
        uint256 pendingDeficit = getPendingDeficit(hub, assetId, spoke);
        amount = _coverDeficitFromCaller(hub, assetId, spoke, amount, pendingDeficit);
        _setPendingDeficit(hub, assetId, spoke, pendingDeficit - amount);
        emit PendingDeficitCovered(hub, assetId, spoke, amount);
        // A liquidation's reservation is eliminated first: the coverage manager covers what it was paid for.
        DeficitReservation storage r = _avana().reservations[hub][assetId][spoke];
        uint256 reserved = amount.min(r.amount);
        if (reserved != 0) {
            r.amount -= reserved;
            emit ReservedDeficitCovered(hub, assetId, spoke, reserved);
        }
        return amount;
    }

    /// @inheritdoc IAvanaUmbrella
    function coverDeficitOffset(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external override nonReentrant onlyRole(COVERAGE_MANAGER_ROLE) returns (uint256) {
        uint256 offset = getDeficitOffset(hub, assetId, spoke);
        amount = _coverDeficitFromCaller(hub, assetId, spoke, amount, _coverableOffset(hub, assetId, spoke));
        _setDeficitOffset(hub, assetId, spoke, offset - amount);
        emit DeficitOffsetCovered(hub, assetId, spoke, amount);
        return amount;
    }

    /// @inheritdoc IAvanaUmbrella
    function coverSpokeDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external override nonReentrant onlyRole(COVERAGE_MANAGER_ROLE) returns (uint256) {
        require(
            getPendingDeficit(hub, assetId, spoke) == 0 && getDeficitOffset(hub, assetId, spoke) == 0
                && !isSpokeCovered(hub, assetId, spoke),
            SpokeIsConfigured()
        );
        amount = _coverDeficitFromCaller(hub, assetId, spoke, amount, _getSpokeDeficit(hub, assetId, spoke));
        emit SpokeDeficitCovered(hub, assetId, spoke, amount);
        return amount;
    }

    // ─── Permissionless ───

    /// @inheritdoc IAvanaUmbrella
    function fundDeficitOffset(
        address hub,
        uint256 assetId,
        uint256 amount
    ) external override nonReentrant returns (uint256 shares) {
        require(amount != 0, ZeroAmount());
        shares = AvanaUmbrellaLogic.addFunding(hub, assetId, amount);
        _avana().escrowShares[hub][assetId] += shares;
        emit DeficitOffsetFunded(hub, assetId, msg.sender, amount, shares);
    }

    /// @inheritdoc IAvanaUmbrella
    function executeDeficitOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external override nonReentrant returns (uint256 newDeficitOffset) {
        AvanaUmbrellaStorage storage $ = _avana();
        OffsetReduction memory r = $.reductions[hub][assetId][spoke];
        require(r.readyAt != 0, NothingScheduled());
        require(block.timestamp >= r.readyAt, NoticeNotElapsed(r.readyAt));
        delete $.reductions[hub][assetId][spoke];
        // Never below the deficit not yet pending, which would make it slashable at once.
        uint256 floor = _getSpokeDeficit(hub, assetId, spoke).zeroFloorSub(getPendingDeficit(hub, assetId, spoke));
        newDeficitOffset = r.newDeficitOffset.max(floor);
        if (newDeficitOffset < getDeficitOffset(hub, assetId, spoke)) {
            _setDeficitOffset(hub, assetId, spoke, newDeficitOffset);
        }
    }

    /// @inheritdoc IAvanaUmbrella
    function coverDeficitOffsetFromEscrow(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external override nonReentrant returns (uint256 covered) {
        covered = _coverOffsetFromEscrow(hub, assetId, spoke, amount);
        require(covered != 0, ZeroDeficitToCover());
    }

    /// @inheritdoc IAvanaUmbrella
    function slash(
        address hub,
        uint256 assetId,
        address spoke
    ) external override nonReentrant returns (uint256 newCoveredAmount) {
        (newCoveredAmount,) = _slash(hub, assetId, spoke, false);
        require(newCoveredAmount != 0, CannotSlash());
    }

    /// @inheritdoc IAvanaUmbrella
    function settle(
        address hub,
        uint256 assetId,
        address spoke
    ) external override nonReentrant returns (Settlement memory s) {
        s.offsetCovered = _coverOffsetFromEscrow(hub, assetId, spoke, type(uint256).max);
        (s.slashed, s.pendingCovered) = _slash(hub, assetId, spoke, true);
        emit Settled(hub, assetId, spoke, s.offsetCovered, s.slashed, s.pendingCovered);
    }

    // ─── DEFICIT_RESERVER_ROLE ───

    /// @inheritdoc IAvanaUmbrella
    function reserveDeficit(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) external override nonReentrant onlyRole(DEFICIT_RESERVER_ROLE) returns (uint256 reserved) {
        if (!isSpokeCovered(hub, assetId, spoke)) return 0;
        _expireReservation(hub, assetId, spoke);
        uint256 pending = getPendingDeficit(hub, assetId, spoke);
        // Only the deficit stakers could be slashed for: neither offset (the escrow's) nor already pending.
        reserved = amount.min(AvanaUmbrellaLogic.openDeficit(hub, assetId, spoke));
        if (reserved == 0) return 0;
        // A timestamp a reservation window ahead stays below 2^40 (the year 36812).
        // forge-lint: disable-next-line(unsafe-typecast)
        uint40 expiresAt = uint40(block.timestamp + getReservationWindow());
        DeficitReservation storage r = _avana().reservations[hub][assetId][spoke];
        r.amount += reserved;
        r.expiresAt = expiresAt;
        _setPendingDeficit(hub, assetId, spoke, pending + reserved);
        emit DeficitReserved(hub, assetId, spoke, reserved, expiresAt);
    }

    /// @inheritdoc IAvanaUmbrella
    function setReservationWindow(
        uint256 window
    ) external override onlyRole(DEFAULT_ADMIN_ROLE) {
        require(window >= MIN_RESERVATION_WINDOW && window <= MAX_RESERVATION_WINDOW, InvalidReservationWindow(window));
        // At most MAX_RESERVATION_WINDOW (checked above).
        // forge-lint: disable-next-line(unsafe-typecast)
        _avana().reservationWindow = uint40(window);
        emit ReservationWindowSet(window);
    }

    // ─── Views ───

    /// @inheritdoc IAvanaUmbrella
    function getDeficitReservation(
        address hub,
        uint256 assetId,
        address spoke
    ) external view override returns (DeficitReservation memory) {
        return _avana().reservations[hub][assetId][spoke];
    }

    /// @inheritdoc IAvanaUmbrella
    function getReservationWindow() public view override returns (uint256) {
        uint256 window = _avana().reservationWindow;
        return window == 0 ? DEFAULT_RESERVATION_WINDOW : window;
    }

    /// @inheritdoc IAvanaUmbrella
    function getEscrowShares(
        address hub,
        uint256 assetId
    ) external view override returns (uint256) {
        return _avana().escrowShares[hub][assetId];
    }

    /// @inheritdoc IAvanaUmbrella
    function getEscrowAssets(
        address hub,
        uint256 assetId
    ) external view override returns (uint256) {
        return _escrowAssets(hub, assetId);
    }

    /// @inheritdoc IAvanaUmbrella
    function getOffsetWithdrawal(
        address hub,
        uint256 assetId
    ) external view override returns (OffsetWithdrawal memory) {
        return _avana().withdrawals[hub][assetId];
    }

    /// @inheritdoc IAvanaUmbrella
    function getOffsetReduction(
        address hub,
        uint256 assetId,
        address spoke
    ) external view override returns (OffsetReduction memory) {
        return _avana().reductions[hub][assetId][spoke];
    }

    /// @inheritdoc IAvanaUmbrella
    function tokenForDeficitCoverage(
        address hub,
        uint256 assetId
    ) external view override returns (address underlying) {
        // Only the underlying is asked for; the decimals are not.
        // forge-lint: disable-next-line(unused-return)
        (underlying,) = IAaveV4Hub(hub).getAssetUnderlyingAndDecimals(assetId);
    }

    // ─── Internals ───

    function _avana() private pure returns (AvanaUmbrellaStorage storage $) {
        // solhint-disable-next-line no-inline-assembly
        assembly {
            $.slot := AVANA_UMBRELLA_STORAGE
        }
    }

    /// @dev Releases a reservation past its expiry: the deficit still reserved leaves the pending deficit (at most all of
    /// it), so `slash` can attribute it to stakers again.
    function _expireReservation(
        address hub,
        uint256 assetId,
        address spoke
    ) internal {
        DeficitReservation storage r = _avana().reservations[hub][assetId][spoke];
        uint256 amount = r.amount;
        if (amount == 0 || block.timestamp < r.expiresAt) return;
        delete _avana().reservations[hub][assetId][spoke];
        uint256 pending = getPendingDeficit(hub, assetId, spoke);
        amount = amount.min(pending);
        _setPendingDeficit(hub, assetId, spoke, pending - amount);
        emit DeficitReservationExpired(hub, assetId, spoke, amount);
    }

    /// @dev The escrow's Hub shares priced down: an amount the `Hub` can remove or eliminate with at most those shares.
    function _escrowAssets(
        address hub,
        uint256 assetId
    ) internal view returns (uint256) {
        uint256 shares = _avana().escrowShares[hub][assetId];
        return shares == 0 ? 0 : IAaveV4Hub(hub).previewRemoveByShares(assetId, shares);
    }

    /// @dev The part of a Spoke's deficit its offset still owes: the offset, at most the deficit not yet pending.
    function _coverableOffset(
        address hub,
        uint256 assetId,
        address spoke
    ) internal view returns (uint256) {
        uint256 open = _getSpokeDeficit(hub, assetId, spoke).zeroFloorSub(getPendingDeficit(hub, assetId, spoke));
        return getDeficitOffset(hub, assetId, spoke).min(open);
    }

    /// @dev Eliminates up to `amount` of the offset deficit with escrow shares only. Returns zero when the Spoke is not
    /// covered (the escrow backs only covered Spokes' offsets), there is nothing to cover or no escrow.
    function _coverOffsetFromEscrow(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount
    ) internal returns (uint256 covered) {
        if (!isSpokeCovered(hub, assetId, spoke)) return 0;
        amount = amount.min(_coverableOffset(hub, assetId, spoke)).min(_escrowAssets(hub, assetId));
        if (amount == 0) return 0;
        uint256 burned;
        (burned, covered) = IAaveV4Hub(hub).eliminateDeficit(assetId, amount, spoke);
        _avana().escrowShares[hub][assetId] -= burned;
        _setDeficitOffset(hub, assetId, spoke, getDeficitOffset(hub, assetId, spoke) - covered);
        emit DeficitOffsetCovered(hub, assetId, spoke, covered);
    }

    /// @dev Slashes for the Spoke's new deficit and, for a stake of the hub asset or its `TokenizationSpoke` shares,
    /// settles the slashed funds into the `Hub` at once. With `quiet`, a stake that cannot be slashed returns zero
    /// instead of reverting.
    function _slash(
        address hub,
        uint256 assetId,
        address spoke,
        bool quiet
    ) internal returns (uint256 newCoveredAmount, uint256 pendingCovered) {
        // A lapsed reservation is released first, so the deficit it held is slashable again.
        _expireReservation(hub, assetId, spoke);
        (bool isSlashable, uint256 newDeficit) = isSpokeSlashable(hub, assetId, spoke);
        if (!isSlashable) return (0, 0);
        SlashingConfig memory config = getAssetSlashingConfigs(hub, assetId)[0];
        StakeKind kind = _getStakeKind(config.umbrellaStake);

        address destination = kind == StakeKind.Priced ? SLASHED_FUNDS_RECIPIENT() : address(this);
        (bool slashed, uint256 realSlashed, uint256 covered, uint256 feeAmount) =
            AvanaUmbrellaLogic.slash(hub, assetId, spoke, config, kind, newDeficit, destination, quiet);
        if (!slashed) return (0, 0);
        newCoveredAmount = covered;
        emit StakeTokenSlashed(hub, assetId, spoke, config.umbrellaStake, newCoveredAmount, feeAmount);
        _setPendingDeficit(hub, assetId, spoke, getPendingDeficit(hub, assetId, spoke) + newCoveredAmount);

        if (kind != StakeKind.Priced) {
            pendingCovered =
                _settleSlashed(hub, assetId, spoke, kind, config.umbrellaStake, realSlashed, newCoveredAmount);
        }
    }

    /// @dev Burns the Hub shares just minted from slashed funds against the Spoke's pending deficit.
    function _settleSlashed(
        address hub,
        uint256 assetId,
        address spoke,
        StakeKind kind,
        address umbrellaStake,
        uint256 received,
        uint256 newCoveredAmount
    ) internal returns (uint256 covered) {
        (uint256 minted, bool forwarded) = AvanaUmbrellaLogic.addSlashedFunds(
            hub, assetId, kind, umbrellaStake, received, newCoveredAmount, SLASHED_FUNDS_RECIPIENT()
        );
        if (forwarded) emit SlashedSharesForwarded(hub, assetId, spoke, received);
        if (minted == 0) return 0;
        uint256 pending = getPendingDeficit(hub, assetId, spoke);
        bool eliminated;
        (eliminated, covered) = AvanaUmbrellaLogic.eliminateMinted(hub, assetId, spoke, minted, pending);
        if (!eliminated) return 0;
        _setPendingDeficit(hub, assetId, spoke, pending - covered);
        emit PendingDeficitCovered(hub, assetId, spoke, covered);
    }

    /// @dev Takes the caller's payment into the `Hub` and eliminates up to `amount`. A deficit smaller than `amount`
    /// leaves the remainder as stranded shares.
    function _coverDeficitFromCaller(
        address hub,
        uint256 assetId,
        address spoke,
        uint256 amount,
        uint256 deficitToCover
    ) internal returns (uint256 eliminatedAmount) {
        amount = amount.min(deficitToCover);
        require(amount != 0, ZeroDeficitToCover());
        eliminatedAmount = AvanaUmbrellaLogic.coverFromCaller(hub, assetId, spoke, amount);
    }

    // forge-lint: disable-end(reentrancy-events)
}
