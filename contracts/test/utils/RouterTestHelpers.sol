// SPDX-License-Identifier: BUSL-1.1
pragma solidity 0.8.28;

// Copyright (c) 2026 Avana Labs

import {ISignatureTransfer} from "../../dependencies/permit2-cc56ad0/src/interfaces/ISignatureTransfer.sol";
import {IAvanaRouter} from "../../src/interfaces/IAvanaRouter.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {Test} from "forge-std/Test.sol";

/// @notice An 18-decimal token with EIP-2612 `permit` and a free `mint`.
contract RouterPermitToken is ERC20Permit {
    constructor(
        string memory symbol
    ) ERC20(symbol, symbol) ERC20Permit(symbol) {}

    function mint(
        address to,
        uint256 amount
    ) external {
        _mint(to, amount);
    }
}

/// @notice An AaveOracle stand-in: a price per reserve, 8 decimals.
contract RouterTestOracle {
    mapping(uint256 reserveId => uint256 price) public prices;

    function setPrice(
        uint256 reserveId,
        uint256 price
    ) external {
        prices[reserveId] = price;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function getReservePrice(
        uint256 reserveId
    ) external view returns (uint256) {
        return prices[reserveId];
    }
}

/// @notice The real Permit2 (`out-permit2/`) and the signatures the routers take.
abstract contract RouterTestHelpers is Test {
    bytes32 internal constant TOKEN_PERMISSIONS_TYPEHASH = keccak256("TokenPermissions(address token,uint256 amount)");
    bytes32 internal constant PERMIT_BATCH_TRANSFER_FROM_TYPEHASH = keccak256(
        "PermitBatchTransferFrom(TokenPermissions[] permitted,address spender,uint256 nonce,uint256 deadline)TokenPermissions(address token,uint256 amount)"
    );
    bytes32 internal constant ERC2612_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");

    address internal permit2;
    address internal feeTo;

    function _deployPermit2() internal {
        permit2 = deployCode("out-permit2/Permit2.sol/Permit2.json");
        vm.label(permit2, "Permit2");
        feeTo = makeAddr("feeRecipient");
    }

    /// @notice A Permit2 batch of `tokens` and `amounts` for `spender`, signed with `key`.
    function _permit2Pull(
        uint256 key,
        address spender,
        address[] memory tokens,
        uint256[] memory amounts,
        uint256 nonce
    ) internal view returns (IAvanaRouter.Pull memory p) {
        p.permit2.permitted = new ISignatureTransfer.TokenPermissions[](tokens.length);
        bytes32[] memory hashes = new bytes32[](tokens.length);
        for (uint256 i = 0; i < tokens.length; ++i) {
            p.permit2.permitted[i] = ISignatureTransfer.TokenPermissions(tokens[i], amounts[i]);
            hashes[i] = keccak256(abi.encode(TOKEN_PERMISSIONS_TYPEHASH, tokens[i], amounts[i]));
        }
        p.permit2.nonce = nonce;
        p.permit2.deadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(
                PERMIT_BATCH_TRANSFER_FROM_TYPEHASH,
                keccak256(abi.encodePacked(hashes)),
                spender,
                nonce,
                p.permit2.deadline
            )
        );
        bytes32 digest = keccak256(
            abi.encodePacked("\x19\x01", ISignatureTransfer(permit2).DOMAIN_SEPARATOR(), structHash)
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        p.signature = abi.encodePacked(r, s, v);
    }

    /// @notice A one-token Permit2 batch.
    function _permit2One(
        uint256 key,
        address spender,
        address token,
        uint256 amount,
        uint256 nonce
    ) internal view returns (IAvanaRouter.Pull memory) {
        return _permit2Pull(key, spender, _addrs(token), _amounts(amount), nonce);
    }

    /// @notice A two-leg Permit2 batch.
    function _permit2Two(
        uint256 key,
        address spender,
        address token0,
        uint256 amount0,
        address token1,
        uint256 amount1,
        uint256 nonce
    ) internal view returns (IAvanaRouter.Pull memory) {
        address[] memory t = new address[](2);
        uint256[] memory a = new uint256[](2);
        (t[0], t[1], a[0], a[1]) = (token0, token1, amount0, amount1);
        return _permit2Pull(key, spender, t, a, nonce);
    }

    /// @notice An EIP-2612 permit of `token` from the key's address to `spender`.
    function _tokenPermit(
        uint256 key,
        ERC20Permit token,
        address spender,
        uint256 value
    ) internal view returns (IAvanaRouter.TokenPermit memory p) {
        address owner = vm.addr(key);
        p.token = address(token);
        p.value = value;
        p.deadline = block.timestamp + 1 hours;
        bytes32 structHash =
            keccak256(abi.encode(ERC2612_TYPEHASH, owner, spender, value, token.nonces(owner), p.deadline));
        (p.v, p.r, p.s) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", token.DOMAIN_SEPARATOR(), structHash)));
    }

    /// @notice A pull by EIP-2612 permits only.
    function _permitPull(
        IAvanaRouter.TokenPermit memory p
    ) internal pure returns (IAvanaRouter.Pull memory pull) {
        pull.permits = new IAvanaRouter.TokenPermit[](1);
        pull.permits[0] = p;
    }

    /// @notice No signature: allowances given to the router, or nothing to pull.
    function _noPull() internal pure returns (IAvanaRouter.Pull memory pull) {}

    function _addrs(
        address a
    ) internal pure returns (address[] memory r) {
        r = new address[](1);
        r[0] = a;
    }

    function _amounts(
        uint256 a
    ) internal pure returns (uint256[] memory r) {
        r = new uint256[](1);
        r[0] = a;
    }
}
