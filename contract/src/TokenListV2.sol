// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

// On-chain token list (SPEC D19): every token ever passed to setTokenAllowed(token, true), in
// the order first allowed. Disallowing a token keeps it listed, so the owner still finds its
// liquidity and pending withdrawals; isTokenAllowed tells whether it is open now.
//
// Routers upgraded to this version start with an empty list. Calling setTokenAllowed(token,
// true) again for a token that is already allowed lists it (the admin page's "补登"), so the
// list catches up without changing any setting.

// Lives inside each game's own storage struct (in place of two __gap slots).
struct TokenList {
    address[] tokens;
    mapping(address => bool) listed;
}

abstract contract TokenListV2 {
    // The game's TokenList.
    function _tokenListStorage() internal view virtual returns (TokenList storage);

    function tokenList() external view returns (address[] memory) {
        return _tokenListStorage().tokens;
    }

    function _listToken(address token) internal {
        TokenList storage l = _tokenListStorage();
        if (!l.listed[token]) {
            l.listed[token] = true;
            l.tokens.push(token);
        }
    }
}
