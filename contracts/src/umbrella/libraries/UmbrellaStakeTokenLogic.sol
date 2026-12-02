// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IUmbrellaStakeTokenCalls} from "../../dependencies/aave-umbrella/IUmbrellaStakeTokenCalls.sol";
import {IUmbrellaConfigurationBase} from "../interfaces/IUmbrellaConfigurationBase.sol";
import {IUmbrellaStkManager} from "../interfaces/IUmbrellaStkManager.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {
    ITransparentProxyFactory
} from "solidity-utils/contracts/transparent-proxy/interfaces/ITransparentProxyFactory.sol";

/// @title UmbrellaStakeTokenLogic
/// @notice The Umbrella's stake token deployment, run by delegatecall so the Umbrella stays within EIP-170: the name,
/// symbol and creation data of a stake token, and its deterministic proxy. It writes no storage; the Umbrella records
/// the token. `address(this)` is the Umbrella, which owns the token.
library UmbrellaStakeTokenLogic {
    // Governance's batch setters (and their views) run these once per entry of the batch it submits; a failed check
    // reverts the whole batch, as intended.
    // forge-lint: disable-start(calls-loop, require-revert-in-loop)
    /// @notice Deploys the stake token of `setup` through `factory`, unless it exists already (name and symbol make the
    /// creation data unique, so the address does not need a salt).
    /// @return token The stake token's address.
    /// @return name Its name: `Umbrella Stake <underlying name>[ <suffix>]`.
    /// @return symbol Its symbol: `stk<underlying symbol>[.<suffix>]`.
    function deploy(
        ITransparentProxyFactory factory,
        address implementation,
        address admin,
        IUmbrellaStkManager.StakeTokenSetup calldata setup
    ) external returns (address token, string memory name, string memory symbol) {
        bytes memory data;
        (token, name, symbol, data) = _resolve(factory, implementation, admin, setup);
        if (token.code.length == 0) {
            // The address was resolved just above; the returned one is the same.
            // forge-lint: disable-next-line(unused-return)
            factory.createDeterministic(implementation, admin, data, "");
        }
    }

    /// @notice The address `deploy` gives the stake token of `setup`.
    function predict(
        ITransparentProxyFactory factory,
        address implementation,
        address admin,
        IUmbrellaStkManager.StakeTokenSetup calldata setup
    ) external view returns (address token) {
        (token,,,) = _resolve(factory, implementation, admin, setup);
    }

    function _resolve(
        ITransparentProxyFactory factory,
        address implementation,
        address admin,
        IUmbrellaStkManager.StakeTokenSetup calldata setup
    ) private view returns (address token, string memory name, string memory symbol, bytes memory data) {
        require(setup.underlying != address(0), IUmbrellaConfigurationBase.ZeroAddress());
        bool hasSuffix = bytes(setup.suffix).length > 0;
        name = string.concat(
            "Umbrella Stake ",
            IERC20Metadata(setup.underlying).name(),
            hasSuffix ? string.concat(" ", setup.suffix) : ""
        );
        symbol = string.concat(
            "stk", IERC20Metadata(setup.underlying).symbol(), hasSuffix ? string.concat(".", setup.suffix) : ""
        );
        data = abi.encodeCall(
            IUmbrellaStakeTokenCalls.initialize,
            (setup.underlying, name, symbol, address(this), setup.cooldown, setup.unstakeWindow)
        );
        token = factory.predictCreateDeterministic(implementation, admin, data, "");
    }

    // forge-lint: disable-end(calls-loop, require-revert-in-loop)
}
