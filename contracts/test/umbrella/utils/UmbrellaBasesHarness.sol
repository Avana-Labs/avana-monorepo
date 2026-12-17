// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {UmbrellaConfigurationV4} from "../../../src/umbrella/UmbrellaConfigurationV4.sol";
import {UmbrellaStkManager} from "../../../src/umbrella/UmbrellaStkManager.sol";

/// @notice The Umbrella's abstract bases alone (roles, stake token manager, slashing configuration), initialized in
/// the order `AvanaUmbrella.initialize` uses. It has none of AvanaUmbrella's own code, so it builds on the legacy
/// pipeline and a test of the bases through it does not depend on the via-IR build.
contract UmbrellaBasesHarness is UmbrellaConfigurationV4, UmbrellaStkManager {
    function initialize(
        address governance,
        address slashedFundsRecipient,
        address umbrellaStakeTokenImpl,
        address transparentProxyFactory
    ) external initializer {
        __UmbrellaStkManager_init(governance, umbrellaStakeTokenImpl, transparentProxyFactory);
        __UmbrellaConfigurationV4_init(slashedFundsRecipient);
    }
}
