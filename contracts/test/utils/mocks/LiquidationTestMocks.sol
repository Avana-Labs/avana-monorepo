// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IAaveV4Spoke} from "../../../src/dependencies/aave/IAaveV4Spoke.sol";
import {IRiskModule} from "../../../src/interfaces/IRiskModule.sol";
import {AdapterTestHub, AdapterTestRiskModule, AdapterTestSpoke} from "./AaveAdapterTestMocks.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice The adapter's RiskModule stand-in plus what the LiquidationModule reads: its own address, the fee share and
/// the fee recipient.
contract LiquidationTestRiskModule is AdapterTestRiskModule {
    address internal _module;
    uint256 public feeShareBps;
    address public feeRecipient;
    mapping(address spoke => mapping(uint256 reserveId => address)) internal _feeRecipients;
    mapping(address spoke => mapping(uint256 reserveId => address)) internal _settlers;
    mapping(address spoke => mapping(uint256 reserveId => IRiskModule.DebtReserve)) internal _settled;

    constructor(
        address lpVault
    ) AdapterTestRiskModule(lpVault) {}

    function setLiquidationModule(
        address module
    ) external {
        _module = module;
    }

    /// @dev Until one is set, the caller: a module being constructed finds itself named.
    function LIQUIDATION_MODULE() external view returns (address) {
        return _module == address(0) ? msg.sender : _module;
    }

    function setFee(
        uint256 shareBps,
        address recipient
    ) external {
        (feeShareBps, feeRecipient) = (shareBps, recipient);
    }

    function setLiquidationFeeRecipient(
        address spoke,
        uint256 reserveId,
        address recipient
    ) external {
        _feeRecipients[spoke][reserveId] = recipient;
    }

    function setDeficitSettler(
        address spoke,
        uint256 reserveId,
        address settler,
        address deficitHub,
        uint256 assetId
    ) external {
        _settlers[spoke][reserveId] = settler;
        (_settled[spoke][reserveId].hub, _settled[spoke][reserveId].assetId) = (deficitHub, assetId);
    }

    function deficitSettler(
        address spoke,
        uint256 reserveId
    ) external view returns (address) {
        return _settlers[spoke][reserveId];
    }

    /// @dev The debt reserve as the LiquidationModule's settlement reads it: the Hub and asset ID the test set.
    function getDebtReserve(
        address spoke,
        uint256 reserveId
    ) external view returns (IRiskModule.DebtReserve memory) {
        return _settled[spoke][reserveId];
    }

    function liquidationFeeRecipient(
        address spoke,
        uint256 reserveId
    ) external view returns (address) {
        address recipient = _feeRecipients[spoke][reserveId];
        return recipient == address(0) ? feeRecipient : recipient;
    }
}

