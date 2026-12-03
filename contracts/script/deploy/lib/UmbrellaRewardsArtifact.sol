// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

// Aave's RewardsController is deployed from its artifact (`deployCode("RewardsController.sol:RewardsController")` in
// UmbrellaDeployment and the Umbrella test base), never imported, so a clean `forge build` would not compile it and
// those deployments would fail. This import puts it in every build, under the 200-run legacy profile its
// `compilation_restrictions` entry in foundry.toml pins (so it fits EIP-170). No other source may import it together
// with AvanaUmbrella, whose profile differs.
// solhint-disable-next-line no-unused-import
import {RewardsController} from "aave-umbrella-v4/rewards/RewardsController.sol";
