// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

/// @notice The calls an Umbrella makes on a stake token it created, each restricted to the owner set at
/// initialization (the Umbrella) and recorded so a test can read what arrived.
contract MockUmbrellaStakeToken {
    error NotOwner();
    error AlreadyInitialized();

    address public asset;
    string public name;
    string public symbol;
    address public owner;
    uint256 public cooldown;
    uint256 public unstakeWindow;
    bool public paused;
    uint256 public totalSupply;

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    receive() external payable {}

    function initialize(
        address stakedToken,
        string calldata name_,
        string calldata symbol_,
        address owner_,
        uint256 cooldown_,
        uint256 unstakeWindow_
    ) external {
        if (owner != address(0)) revert AlreadyInitialized();
        (asset, name, symbol, owner) = (stakedToken, name_, symbol_, owner_);
        (cooldown, unstakeWindow) = (cooldown_, unstakeWindow_);
    }

    function setCooldown(
        uint256 cooldown_
    ) external onlyOwner {
        cooldown = cooldown_;
    }

    function setUnstakeWindow(
        uint256 unstakeWindow_
    ) external onlyOwner {
        unstakeWindow = unstakeWindow_;
    }

    function emergencyTokenTransfer(
        address erc20Token,
        address to,
        uint256 amount
    ) external onlyOwner {
        IERC20(erc20Token).transfer(to, amount);
    }

    function emergencyEtherTransfer(
        address to,
        uint256 amount
    ) external onlyOwner {
        (bool ok,) = to.call{value: amount}("");
        require(ok);
    }

    function pause() external onlyOwner {
        paused = true;
    }

    function unpause() external onlyOwner {
        paused = false;
    }

    function decimals() external view returns (uint8) {
        return IERC20Metadata(asset).decimals();
    }
}
