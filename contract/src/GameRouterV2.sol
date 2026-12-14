// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {GAME_PROXY_STORAGE_SLOT, GameProxyStorage} from "./GameProxyStorage.sol";
import {IGameVersion} from "./IGameVersion.sol";

// Generic upgradeable proxy for V2 games. Same storage slot, functions and events as
// GameRouter; the constructor and upgradeTo additionally require the implementation to
// (SPEC §5.0, §5.3):
//   - have code: a delegatecall to an address without code succeeds and does nothing, so
//     a router pointed at an EOA or an undeployed address would silently accept (and
//     strand) every call and transfer;
//   - answer IGameVersion.version() with a non-zero game id, and on upgrade the same game
//     id as the current impl: another game's impl reads this router's storage with a
//     different layout. The version number itself may go up or down (rollback stays
//     possible); the operator's tools show which way and the changelog.
//
// Each game deployment gets its own router in front of its impl, so routers never
// share state.
contract GameRouterV2 {
    // Events
    event Upgraded(address indexed implementation);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // Errors
    error NotOwner();
    error InvalidImplementation();
    error InvalidOwner();
    error DirectEthTransferNotAllowed();
    error IncompatibleImplementation(bytes32 currentGame, bytes32 newGame);

    constructor(address implementation_, address owner_) {
        _gameOf(implementation_);
        if (owner_ == address(0)) revert InvalidOwner();

        GameProxyStorage storage s = _getProxyStorage();
        s.implementation = implementation_;
        s.owner = owner_;

        emit Upgraded(implementation_);
        emit OwnershipTransferred(address(0), owner_);
    }

    modifier onlyOwner() {
        if (msg.sender != _getProxyStorage().owner) revert NotOwner();
        _;
    }

    function _getProxyStorage() internal pure returns (GameProxyStorage storage s) {
        bytes32 slot = GAME_PROXY_STORAGE_SLOT;
        assembly {
            s.slot := slot
        }
    }

    // upgradeTo - upgrade to new implementation
    function upgradeTo(address newImplementation) external onlyOwner {
        GameProxyStorage storage s = _getProxyStorage();
        bytes32 current = _gameOf(s.implementation);
        bytes32 next = _gameOf(newImplementation);
        if (next != current) revert IncompatibleImplementation(current, next);

        s.implementation = newImplementation;

        emit Upgraded(newImplementation);
    }

    // The game id an implementation reports; reverts InvalidImplementation when it has no
    // code, does not implement version() or reports game id 0. A plain call, not a
    // delegatecall: version() is pure and must not run in this router's storage.
    function _gameOf(address impl) internal view returns (bytes32 game) {
        if (impl.code.length == 0) revert InvalidImplementation();
        (bool ok, bytes memory ret) = impl.staticcall(abi.encodeCall(IGameVersion.version, ()));
        if (!ok || ret.length < 128) revert InvalidImplementation();
        game = abi.decode(ret, (bytes32));
        if (game == bytes32(0)) revert InvalidImplementation();
    }

    // implementation - get current implementation address
    function implementation() external view returns (address) {
        return _getProxyStorage().implementation;
    }

    // owner - get current owner address
    function owner() external view returns (address) {
        return _getProxyStorage().owner;
    }

    // transferOwnership - transfer ownership to new owner
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert InvalidOwner();

        GameProxyStorage storage s = _getProxyStorage();
        address oldOwner = s.owner;
        s.owner = newOwner;

        emit OwnershipTransferred(oldOwner, newOwner);
    }

    // fallback - delegatecall to implementation
    fallback() external payable {
        address impl = _getProxyStorage().implementation;

        assembly {
            // Copy calldata to memory
            calldatacopy(0, 0, calldatasize())

            // Delegatecall to implementation
            let result := delegatecall(gas(), impl, 0, calldatasize(), 0, 0)

            // Copy returndata to memory
            returndatacopy(0, 0, returndatasize())

            switch result
            case 0 {
                // Revert with returndata
                revert(0, returndatasize())
            }
            default {
                // Return with returndata
                return(0, returndatasize())
            }
        }
    }

    // receive - reject direct native coin transfers
    receive() external payable {
        revert DirectEthTransferNotAllowed();
    }
}
