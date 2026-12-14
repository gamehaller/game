// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Storage slot for GameRouter proxy storage. Shared by every game impl: each game
// runs behind its own router, so sharing the seed never mixes their state.
bytes32 constant GAME_PROXY_STORAGE_SLOT = keccak256("game.proxy.storage");

struct GameProxyStorage {
    address implementation;
    address owner;
}