/// @notice The adapter's small Spoke plus Aave's liquidation: below health factor 1 the caller repays up to
/// `debtToCover` (at most `closeBps` of the debt, like Aave's sizing toward the target), and receives
/// `repaid · bonusBps / 10,000 / price` collateral units from the Hub. Debt left with no collateral becomes a deficit in
/// every borrowed reserve.
contract LiquidationTestSpoke is AdapterTestSpoke {
    error Healthy();

    uint256 public bonusBps = 10_500;
    uint256 public closeBps = 10_000;
    mapping(uint256 reserveId => uint256 amount) public deficit;

    constructor(
        AdapterTestHub hub
    ) AdapterTestSpoke(hub) {}

    function setBonus(
        uint256 bps
    ) external {
        bonusBps = bps;
    }

    function setClose(
        uint256 bps
    ) external {
        closeBps = bps;
    }

    function setCf(
        uint256 reserveId,
        uint256 cf
    ) external {
        cfBps[reserveId] = cf;
    }

    function healthFactor(
        address user
    ) public view returns (uint256) {
        (uint256 power, uint256 owed) = headroom(user);
        return owed == 0 ? type(uint256).max : power * 1e18 / owed;
    }

    function getLiquidationBonus(
        uint256,
        address,
        uint256
    ) external view returns (uint256) {
        return bonusBps;
    }

    function liquidationCall(
        uint256 collateralReserveId,
        uint256 debtReserveId,
        address user,
        uint256 debtToCover,
        bool
    ) external {
        if (healthFactor(user) >= 1e18) revert Healthy();
        uint256 owed = debt[user][debtReserveId];
        uint256 maxClose = owed * closeBps / 10_000;
        uint256 repaid = debtToCover < maxClose ? debtToCover : maxClose;
        uint256 price = collateralPrice[collateralReserveId];
        uint256 seized = repaid * bonusBps / 10_000 / price;
        uint256 have = supplied[user][collateralReserveId];
        if (seized > have) {
            seized = have;
            repaid = seized * price * 10_000 / bonusBps;
        }
        IERC20(underlyingOf[debtReserveId]).transferFrom(msg.sender, address(HUB), repaid);
        debt[user][debtReserveId] = owed - repaid;
        supplied[user][collateralReserveId] = have - seized;
        if (seized != 0) HUB.pay(underlyingOf[collateralReserveId], msg.sender, seized);
        if (have == seized) {
            for (uint256 i; i < _debtReserves.length; ++i) {
                uint256 id = _debtReserves[i];
                deficit[id] += debt[user][id];
                debt[user][id] = 0;
            }
        }
    }
}

/// @notice The Spoke's AaveOracle as the LiquidationModule reads it to value a deficit: 8 decimals, and each reserve's
/// price as a test sets it, $1 until then.
contract LiquidationTestAaveOracle {
    uint8 public constant decimals = 8;
    mapping(uint256 reserveId => uint256 price) internal _prices;

    function setPrice(
        uint256 reserveId,
        uint256 price
    ) external {
        _prices[reserveId] = price;
    }

    function getReservePrice(
        uint256 reserveId
    ) external view returns (uint256) {
        uint256 price = _prices[reserveId];
        return price == 0 ? 1e8 : price;
    }
}

/// @notice The Hub's deficit read the settlement makes, answered from the test Spoke's deficit of the debt reserve.
contract DeficitTestHub {
    function getSpokeDeficitRay(
        uint256 assetId,
        address spoke
    ) external view returns (uint256) {
        return LiquidationTestSpoke(spoke).deficit(assetId) * 1e27;
    }
}

/// @notice An Umbrella stand-in that records `reserveDeficit` and `settle` (and their order), or reverts, or burns all
/// the gas it is given; `RevertReserve` refuses reservations only.
contract DeficitTestSettler {
    enum Mode {
        Record,
        Revert,
        BurnGas,
        RevertReserve
    }

    Mode public mode;
    uint256 public calls;
    address public lastHub;
    uint256 public lastAssetId;
    address public lastSpoke;
    uint256 public gasReceived;
    uint256 public reserveCalls;
    uint256 public lastReserved;
    /// @notice Order of the last calls: each records the next sequence number.
    uint256 public sequence;
    uint256 public reserveSequence;
    uint256 public settleSequence;

    function reserveDeficit(
        address,
        uint256,
        address,
        uint256 amount
    ) external returns (uint256) {
        if (mode == Mode.RevertReserve || mode == Mode.Revert) revert("reserve failed");
        ++reserveCalls;
        lastReserved = amount;
        reserveSequence = ++sequence;
        return amount;
    }

    function setMode(
        Mode m
    ) external {
        mode = m;
    }

    function settle(
        address hub,
        uint256 assetId,
        address spoke
    ) external {
        gasReceived = gasleft();
        if (mode == Mode.Revert) revert("settle failed");
        if (mode == Mode.BurnGas) {
            while (true) {}
        }
        ++calls;
        settleSequence = ++sequence;
        (lastHub, lastAssetId, lastSpoke) = (hub, assetId, spoke);
    }
}
