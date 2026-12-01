// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IAaveAdapter} from "../../../src/interfaces/IAaveAdapter.sol";
import {ILoopExecutor} from "../../../src/interfaces/ILoopExecutor.sol";
import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";

/// @notice The RiskModule reads of the adapter and the LoopHook, with `RiskModule`'s own rules for routing, band
/// eligibility, borrow gating (`DebtReserveNotListed`, `NoActiveKeeper`), the collateral configuration of an active
/// market, debt reserves and Spoke registrations. Markets are set directly instead of through listing and activation,
/// which need an LPOracle and Aave reserve checks the loop does not exercise.
contract LoopTestRiskModule {
    address public immutable LP_VAULT;
    mapping(uint256 marketId => IRiskModule.Market market) internal _markets;
    mapping(bytes32 pool => IRiskModule.PoolMarkets markets) internal _pools;
    mapping(address spoke => mapping(uint256 reserveId => IRiskModule.DebtReserve reserve)) internal _reserves;
    mapping(address spoke => IRiskModule.SpokeConfig config) internal _spokes;
    uint256 public keeperCount = 1;

    constructor(
        address lpVault
    ) {
        LP_VAULT = lpVault;
    }

    function setMarket(
        uint256 marketId,
        IRiskModule.Market memory m
    ) external {
        _markets[marketId] = m;
        if (m.kind == IRiskModule.MarketKind.FullRange) _pools[m.pool].fullRange = marketId;
        else _pools[m.pool].customRange = marketId;
    }

    function setDebtReserve(
        address spoke,
        uint256 reserveId,
        IRiskModule.DebtReserve calldata reserve
    ) external {
        _reserves[spoke][reserveId] = reserve;
    }

    function registerSpoke(
        address spoke,
        address hub
    ) external {
        _spokes[spoke].hub = hub;
        _spokes[spoke].kind = IRiskModule.SpokeKind.Stable;
    }

    function setKeeperCount(
        uint256 n
    ) external {
        keeperCount = n;
    }

    function getMarket(
        uint256 marketId
    ) external view returns (IRiskModule.Market memory) {
        return _markets[marketId];
    }

    function getDebtReserve(
        address spoke,
        uint256 reserveId
    ) external view returns (IRiskModule.DebtReserve memory) {
        return _reserves[spoke][reserveId];
    }

    function getSpoke(
        address spoke
    ) external view returns (IRiskModule.SpokeConfig memory) {
        return _spokes[spoke];
    }

    /// @dev `RiskModule.routeOf`: Full range for exactly its band, else Custom range when inside its band.
    function routeOf(
        bytes32 pool,
        int24 tickLower,
        int24 tickUpper
    ) external view returns (uint256) {
        IRiskModule.PoolMarkets memory pm = _pools[pool];
        IRiskModule.Market memory f = _markets[pm.fullRange];
        if (pm.fullRange != 0 && tickLower == f.bandLower && tickUpper == f.bandUpper) return pm.fullRange;
        IRiskModule.Market memory c = _markets[pm.customRange];
        if (c.pool != bytes32(0) && tickLower >= c.bandLower && tickUpper <= c.bandUpper && tickLower < tickUpper) {
            return pm.customRange;
        }
        return 0;
    }

    /// @dev `RiskModule.isEligible`.
    function isEligible(
        uint256 marketId,
        int24 lower,
        int24 upper
    ) external view returns (bool) {
        IRiskModule.Market storage market = _markets[marketId];
        return market.pool != bytes32(0) && market.bandLower <= lower && lower < upper && upper <= market.bandUpper;
    }

    /// @dev `RiskModule.checkBorrow`.
    function checkBorrow(
        address spoke,
        uint256 reserveId
    ) external view {
        if (_reserves[spoke][reserveId].hub == address(0)) revert IRiskModule.DebtReserveNotListed(spoke, reserveId);
        if (keeperCount == 0) revert IRiskModule.NoActiveKeeper();
    }

    /// @dev `RiskModule.checkCollateralConfig`, reduced to the active flag and Aave's receive-shares switch.
    function checkCollateralConfig(
        uint256 marketId
    ) external view {
        IRiskModule.Market storage m = _markets[marketId];
        if (!m.active) revert IRiskModule.ActivationCheckFailed(marketId, "inactive");
        if (IAaveV4Spoke(m.spoke).getReserveConfig(m.reserveId).receiveSharesEnabled) {
            revert IRiskModule.ActivationCheckFailed(marketId, "receiveShares");
        }
    }
}

/// @notice The vault token's liquidation module on the withdraw path: it accepts every settled withdrawal.
contract LoopTestLiquidations {
    uint256 public settled;

    function settleWithdrawal(
        address,
        uint256,
        uint256,
        uint256
    ) external {
        ++settled;
    }
}

/// @notice Etched over an approved hook's executor: inside the adapter's open loop it asks for an unwind's withdrawal,
/// and inside an open unwind for a loop's borrow or add, or for a close's release, so a test can check each call is
/// refused.
contract LoopScopeProbe {
    /// @notice Which adapter call `unwind` attempts: 0 a borrow, 1 an add, 2 a release of the whole NFT.
    uint256 public immutable UNWIND_ATTEMPT;
    address public immutable ADAPTER;
    address public immutable HOOK;

    constructor(
        address adapter,
        address hook,
        uint256 unwindAttempt
    ) {
        ADAPTER = adapter;
        HOOK = hook;
        UNWIND_ATTEMPT = unwindAttempt;
    }

    function loop(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Step[] calldata,
        ILoopExecutor.Limits calldata
    ) external returns (ILoopExecutor.Totals memory totals) {
        IAaveAdapter(ADAPTER).withdrawForLoop(wallet, positionKey, reserveId, 1, 0, 0);
        return totals;
    }

    function unwind(
        address wallet,
        bytes32 positionKey,
        uint256,
        uint256 reserveId,
        ILoopExecutor.Unwind calldata,
        bool
    ) external returns (ILoopExecutor.UnwindTotals memory totals) {
        if (UNWIND_ATTEMPT == 0) IAaveAdapter(ADAPTER).borrowForLoop(wallet, positionKey, reserveId, 1);
        else if (UNWIND_ATTEMPT == 1) IAaveAdapter(ADAPTER).addForLoop(wallet, positionKey, reserveId, 1, 1);
        else IAaveAdapter(ADAPTER).withdrawForLoop(wallet, positionKey, reserveId, 0, 0, 0);
        return totals;
    }
}
