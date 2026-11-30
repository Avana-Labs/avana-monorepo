// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {RewardsController} from "aave-umbrella-v4/rewards/RewardsController.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";
import {UmbrellaSpoke} from "aave-umbrella-v4/umbrella/UmbrellaSpoke.sol";
import {IUmbrellaConfigurationV4} from "aave-umbrella-v4/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {IUmbrellaStkManager} from "aave-umbrella-v4/umbrella/interfaces/IUmbrellaStkManager.sol";
import {TransparentProxyFactory} from "solidity-utils/contracts/transparent-proxy/TransparentProxyFactory.sol";

/// @notice Deploys and configures the pinned upstream implementation without changing its staking or deficit logic.
library UmbrellaDeployment {
    struct Stack {
        UmbrellaSpoke umbrella;
        RewardsController rewards;
    }

    function deploy(
        address governance,
        address collector,
        address implementation
    ) internal returns (Stack memory stack) {
        TransparentProxyFactory factory = new TransparentProxyFactory();
        stack.rewards = RewardsController(
            factory.create(
                address(new RewardsController()), governance, abi.encodeCall(RewardsController.initialize, (governance))
            )
        );
        address stakeImplementation = address(new UmbrellaStakeToken(stack.rewards));
        if (implementation == address(0)) implementation = address(new UmbrellaSpoke());
        stack.umbrella = UmbrellaSpoke(
            factory.create(
                implementation,
                governance,
                abi.encodeCall(UmbrellaSpoke.initialize, (governance, collector, stakeImplementation, address(factory)))
            )
        );
    }

    function enable(
        UmbrellaSpoke umbrella,
        IUmbrellaConfigurationV4.SpokeCoverage memory coverage,
        address asset,
        address oracle,
        uint256 cooldown,
        uint256 unstakeWindow
    ) internal returns (address stakeToken) {
        IUmbrellaStkManager.StakeTokenSetup[] memory staking = new IUmbrellaStkManager.StakeTokenSetup[](1);
        staking[0] = IUmbrellaStkManager.StakeTokenSetup(asset, cooldown, unstakeWindow, "Avana");
        stakeToken = umbrella.createStakeTokens(staking)[0];

        IUmbrellaConfigurationV4.SlashingConfigUpdate[] memory configs =
            new IUmbrellaConfigurationV4.SlashingConfigUpdate[](1);
        configs[0] =
            IUmbrellaConfigurationV4.SlashingConfigUpdate(coverage.hub, coverage.assetId, stakeToken, 0, oracle);
        umbrella.updateSlashingConfigs(configs);
        IUmbrellaConfigurationV4.SpokeCoverage[] memory spokes = new IUmbrellaConfigurationV4.SpokeCoverage[](1);
        spokes[0] = coverage;
        umbrella.addCoveredSpokes(spokes);
    }
}
