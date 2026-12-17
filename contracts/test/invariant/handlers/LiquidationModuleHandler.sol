// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AaveAdapter} from "../../../src/AaveAdapter.sol";
import {ILPVault} from "../../../src/interfaces/ILPVault.sol";
import {ILiquidationModule} from "../../../src/interfaces/ILiquidationModule.sol";
import {IVaultToken} from "../../../src/interfaces/IVaultToken.sol";
import {BandTestFeed} from "../../utils/mocks/BandOracleMocks.sol";
import {LPVaultTestToken, MockPositionManager} from "../../utils/mocks/LPVaultMocks.sol";
import {LiquidationTestSpoke} from "../../utils/mocks/LiquidationTestMocks.sol";
import {Test} from "forge-std/Test.sol";

/// @notice Pledges Full range and Custom range positions (centred or not) for two wallets, borrows, moves the
/// collateral factor and token0's oracle price (in band and beyond it), liquidates (down to dust repayments),
/// withdraws part of a position and re-supplies remint entitlements, recording what every liquidation did for the
/// partial-liquidation invariants. A call that reverts for backing (`UnbackedSupply`, `UnbackedRemintEntitlements`)
/// is counted, never swallowed.
contract LiquidationModuleHandler is Test {
    struct Env {
        AaveAdapter adapter;
        LiquidationTestSpoke spoke;
        ILiquidationModule module;
        ILPVault vault;
        MockPositionManager pm;
        LPVaultTestToken token0;
        LPVaultTestToken token1;
        bytes32 pool;
        address alice;
        address bob;
        address liquidator;
        address feeRecipient;
        uint256 debtReserve;
        BandTestFeed feed0;
    }

    int24 internal constant FULL_LOWER = -887_270;
    int24 internal constant FULL_UPPER = 887_270;
    uint256 internal constant CF_BPS = 8000;

    Env internal env;

    uint256 public liquidations;
    /// @notice Liquidations that left the account less healthy without closing it out.
    uint256 public healthDrops;
    /// @notice Token units that left a position but reached neither the liquidator nor the fee recipient.
    uint256 public leaked;
    /// @notice Liquidations that removed more credit than units seized: exactly for an account that keeps supply, with
    /// an emptied account's rounding dust otherwise.
    uint256 public overTaken;
    /// @notice Liquidations, withdrawals or supply syncs that reverted because the market's backing ran short.
    uint256 public backingReverts;
    /// @notice Liquidations whose fee exceeded Avana's share of the bonus.
    uint256 public feeOverShare;
    /// @notice Liquidations whose reported proceeds or fees disagree with the recipient balances.
    uint256 public payoutMismatches;
    /// @notice Liquidations of an account below health 1 that reverted for any reason but a repayment too small to
    /// seize one unit: an unhealthy account nobody can liquidate.
    uint256 public refused;
    /// @notice The revert data of the last refused liquidation.
    bytes public lastRefusal;

    constructor(
        Env memory e
    ) {
        env = e;
    }

    function pledge(
        uint256 walletSeed,
        bool custom,
        uint128 liquidity,
        uint256 halfSeed,
        int256 offSeed
    ) external {
        address wallet = walletSeed % 2 == 0 ? env.alice : env.bob;
        liquidity = uint128(bound(liquidity, 1e18, 1e24));
        int24 half = int24(int256(bound(halfSeed, 1, 100))) * 10;
        // Off-centre within the Custom band [-1000, 1000].
        int24 off = int24(bound(offSeed, -int256(1000 - half) / 10, int256(1000 - half) / 10)) * 10;
        (int24 lower, int24 upper) = custom ? (off - half, off + half) : (FULL_LOWER, FULL_UPPER);
        bytes32 key = bytes32(env.pm.mint(wallet, env.pool, lower, upper, liquidity));
        if (env.vault.positionsOf(_accountOrZero(wallet, custom ? 2 : 1)).length >= 6) return;
        vm.prank(wallet);
        env.adapter.pledge(key);
    }

    function borrow(
        uint256 walletSeed,
        bool custom,
        uint256 bps
    ) external {
        address wallet = walletSeed % 2 == 0 ? env.alice : env.bob;
        uint256 marketId = custom ? 2 : 1;
        address account = env.adapter.accountOf(wallet, marketId);
        if (account == address(0)) return;
        (uint256 power, uint256 owed) = env.spoke.headroom(account);
        if (power <= owed) return;
        uint256 amount = (power - owed) * bound(bps, 1, 10_000) / 10_000;
        if (amount == 0) return;
        vm.prank(wallet);
        env.adapter.borrow(marketId, env.debtReserve, amount, wallet);
    }

    function shock(
        bool custom,
        uint256 cf
    ) external {
        env.spoke.setCf(custom ? 2 : 1, bound(cf, 3000, CF_BPS));
    }

    /// @notice token0 from $0.70 to $1.30: about ticks -3,570 to 2,620, so the price can leave the Custom band.
    function movePrice(
        uint256 seed
    ) external {
        env.feed0.set(int256(bound(seed, 0.7e8, 1.3e8)));
    }

    /// @notice Withdraws part of a wallet's first position in a market, as far as Aave lets it.
    function withdrawPart(
        uint256 walletSeed,
        bool custom,
        uint256 fractionSeed
    ) external {
        address wallet = walletSeed % 2 == 0 ? env.alice : env.bob;
        address account = env.adapter.accountOf(wallet, custom ? 2 : 1);
        if (account == address(0)) return;
        bytes32[] memory keys = env.vault.positionsOf(account);
        if (keys.length == 0) return;
        uint128 liquidity = env.vault.getPosition(keys[0]).liquidity;
        uint128 part = uint128(bound(fractionSeed, 1, liquidity));
        vm.prank(wallet);
        try env.adapter.withdraw(keys[0], part, 0, 0, wallet) {}
        catch (bytes memory reason) {
            _countBacking(reason);
        }
    }

    /// @notice The keeper re-supplies a wallet's remint entitlement.
    function sync(
        uint256 walletSeed,
        bool custom
    ) external {
        address wallet = walletSeed % 2 == 0 ? env.alice : env.bob;
        if (env.adapter.accountOf(wallet, custom ? 2 : 1) == address(0)) return;
        try env.adapter.syncSupply(wallet, custom ? 2 : 1) {}
        catch (bytes memory reason) {
            _countBacking(reason);
        }
    }

    struct Before {
        uint256 hf;
        uint256 liquidity;
        uint256 credit;
        uint256 deficit;
        uint256 received0;
        uint256 received1;
        uint256 fee0;
        uint256 fee1;
    }

    function liquidate(
        uint256 walletSeed,
        bool custom,
        uint256 bps,
        bool dust
    ) external {
        address wallet = walletSeed % 2 == 0 ? env.alice : env.bob;
        uint256 marketId = custom ? 2 : 1;
        address account = env.adapter.accountOf(wallet, marketId);
        if (account == address(0) || env.spoke.healthFactor(account) >= 1e18) return;
        uint256 toCover =
            dust ? bound(bps, 1, 1e9) : env.spoke.debt(account, env.debtReserve) * bound(bps, 1, 10_000) / 10_000;
        if (toCover == 0) return;
        Before memory b = _before(account);
        vm.prank(env.liquidator);
        try env.module
            .liquidate(
                ILiquidationModule.LiquidationParams(marketId, env.debtReserve, account, toCover, 0, 0, env.liquidator)
            ) returns (
            ILiquidationModule.LiquidationResult memory r
        ) {
            _record(account, marketId, b, r);
        } catch (bytes memory reason) {
            _countBacking(reason);
            if (reason.length < 4 || bytes4(reason) != ILiquidationModule.NothingSeized.selector) {
                ++refused;
                lastRefusal = reason;
            }
        }
    }

    function _countBacking(
        bytes memory reason
    ) internal {
        if (reason.length < 4) return;
        bytes4 selector = bytes4(reason);
        if (
            selector == IVaultToken.UnbackedSupply.selector
                || selector == ILiquidationModule.UnbackedRemintEntitlements.selector
        ) ++backingReverts;
    }

    function _before(
        address account
    ) internal view returns (Before memory b) {
        b.hf = env.spoke.healthFactor(account);
        (b.liquidity, b.credit) = _totals(account);
        b.deficit = env.spoke.deficit(env.debtReserve);
        b.received0 = env.token0.balanceOf(env.liquidator);
        b.received1 = env.token1.balanceOf(env.liquidator);
        b.fee0 = env.token0.balanceOf(env.feeRecipient);
        b.fee1 = env.token1.balanceOf(env.feeRecipient);
    }

    function _record(
        address account,
        uint256 marketId,
        Before memory b,
        ILiquidationModule.LiquidationResult memory r
    ) internal {
        ++liquidations;
        (uint256 liquidity, uint256 credit) = _totals(account);
        uint256 received0 = env.token0.balanceOf(env.liquidator) - b.received0;
        uint256 received1 = env.token1.balanceOf(env.liquidator) - b.received1;
        uint256 fee0 = env.token0.balanceOf(env.feeRecipient) - b.fee0;
        uint256 fee1 = env.token1.balanceOf(env.feeRecipient) - b.fee1;
        if (received0 != r.amount0 || received1 != r.amount1 || fee0 != r.fee0 || fee1 != r.fee1) ++payoutMismatches;
        // The mock AMM pays one unit of each token for every unit of removed liquidity.
        uint256 removed = b.liquidity - liquidity;
        leaked += _diff(removed, received0 + fee0) + _diff(removed, received1 + fee1);
        bool closedOut = env.spoke.deficit(env.debtReserve) != b.deficit;
        if (!closedOut && env.spoke.healthFactor(account) < b.hf) ++healthDrops;
        uint256 lost = b.credit > credit ? b.credit - credit : 0;
        if (env.spoke.supplied(account, marketId) != 0) {
            if (lost > r.seized || r.creditUnwound > r.seized) ++overTaken;
        } else if (!closedOut && lost > r.seized + b.credit / 1e9 + 2) {
            ++overTaken;
        }
        if (r.feeUnits * 10_000 > r.seized * 2000) ++feeOverShare;
    }

    function _accountOrZero(
        address wallet,
        uint256 marketId
    ) internal view returns (address) {
        return env.adapter.accountOf(wallet, marketId);
    }

    function _totals(
        address account
    ) internal view returns (uint256 liquidity, uint256 credit) {
        bytes32[] memory keys = env.vault.positionsOf(account);
        for (uint256 i; i < keys.length; ++i) {
            ILPVault.Position memory p = env.vault.getPosition(keys[i]);
            liquidity += p.liquidity;
            credit += p.credit;
        }
    }

    function _diff(
        uint256 a,
        uint256 b
    ) internal pure returns (uint256) {
        return a > b ? a - b : b - a;
    }
}
