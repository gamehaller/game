import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';
import { ethers } from 'ethers';

const account = '0x1111111111111111111111111111111111111111';
const token = ethers.constants.AddressZero;
const bet = (overrides = {}) => ({ id: '1', roundId: '100', player: account, token, amount: '100', payout: '200', outcome: 0, ...overrides });
const round = (id = '100', status = 1) => ({ id, status, betDeadline: 100, revealTime: 110 });
const source = fs.readFileSync(new URL('../src/composables/useHouseGameAudio.ts', import.meta.url), 'utf8');

function harness({ kind = 'lucky', bets = [bet()], current = round(), displayed = round('99', 2) } = {}) {
  const settings = vue.reactive({ muted: false, effects: true, backgroundMusic: true, mode: 'default2' });
  const soundStore = { get $state() { return settings; }, get muted() { return settings.muted; }, get effects() { return settings.effects; }, set_item(key, value) { settings[key] = value; } };
  const events = [], cleanup = [];
  const document = { hidden: false };
  const game = vue.reactive({ account, now: 90, remaining: 10, moreCalls: 0,
    state: { kind, round: current, bets, token, betTotal: String(bets.length), loadingMore: false, loading: false, error: '', paused: false },
    more() { this.moreCalls++; this.state.loadingMore = true; return Promise.resolve(); },
  });
  const draw = { displayedRound: vue.ref(displayed), drawing: vue.ref(false), revealing: vue.ref(false) };
  const mocks = {
    vue: { ...vue, onMounted: callback => callback(), onBeforeUnmount: callback => cleanup.push(callback) },
    ethers: { ethers },
    '@/store': { useSoundStore: () => soundStore },
    '@/utils': {
      GAME_AUDIO_URLS: ['preload'], GAME_AUDIO_UNLOCK_URL: 'unlock', loadMp3: name => name,
      createGameAudioController(options) {
        const enabled = () => !settings.muted && settings.effects;
        return {
          preloadAudio() {}, ensureAudio() { events.push(['ensure']); },
          unlockAudio(urls, silent) { events.push(['unlock', silent]); return Promise.resolve(true); },
          primeEffect() { events.push(['prime']); },
          stopTransientAudio() { events.push(['stop-transient']); }, stopAudio() { events.push(['stop']); }, syncSettings() {},
          playEffect(url) { if (enabled()) events.push(['effect', url]); },
          playCountdownSound(seconds) { if (enabled()) events.push(['countdown', seconds]); },
          playStageSound(stage) { if (enabled()) events.push([stage, options.getComparison(), options.outcomeAudio(settings.mode, options.getComparison())]); },
        };
      },
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require(name) { assert.ok(name in mocks, name); return mocks[name]; }, document });
  const scope = vue.effectScope();
  const audio = scope.run(() => module.exports.useHouseGameAudio(game, draw));
  return { game, draw, audio, events, settings, document,
    sounds: stage => events.filter(event => event[0] === stage),
    close() { cleanup.forEach(callback => callback()); scope.stop(); },
  };
}

async function settle(h, bets) {
  h.draw.drawing.value = true;
  h.game.state.round = round('101');
  h.game.state.bets = bets;
  h.game.state.betTotal = String(bets.length);
  await vue.nextTick();
  h.draw.displayedRound.value = round('100', 2);
  h.draw.drawing.value = false;
  h.draw.revealing.value = true;
  await vue.nextTick();
  assert.equal(h.sounds('settlement').length, 0, 'settlement waits for the reveal animation');
  h.draw.revealing.value = false;
  await vue.nextTick();
}

test('prepares silently in the gesture and plays the chip sound only on accepted bets', () => {
  const h = harness(); h.audio.prepareAudio();
  assert.deepEqual(h.sounds('unlock'), [['unlock', true]]);
  assert.equal(h.sounds('effect').length, 0);
  h.audio.betAccepted('100', account);
  assert.deepEqual(h.sounds('effect'), [['effect', 'pokerchips_bet']]);
  h.game.account = 'another-account'; h.audio.betAccepted('100', account);
  assert.equal(h.sounds('effect').length, 1); h.close();
  h.audio.betAccepted('100', 'another-account');
  assert.equal(h.sounds('effect').length, 1);
});

