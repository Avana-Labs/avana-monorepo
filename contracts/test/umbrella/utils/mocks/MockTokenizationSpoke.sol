// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {MockHub} from "./MockHub.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice The parts of Aave V4's `TokenizationSpoke` the Umbrella uses: ERC-4626 shares backed one to one by this
/// Spoke's added shares in a `MockHub`. `setFrozen` makes redemptions fail, as when the Hub lacks liquidity.
contract MockTokenizationSpoke is ERC20 {
    MockHub public immutable HUB;
    uint256 public immutable ASSET_ID;
    address public immutable ASSET;
    bool public frozen;

    error Frozen();

    constructor(
        MockHub hub_,
        uint256 assetId_,
        address asset_
    ) ERC20("Tokenized", "tkn") {
        (HUB, ASSET_ID, ASSET) = (hub_, assetId_, asset_);
    }

    function setFrozen(
        bool value
    ) external {
        frozen = value;
    }

    function hub() external view returns (address) {
        return address(HUB);
    }

    function assetId() external view returns (uint256) {
        return ASSET_ID;
    }

    function asset() external view returns (address) {
        return ASSET;
    }

    function decimals() public view override returns (uint8) {
        return IERC20Metadata(ASSET).decimals();
    }

    function deposit(
        uint256 assets,
        address receiver
    ) external returns (uint256 shares) {
        IERC20(ASSET).transferFrom(msg.sender, address(HUB), assets);
        shares = HUB.add(ASSET_ID, assets);
        _mint(receiver, shares);
    }

    function previewWithdraw(
        uint256 assets
    ) external view returns (uint256) {
        return HUB.previewRemoveByAssets(ASSET_ID, assets);
    }

    function convertToAssets(
        uint256 shares
    ) external view returns (uint256) {
        return HUB.previewRemoveByShares(ASSET_ID, shares);
    }

    function redeem(
        uint256 shares,
        address receiver,
        address owner
    ) external returns (uint256 assets) {
        if (frozen) revert Frozen();
        if (owner != msg.sender) _spendAllowance(owner, msg.sender, shares);
        assets = HUB.previewRemoveByShares(ASSET_ID, shares);
        _burn(owner, shares);
        HUB.remove(ASSET_ID, assets, receiver);
    }
}
