// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Impl + extension (SPEC D20): a game whose impl would outgrow the 24,576-byte code limit keeps
// its hot path (bets, lock, reveal, claim, withdraw) and version() in the impl, and moves owner
// settings and views to a second contract, its extension. The impl's fallback delegatecalls
// every selector it does not have to the extension. The router delegatecalls the impl, so the
// extension's code runs on the router's storage too, with the same msg.sender and msg.value:
// to the router's callers the two contracts are one ABI, the same as before the split.
//
// The extension is fixed when the impl is deployed (an immutable): an upgrade is still one
// upgradeTo, and an impl's code says exactly which extension it runs. The deploy pages check
// the impl's code apart from that immutable, then the extension's code at that address.

// What an extension answers, so an impl can check at deployment that it got the right one.
interface IGameExtension {
    function extensionGame() external pure returns (bytes32);
}

abstract contract GameExtensionHost {
    error InvalidExtension();

    address private immutable EXTENSION;

    // A delegatecall to an address without code succeeds and does nothing (SPEC D6), so an
    // impl with a wrong extension would silently accept every moved call, fundHouse's value
    // included: refuse anything but an extension of this game.
    constructor(address extension_, bytes32 game) {
        if (extension_.code.length == 0 || IGameExtension(extension_).extensionGame() != game) {
            revert InvalidExtension();
        }
        EXTENSION = extension_;
    }

    function extension() external view returns (address) {
        return EXTENSION;
    }

    // Return data and revert data are passed back unchanged (the pages decode custom errors).
    // The extension has no fallback or receive: an unknown selector still reverts empty.
    fallback() external payable {
        address e = EXTENSION;
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), e, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch ok
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}