test('last five seconds tick once per second and deadline, without repeating after clock correction', async () => {
  const h = harness(); h.audio.prepareAudio();
  for (const seconds of [6, 5, 4, 5, 4, 3, 2, 1]) { h.game.remaining = seconds; await vue.nextTick(); }
  assert.deepEqual(h.sounds('countdown').map(event => event[1]), [5, 4, 3, 2, 1]);
  h.game.now = 105; h.game.remaining = 5; await vue.nextTick();
  assert.deepEqual(h.sounds('countdown').at(-1), ['countdown', 5]);
  h.game.state.round.status = 3; h.game.remaining = 4; await vue.nextTick();
  assert.equal(h.sounds('countdown').length, 6); h.close();
});

test('settlement uses the whole same-token net, including losing picks with projected payouts', async () => {
  for (const [bets, comparison, url] of [
    [[bet({ outcome: 1 })], 1, 'success_02'],
    [[bet({ outcome: 2, payout: '100000' })], -1, 'failure_01'],
    [[bet({ outcome: 1, payout: '150' }), bet({ id: '2', outcome: 2, payout: '900' })], -1, 'failure_01'],
    [[bet({ outcome: 1 }), bet({ id: '2', outcome: 2 })], 0, undefined],
    [[bet({ outcome: 1 }), bet({ id: '2', token: 'OTHER', outcome: 2, amount: '999999' })], 1, 'success_02'],
  ]) {
    const h = harness(); h.audio.prepareAudio(); await settle(h, bets);
    assert.deepEqual(h.sounds('settlement'), [['settlement', comparison, url]]);
    h.game.state.bets = [...h.game.state.bets]; await vue.nextTick();
    assert.equal(h.sounds('settlement').length, 1, 'polling cannot replay the result'); h.close();
  }
});

test('late bet outcomes wait for confirmation; incomplete pages fetch before comparing the net', async () => {
  const h = harness(); h.audio.prepareAudio(); await settle(h, [bet()]);
  assert.equal(h.sounds('settlement').length, 0);
  h.game.state.betTotal = '2'; h.game.state.bets[0].outcome = 1; await vue.nextTick();
  assert.equal(h.game.moreCalls, 1); assert.equal(h.sounds('settlement').length, 0);
  h.game.state.bets.push(bet({ id: '2', amount: '300', outcome: 2 })); h.game.state.loadingMore = false; await vue.nextTick();
  assert.deepEqual(h.sounds('settlement'), [['settlement', -1, 'failure_01']]); h.close();
});

test('history, spectators, refunds and hidden pages do not announce a win or loss', async () => {
  const history = harness({ current: round('101'), displayed: round('100', 2), bets: [bet({ outcome: 1 })] });
  history.audio.prepareAudio(); history.game.state.bets = [...history.game.state.bets]; await vue.nextTick();
  assert.equal(history.sounds('settlement').length, 0); history.close();
  for (const bets of [[], [bet({ outcome: 3 })], [bet({ player: 'someone-else', outcome: 1 })]]) {
    const h = harness(); h.audio.prepareAudio(); await settle(h, bets);
    assert.equal(h.sounds('settlement').length, 0); h.close();
  }
  const hidden = harness(); hidden.audio.prepareAudio(); hidden.document.hidden = true;
  await settle(hidden, [bet({ outcome: 1 })]); assert.equal(hidden.sounds('settlement').length, 0); hidden.close();
});

