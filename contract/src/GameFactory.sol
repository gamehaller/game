// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {GameRouterV2} from "./GameRouterV2.sol";
import {IGameVersion, GameIds} from "./IGameVersion.sol";
import {PAI_GOW_GAME_ID} from "./pai-gow/IPaiGowV2.sol";

// Game impls expose initialize() through the router's fallback; GameRouterV2 itself
// does not declare it.
interface IGameInitializable {
    function initialize() external;
}

// One-transaction deployment of a V2 game for an external operator (SPEC §5.1):
// new router -> initialize -> operator's setup calls -> hand ownership to the caller.
// The impl is a parameter, so the factory is independent of game versions: a new release
// only needs its impl deployed, and one factory per chain serves every version. The
// factory only checks that the impl reports (version()) the game of `kind`; which impl
// versions to trust is the operator's call (the deploy and admin pages only offer impls
// whose code equals their bundled releases). No admin key and no state.
contract GameFactory {
    enum GameKind {
        ScissorStonePaper,
        NineAndHalf,
        GuessCoin,
        LuckyNumber,
        SicBo,
        Blackjack,
        PaiGow,
        FruitMachine,
        ZhaJinHua,
        Niuniu
    }

    // One call on the freshly deployed router, sent with `value` native coin.
    struct Call {
        bytes data;
        uint256 value;
    }

    // Events
    event GameDeployed(GameKind indexed kind, address indexed router, address indexed owner, address implementation);

    // Errors
    error InvalidImplementation();
    error InvalidValue();

    // GAME_ID of the impls that keep their id out of GameIds, so the five first released
    // impls' sources (and bytecode) stay unchanged.
    bytes32 private constant BLACKJACK = keccak256("game.blackjack");
    bytes32 private constant FRUIT_MACHINE = keccak256("game.fruit-machine");
    bytes32 private constant ZHA_JIN_HUA = keccak256("game.zha-jin-hua");
    bytes32 private constant NIUNIU = keccak256("game.niuniu");

    // gameId - the version() game id an impl for `kind` must report
    function gameId(GameKind kind) public pure returns (bytes32) {
        if (kind == GameKind.ScissorStonePaper) return GameIds.SCISSOR_STONE_PAPER;
        if (kind == GameKind.NineAndHalf) return GameIds.NINE_AND_HALF;
        if (kind == GameKind.GuessCoin) return GameIds.GUESS_COIN;
        if (kind == GameKind.LuckyNumber) return GameIds.LUCKY_NUMBER;
        if (kind == GameKind.SicBo) return GameIds.SIC_BO;
        if (kind == GameKind.Blackjack) return BLACKJACK;
        if (kind == GameKind.PaiGow) return PAI_GOW_GAME_ID;
        if (kind == GameKind.FruitMachine) return FRUIT_MACHINE;
        if (kind == GameKind.ZhaJinHua) return ZHA_JIN_HUA;
        return NIUNIU;
    }

    // deploy - deploy a router in front of `impl`, initialize and configure it, then make
    // the caller its owner. initialize() has no access control, so all of this must happen
    // in one transaction or someone could initialize the router first. setup only ever
    // targets the new router (whose owner is this factory until the last step), so arbitrary
    // calldata is safe. sum(setup[i].value) must equal msg.value; any failing step reverts
    // the whole deployment with that step's revert data.
    function deploy(GameKind kind, address impl, Call[] calldata setup) external payable returns (address router) {
        uint256 total;
        for (uint256 i = 0; i < setup.length; i++) {
            total += setup[i].value;
        }
        if (total != msg.value) revert InvalidValue();

        // The router's constructor also requires code and a non-zero game id; the kind
        // must match too, so GameDeployed(kind) can be trusted by whoever lists games.
        if (impl.code.length == 0) revert InvalidImplementation();
        try IGameVersion(impl).version() returns (bytes32 game, uint16, uint16, uint16) {
            if (game != gameId(kind)) revert InvalidImplementation();
        } catch {
            revert InvalidImplementation();
        }

        GameRouterV2 r = new GameRouterV2(impl, address(this));
        router = address(r);

        IGameInitializable(router).initialize();

        for (uint256 i = 0; i < setup.length; i++) {
            (bool ok, bytes memory ret) = router.call{value: setup[i].value}(setup[i].data);
            if (!ok) {
                assembly {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }

        r.transferOwnership(msg.sender);

        emit GameDeployed(kind, router, msg.sender, impl);
    }
}
