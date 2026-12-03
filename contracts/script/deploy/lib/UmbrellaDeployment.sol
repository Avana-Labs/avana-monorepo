// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {AvanaUmbrella} from "../../../src/umbrella/AvanaUmbrella.sol";
import {IUmbrellaConfigurationV4} from "../../../src/umbrella/interfaces/IUmbrellaConfigurationV4.sol";
import {IUmbrellaStkManager} from "../../../src/umbrella/interfaces/IUmbrellaStkManager.sol";
import {IRewardsController} from "aave-umbrella-v4/rewards/interfaces/IRewardsController.sol";
import {UmbrellaStakeToken} from "aave-umbrella-v4/stakeToken/UmbrellaStakeToken.sol";
import {Vm} from "forge-std/Vm.sol";
import {TransparentProxyFactory} from "solidity-utils/contracts/transparent-proxy/TransparentProxyFactory.sol";

/// @notice Deploys Avana's Umbrella with Aave's unchanged `UmbrellaStakeToken` and `RewardsController`, and the Aave V4
/// `TokenizationSpoke` whose supply shares stakers stake.
/// @dev The RewardsController is deployed from its artifact: its compiler profile (legacy pipeline, 200 runs) differs from
/// AvanaUmbrella's (via-IR, 1 run), so no compilation unit may import both sources.
library UmbrellaDeployment {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Stack {
        AvanaUmbrella umbrella;
        IRewardsController rewards;
        TransparentProxyFactory factory;
    }

    function deploy(
        address governance,
        address collector,
        address implementation
    ) internal returns (Stack memory stack) {
        stack.factory = new TransparentProxyFactory();
        address rewardsImplementation = VM.deployCode("RewardsController.sol:RewardsController");
        stack.rewards = IRewardsController(
            stack.factory
                .create(rewardsImplementation, governance, abi.encodeWithSignature("initialize(address)", governance))
        );
        address stakeImplementation = address(new UmbrellaStakeToken(stack.rewards));
        if (implementation == address(0)) implementation = address(new AvanaUmbrella());
        stack.umbrella = AvanaUmbrella(
            stack.factory
                .create(
                    implementation,
                    governance,
                    abi.encodeCall(
                        AvanaUmbrella.initialize, (governance, collector, stakeImplementation, address(stack.factory))
                    )
                )
        );
    }

    /// @notice Aave V4's `TokenizationSpokeInstance` for `underlying` on `hub` (from the pinned `out-aave/` build)
    /// behind a transparent proxy. It still has to be listed on the Hub with an add cap before it takes deposits.
    function deployTokenizationSpoke(
        TransparentProxyFactory factory,
        address hub,
        address underlying,
        string memory name,
        string memory symbol,
        address proxyOwner
    ) internal returns (address) {
        address implementation = VM.deployCode(
            "out-aave/TokenizationSpokeInstance.sol/TokenizationSpokeInstance.json", abi.encode(hub, underlying)
        );
        return
            factory.create(
                implementation, proxyOwner, abi.encodeWithSignature("initialize(string,string)", name, symbol)
            );
    }

    /// @notice Creates the stake token of `stakeUnderlying` and covers `coverage` with it.
    function enable(
        AvanaUmbrella umbrella,
        IUmbrellaConfigurationV4.SpokeCoverage memory coverage,
        address stakeUnderlying,
        address oracle,
        uint256 cooldown,
        uint256 unstakeWindow
    ) internal returns (address stakeToken) {
        IUmbrellaStkManager.StakeTokenSetup[] memory staking = new IUmbrellaStkManager.StakeTokenSetup[](1);
        staking[0] = IUmbrellaStkManager.StakeTokenSetup(stakeUnderlying, cooldown, unstakeWindow, "Avana");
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
