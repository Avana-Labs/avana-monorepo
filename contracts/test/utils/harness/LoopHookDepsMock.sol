// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

// The smallest contracts LoopHookHarness's constructor and swap path read, for test/halmos/LoopHookFee.halmos.t.sol.

/// @notice The PoolManager's `extsload`: every slot reads `word`, so a pool's slot0 is the price the test sets.
contract LoopHookManagerMock {
    bytes32 public word;

    function setPrice(
        uint160 sqrtPriceX96
    ) external {
        word = bytes32(uint256(sqrtPriceX96));
    }

    function extsload(
        bytes32
    ) external view returns (bytes32) {
        return word;
    }
}

/// @notice The executor's two views the hook's constructor checks: `HOOK()` answers its caller, which in the
/// constructor is the hook being deployed, and `ADAPTER()` the adapter it was built with.
contract LoopHookExecutorMock {
    address public immutable ADAPTER;

    constructor(
        address adapter
    ) {
        ADAPTER = adapter;
    }

    function HOOK() external view returns (address) {
        return msg.sender;
    }
}

/// @notice The adapter's RiskModule and LPVault.
contract LoopHookAdapterMock {
    address public immutable RISK_MODULE;
    address public immutable LP_VAULT;

    constructor(
        address riskModule,
        address lpVault
    ) {
        RISK_MODULE = riskModule;
        LP_VAULT = lpVault;
    }
}

/// @notice The Uniswap v4 LPVault's PoolManager and PositionManager.
contract LoopHookVaultMock {
    address public immutable POOL_MANAGER;
    address public immutable POSITION_MANAGER;

    constructor(
        address poolManager,
        address positionManager
    ) {
        POOL_MANAGER = poolManager;
        POSITION_MANAGER = positionManager;
    }
}

/// @notice An AccessManager that lets every caller run every restricted function at once.
contract LoopHookAuthorityMock {
    function canCall(
        address,
        address,
        bytes4
    ) external pure returns (bool immediate, uint32 delay) {
        return (true, 0);
    }
}