test('mute and effects settings suppress new sounds; unmount stops playback and watchers', async () => {
  for (const setting of ['muted', 'effects']) {
    const h = harness(); h.audio.prepareAudio(); h.settings[setting] = setting === 'muted'; await vue.nextTick();
    h.audio.betAccepted('100', account); h.game.remaining = 3; await vue.nextTick();
    await settle(h, [bet({ outcome: 1 })]);
    assert.equal(h.sounds('effect').length + h.sounds('countdown').length + h.sounds('settlement').length, 0);
    assert.ok(h.sounds('stop-transient').length); h.close();
    assert.equal(h.sounds('stop').length, 1); h.game.remaining = 2; await vue.nextTick();
    assert.equal(h.sounds('countdown').length, 0);
  }
});

test('the real audio controller unlocks silently once, and stops independent effects on mute or exit', async () => {
  const media = [];
  class FakeAudio {
    constructor() { this.volume = 1; this.currentTime = 0; this.paused = true; media.push(this); this.plays = []; }
    load() {}
    play() { this.paused = false; this.plays.push(this.volume); return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const module = { exports: {} };
  const audioSource = fs.readFileSync(new URL('../src/utils/gameAudio.ts', import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(audioSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, Audio: FakeAudio, window: {} });
  const shared = new FakeAudio();
  module.exports.setGameAudioElement(shared);
  const settings = { muted: false, effects: true, backgroundMusic: false, mode: 'default2' };
  const audio = module.exports.createGameAudioController({ getSettings: () => settings, getComparison: () => 1, speechLines: () => ({}) });
  await Promise.all([audio.unlockAudio(['unlock'], true), audio.unlockAudio(['unlock'], true)]);
  assert.deepEqual(shared.plays, [0]); assert.equal(shared.volume, 1); assert.equal(shared.paused, true);
  audio.playEffect('bet', 0.85);
  const effect = media.find(item => item.src === 'bet'); assert.equal(effect.paused, false);
  settings.muted = true; audio.syncSettings(); assert.equal(effect.paused, true);
  settings.muted = false; audio.playEffect('bet', 0.85); assert.equal(effect.paused, false);
  audio.stopAudio(); assert.equal(effect.paused, true);
});

for (const kind of ['dice', 'coin']) {
  test(`${kind}: accepted bet, countdown and net win/loss sounds follow the same lifecycle`, async () => {
    for (const [bets, result] of [
      [[bet({ outcome: 1 })], 1],
      [[bet({ outcome: 2 })], -1],
      [[bet({ outcome: 1 }), bet({ id: '2', outcome: 2, amount: '200' })], -1],
      [[bet({ outcome: 1 }), bet({ id: '2', outcome: 2 })], 0],
    ]) {
      const h = harness({ kind }); h.audio.prepareAudio();
      assert.equal(h.sounds('effect').length, 0, 'selection and cancelled submission do not sound successful');
      h.audio.betAccepted('100', account);
      assert.deepEqual(h.sounds('effect'), [['effect', 'pokerchips_bet']]);
      for (const seconds of [5, 4, 3, 2, 1]) { h.game.remaining = seconds; await vue.nextTick(); }
      assert.deepEqual(h.sounds('countdown').map(event => event[1]), [5, 4, 3, 2, 1]);
      await settle(h, bets);
      assert.equal(h.sounds('reveal').length, 1);
      assert.equal(h.sounds('settlement')[0][1], result);
      h.game.state.bets = [...h.game.state.bets]; await vue.nextTick();
      assert.equal(h.sounds('settlement').length, 1);
      h.close(); assert.equal(h.sounds('stop').length, 1);
    }
  });

  test(`${kind}: mute suppresses bet, countdown and settlement sounds`, async () => {
    const h = harness({ kind }); h.audio.prepareAudio(); h.audio.toggleMute(); await vue.nextTick();
    h.audio.betAccepted('100', account); h.game.remaining = 1; await vue.nextTick();
    await settle(h, [bet({ outcome: 1 })]);
    assert.equal(h.sounds('effect').length + h.sounds('countdown').length + h.sounds('reveal').length + h.sounds('settlement').length, 0);
    h.close();
  });
}
