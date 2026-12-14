// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// Every V2 impl reports which game it is and its release (SPEC §5.3). GameRouterV2
// refuses an implementation that does not answer, or that is a different game, so a
// router can never be pointed at an impl whose storage layout belongs to another game.
// Versions follow semver per game; the changelog is admin-ui/tools/releases.json.
interface IGameVersion {
    function version() external view returns (bytes32 game, uint16 major, uint16 minor, uint16 patch);
}

// Game ids returned by version(). Never change one: it is what keeps upgrades within a game.
library GameIds {
    bytes32 internal constant SCISSOR_STONE_PAPER = keccak256("game.scissor-stone-paper");
    bytes32 internal constant NINE_AND_HALF = keccak256("game.nine-and-half");
    bytes32 internal constant GUESS_COIN = keccak256("game.guess-coin");
    bytes32 internal constant LUCKY_NUMBER = keccak256("game.lucky-number");
    bytes32 internal constant SIC_BO = keccak256("game.sic-bo");
}
