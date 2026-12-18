/** 【补充说明】街机规则、语音状态机、盘面快照与积分比倍回归；pnpm test，无钱包或真实资产。 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import ts from 'typescript';
import * as vue from 'vue';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '..');
const storage = new Map();
const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
/** 在隔离上下文加载业务 TS，控制随机、语音、浏览器计时器和存储。 */
function load(relative, mocks = {}, globals = {}) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, { module, exports: module.exports, require: id => mocks[id] ?? require(id), crypto: webcrypto, localStorage, ...globals });
  return module.exports;
}
const programs = load('src/utils/arcadePrograms.ts');
const { ARCADE_PROGRAMS, FRUIT_TRAIN } = programs;
const odds = load('src/utils/fruitMachineOdds.ts');
const { FRUIT_ODDS } = odds;
const ruleMocks = { '@/utils/arcadePrograms': programs, '@/utils/fruitMachineOdds': odds };
const rules = load('src/utils/arcadeGames.ts', ruleMocks);
const { ARCADE_GAMES, ARCADE_LIMITS, FRUIT_LUCK_CHANCE_BPS, FRUIT_BONUS_CHANCES, FRUIT_LAYOUT_VERSION, drawArcadeOutcome, settleArcadeBets, settleArcadeDoubleUp, arcadeRecordPayout, arcadeCellPosition } = rules;
const plain = value => JSON.parse(JSON.stringify(value));
function rng(values) { let index = 0; return bound => { const value = values[index++] ?? 0; assert.ok(value >= 0 && value < bound); return value; }; }
function ticket(mode) { let total = 0; for (const [name, program] of Object.entries(ARCADE_PROGRAMS)) { if (name === mode) return total; total += program.weight; } throw Error(mode); }
function draw(mode, extra = []) { return drawArcadeOutcome('fruit', rng([0, 0, ticket(mode), ...extra])); }
function weightTicket(weights, index) { return weights.slice(0, index).reduce((sum, weight) => sum + weight, 0); }
function normalTicket(index) { return weightTicket(FRUIT_ODDS.normal, index); }

test('24-cell fruit perimeter matches the three-BAR machine with spaced apples and orange/mango corners', () => {
  const { cells } = ARCADE_GAMES.fruit;
  assert.equal(cells.length, 24);
  assert.deepEqual(plain(cells.flatMap((cell, index) => cell.symbol === 'luck' ? [index] : [])), [9, 21]);
  assert.deepEqual(plain(arcadeCellPosition(9, 7)), { gridRow: 4, gridColumn: 7 });
  assert.deepEqual(plain(arcadeCellPosition(21, 7)), { gridRow: 4, gridColumn: 1 });
  assert.equal(cells[3].symbol, 'bar'); assert.equal(cells[15].symbol, 'seven');
  // 实机照片固定顺序：防止再次将四角全放苹果、缺少第三个BAR或形成连续苹果。
  assert.deepEqual(plain(cells.map(cell => cell.symbol)), ['orange', 'bell', 'bar', 'bar', 'bar', 'apple', 'mango', 'watermelon', 'watermelon', 'luck', 'apple', 'orange', 'orange', 'bell', 'seven', 'seven', 'apple', 'mango', 'mango', 'star', 'star', 'luck', 'apple', 'bell']);
  assert.deepEqual(plain([0, 6, 12, 18].map(index => cells[index].symbol)), ['orange', 'mango', 'orange', 'mango']);
  assert.deepEqual(plain(cells.filter(cell => cell.symbol === 'bar').map(cell => [cell.multiplier, !!cell.small])), [[50, true], [100, false], [25, true]]);
  assert.ok(cells.every((cell, index) => cell.symbol !== 'apple' || cells[(index + 1) % cells.length].symbol !== 'apple'));
  for (const symbol of ARCADE_GAMES.fruit.symbols) {
    assert.equal(cells.filter(cell => cell.symbol === symbol.id && !cell.small).length, symbol.id === 'apple' ? 4 : ['orange', 'mango', 'bell'].includes(symbol.id) ? 2 : 1);
    assert.equal(cells.filter(cell => cell.symbol === symbol.id && cell.small).length, symbol.id === 'apple' ? 0 : symbol.id === 'bar' ? 2 : 1);
    assert.ok(cells.filter(cell => cell.symbol === symbol.id && !cell.small).every(cell => cell.multiplier === symbol.multiplier));
  }
  for (const definition of Object.values(ARCADE_GAMES)) {
    const positions = definition.cells.map((_, index) => arcadeCellPosition(index, definition.size));
    assert.equal(new Set(positions.map(p => `${p.gridRow}:${p.gridColumn}`)).size, positions.length);
    positions.forEach((p, index) => { const next = positions[(index + 1) % positions.length]; assert.equal(Math.abs(p.gridRow - next.gridRow) + Math.abs(p.gridColumn - next.gridColumn), 1); });
  }
  // 水果机页面用直式 5×9、起点往回挪一格：24 格都在外圈且互不重叠、相邻索引相邻；两格 LUCK 在左右栏正中，三格 BAR 在上排正中。
  const tall = cells.map((_, index) => arcadeCellPosition(index, 5, 9, -1));
  assert.equal(new Set(tall.map(p => `${p.gridRow}:${p.gridColumn}`)).size, 24);
  assert.ok(tall.every(p => p.gridRow === 1 || p.gridRow === 9 || p.gridColumn === 1 || p.gridColumn === 5));
  tall.forEach((p, index) => { const next = tall[(index + 1) % tall.length]; assert.equal(Math.abs(p.gridRow - next.gridRow) + Math.abs(p.gridColumn - next.gridColumn), 1); });
  assert.deepEqual(plain([tall[9], tall[21]]), [{ gridRow: 5, gridColumn: 5 }, { gridRow: 5, gridColumn: 1 }]);
  assert.deepEqual(plain([2, 3, 4].map(index => tall[index])), [{ gridRow: 1, gridColumn: 2 }, { gridRow: 1, gridColumn: 3 }, { gridRow: 1, gridColumn: 4 }]);
});

test('LUCK is exactly 30%; integer program tickets retain 40/40 with the approved rare-event weights', () => {
  const stops = { 9: 0, 21: 0 }, counts = {};
  for (let gate = 0; gate < 10000; gate++) {
    const outcome = drawArcadeOutcome('fruit', rng(gate < 3000 ? [gate, gate % 2, 0] : [gate, 0]));
    if (outcome.mode !== 'normal') stops[outcome.target]++;
  }
  assert.equal(FRUIT_LUCK_CHANCE_BPS, 3000); assert.deepEqual(stops, { 9: 1500, 21: 1500 });
  for (let roll = 0; roll < 1000; roll++) { const outcome = drawArcadeOutcome('fruit', rng([0, 0, roll])); counts[outcome.mode] = (counts[outcome.mode] || 0) + 1; }
  assert.deepEqual(counts, { train: 400, luckyLight: 400, smallFour: 112, bigFour: 20, bigThree: 20, smallThree: 20, scatter: 20, sixLuck: 1, fourSeas: 1, eightTreasures: 1, nineLamps: 1, smallSlam: 1, fortune: 1, lightning: 1, grandSlam: 1 });
  assert.equal(FRUIT_BONUS_CHANCES.train, 40); assert.equal(FRUIT_BONUS_CHANCES.smallFour, 11.2); assert.equal(FRUIT_BONUS_CHANCES.grandSlam, .1);
  assert.equal(Object.values(counts).reduce((a, b) => a + b), 1000);
  assert.equal(Object.keys(counts).length, 15);
});

test('all program patterns, matching payouts and lightning multiplier follow their descriptions', () => {
  const cells = ARCADE_GAMES.fruit.cells;
  const lengths = { smallFour: 4, bigFour: 4, bigThree: 3, smallThree: 3, scatter: 5, sixLuck: 6, fourSeas: 4, eightTreasures: 8, nineLamps: 9, smallSlam: 8, fortune: 8, lightning: 1, grandSlam: 22, luckyLight: 1, train: 3 };
  for (const mode of Object.keys(FRUIT_BONUS_CHANCES)) {
    const outcome = draw(mode);
    assert.equal(outcome.mode, mode); assert.equal(outcome.winners.length, lengths[mode]);
    assert.equal(new Set(outcome.winners).size, lengths[mode]);
    assert.ok(outcome.winners.every(index => cells[index].symbol !== 'luck'));
    const all = Object.fromEntries(ARCADE_GAMES.fruit.symbols.map(symbol => [symbol.id, 1]));
    const expected = outcome.winners.reduce((sum, index) => sum + cells[index].multiplier * (mode === 'lightning' ? 2 : 1), 0);
    assert.equal(settleArcadeBets('fruit', all, outcome, 1000).payout, expected);
  }
  assert.ok(draw('smallFour').winners.every(index => cells[index].small && cells[index].multiplier === 2 && cells[index].symbol !== 'bar'));
  assert.deepEqual(plain(draw('bigFour').winners), [5, 10, 16, 22]);
  assert.equal(settleArcadeBets('fruit', { apple: 1 }, draw('bigFour'), 1000).payout, 20);
  assert.equal(settleArcadeBets('fruit', { bar: 1 }, draw('smallSlam'), 1000).payout, 75);
  assert.deepEqual(plain(draw('bigThree').winners.map(index => cells[index].symbol)).sort(), ['seven', 'star', 'watermelon']);
  assert.deepEqual(plain(draw('smallThree').winners.map(index => cells[index].symbol)).sort(), ['bell', 'mango', 'orange']);
  assert.deepEqual(plain(draw('smallThree', [1, 1, 1]).winners), [12, 18, 13]);
  assert.equal(new Set(draw('eightTreasures').winners.map(index => cells[index].symbol)).size, 8);
  assert.equal(new Set(draw('fourSeas').winners.map(index => Math.floor(index / 6))).size, 4);
  for (let start = 0; start < 24; start++) {
    const outcome = draw('train', [weightTicket(FRUIT_ODDS.trainStarts, start)]);
    assert.equal(outcome.winners.length, 3);
    const expected = Array.from({ length: 24 }, (_, offset) => (start + offset) % 24).filter(index => ![9, 21].includes(index)).slice(0, 3);
    assert.deepEqual(plain(outcome.winners), expected);
    assert.equal(new Set(outcome.winners).size, 3);
    assert.ok(outcome.winners.every(index => cells[index].symbol !== 'luck'));
  }
  assert.notDeepEqual(plain(draw('train', [0]).winners), plain(draw('train', [weightTicket(FRUIT_ODDS.trainStarts, 12)]).winners));
});

test('MA68K linked BAR retains the first BAR and adds one opposite-size BAR without chaining', () => {
  for (const target of [2, 3, 4]) for (const choice of target === 3 ? [0, 1] : [0]) {
    const outcome = drawArcadeOutcome('fruit', rng([9999, normalTicket(target), choice]));
    assert.equal(outcome.mode, 'barShoot'); assert.equal(outcome.target, target);
    assert.deepEqual(plain(outcome.winners), [target, target === 3 ? [2, 4][choice] : 3]);
    assert.equal(settleArcadeBets('fruit', { bar: 1 }, outcome, 100).payout, target === 2 || target === 3 && choice === 0 ? 150 : 125);
    assert.equal(settleArcadeBets('fruit', { apple: 1 }, outcome, 100).payout, 0);
  }
  for (let index = 0; index < 24; index++) {
    const cell = ARCADE_GAMES.fruit.cells[index];
    if (['bar', 'luck'].includes(cell.symbol)) continue;
    const outcome = drawArcadeOutcome('fruit', rng([9999, normalTicket(index)]));
    assert.equal(outcome.target, index); assert.equal(outcome.mode, 'normal');
    assert.equal(settleArcadeBets('fruit', { [cell.symbol]: 1 }, outcome, 100).payout, cell.multiplier);
  }
});

test('animal probabilities and payout rules stay unchanged', () => {
  const counts = Object.fromEntries(ARCADE_GAMES.animal.symbols.map(symbol => [symbol.id, 0]));
  for (let value = 0; value < 12; value++) for (const copy of [0, 1]) {
    const outcome = drawArcadeOutcome('animal', rng([value, copy])); const cell = ARCADE_GAMES.animal.cells[outcome.target];
    counts[cell.symbol]++; assert.equal(settleArcadeBets('animal', { [cell.symbol]: 1 }, outcome, 100).payout, cell.multiplier);
  }
  assert.deepEqual(Object.values(counts), [4, 4, 4, 4, 2, 2, 2, 2]);
});

test('invalid or unaffordable slips never settle and one-point chips remain available', () => {
  assert.deepEqual(plain(ARCADE_LIMITS.chips), [1, 10, 50, 100]);
  for (const bets of [{}, { apple: -1 }, { apple: 1.2 }, { apple: NaN }, { apple: 501 }, { unknown: 1 }]) assert.throws(() => settleArcadeBets('fruit', bets, { target: 0, winners: [0], mode: 'normal' }, 10000));
  assert.throws(() => settleArcadeBets('fruit', { apple: 2 }, { target: 0, winners: [0], mode: 'normal' }, 1));
  assert.throws(() => settleArcadeBets('fruit', { apple: 1 }, { target: 0, winners: [0, 0], mode: 'normal' }, 100));
  assert.throws(() => settleArcadeBets('fruit', { apple: 1 }, { target: 0, winners: [0], mode: 'normal', multiplier: 100 }, 100));
});

test('old layouts keep their original symbols and payout snapshots without remapping to the new board', () => {
  const common = { at: 1, bets: { bar: 1, seven: 1 }, stake: 2, mode: 'normal' };
  storage.set('arcade:fruit:history', JSON.stringify([
    { ...common, id: 'v1bar', target: 16, winners: [16], payout: 100 },
    { ...common, id: 'v2seven', target: 16, winners: [16], payout: 40, layoutVersion: 2 },
    { ...common, id: 'v3seven', target: 15, winners: [15], payout: 40, layoutVersion: 3 },
    { ...common, id: 'v3bar50', target: 4, winners: [4], payout: 50, layoutVersion: 3 },
    { ...common, id: 'v4bar25', target: 4, winners: [4], payout: 25, layoutVersion: FRUIT_LAYOUT_VERSION },
  ]));
  const rows = rules.readArcadeHistory('fruit');
  assert.deepEqual(plain(rows.map(row => [row.id, row.cells[row.target].symbol, row.cells[row.target].multiplier, row.payout])), [['v1bar', 'bar', 100, 100], ['v2seven', 'seven', 40, 40], ['v3seven', 'seven', 40, 40], ['v3bar50', 'bar', 50, 50], ['v4bar25', 'bar', 25, 25]]);
  assert.equal(rows[2].cells[0].symbol, 'apple'); assert.equal(rows[4].cells[0].symbol, 'orange');
  storage.set('arcade:fruit:history', JSON.stringify(rows)); assert.deepEqual(plain(rules.readArcadeHistory('fruit')), plain(rows)); storage.clear();
});

test('malformed board snapshots and impossible double-up ledgers are ignored on restore', () => {
  const row = { id: 'bad', at: 1, bets: { apple: 1 }, stake: 1, payout: 5, target: 0, winners: [0], mode: 'normal' };
  storage.set('arcade:fruit:history', JSON.stringify([
    { ...row, cells: [] }, { ...row, doubleUps: 'invalid' },
    { ...row, doubleUps: [{ pick: 'big', roll: 12, stake: 100, payout: 200 }] },
    { ...row, doubleUps: [{ pick: 'big', roll: 1, stake: 5, payout: 10 }] },
  ]));
  assert.equal(rules.readArcadeHistory('fruit').length, 0); storage.clear();
});

test('random integer generation rejects biased tail values', () => {
  const values = [0xffffffff, 7];
  const isolated = load('src/utils/arcadeGames.ts', ruleMocks, { crypto: { getRandomValues(words) { words[0] = values.shift(); } } });
  assert.equal(isolated.arcadeRandomInt(10), 7); assert.equal(values.length, 0);
});

/** 使用真实 Vue refs 和可手动结束的语音回调，检测先播报后跑灯的顺序与离页取消。 */
function harness({ balance = 1000, reduced = false, outcome = { target: 5, winners: [5], mode: 'normal' }, deferredVoice = false, roll = 12 } = {}) {
  const points = vue.reactive({ points: balance, updates: 0, set_item(_, amount) { this.points = amount; this.updates++; } });
  const sound = vue.reactive({ muted: false, effects: true, backgroundMusic: true, set_item(key, value) { this[key] = value; }, update_item(values) { Object.assign(this, values); } });
  const timers = new Map(); let nextId = 0, cleanup, voiceDone;
  const calls = { disposed: false, finish: 0, draws: 0, previews: [], announcements: [], bonuses: [], ticks: 0, trainTicks: [] };
  const instance = load('src/composables/useArcadeGame.ts', {
    vue: { ...vue, watch: () => {}, onBeforeUnmount: callback => { cleanup = callback; } },
    '@/store': { useSimulationPointsStore: () => points, useSoundStore: () => sound },
    '@/utils/arcadePrograms': programs,
    '@/utils/arcadeGames': { ...rules, readArcadeHistory: () => [], drawArcadeOutcome: () => { calls.draws++; return outcome; }, arcadeRandomInt: () => roll - 1 },
    '@/utils/arcadeAudio': { createArcadeAudio: () => ({ unlock() {}, sync() {}, start() {}, coin() {}, tick() { calls.ticks++; }, trainTick(index, progress) { calls.trainTicks.push([index, progress]); }, stopLamp() {}, bonus(mode) { calls.bonuses.push(mode); }, bonusStep() {}, announce(mode, done) { calls.announcements.push(mode); voiceDone = done; if (!deferredVoice) done(); }, preview(name) { calls.previews.push(name); }, finish() { calls.finish++; }, dispose() { calls.disposed = true; } }) },
  }, { window: { matchMedia: () => ({ matches: reduced }), setTimeout: callback => { timers.set(++nextId, callback); return nextId; }, clearTimeout: id => timers.delete(id) } }).useArcadeGame('fruit');
  return { instance, points, calls, timers, voiceDone: () => voiceDone?.(), cleanup: () => cleanup(), flush: () => {
    let count = 0; while (timers.size) { assert.ok(++count < 10000); const [id, callback] = timers.entries().next().value; timers.delete(id); callback(); }
  } };
}

test('LUCK announces once and waits for the voice before any bonus movement or reveal', () => {
  const h = harness({ outcome: draw('train'), deferredVoice: true });
  h.instance.addBet('apple'); h.instance.start(); h.flush();
  assert.equal(h.instance.phase.value, 'announcing'); assert.equal(h.instance.activeCell.value, 9); assert.equal(h.instance.litCells.value.length, 0);
  assert.equal(h.instance.movingCells.value.length, 0); assert.equal(h.calls.trainTicks.length, 0);
  const ticks = h.calls.ticks; h.flush(); assert.equal(h.calls.ticks, ticks); assert.equal(h.calls.finish, 0);
  assert.deepEqual(h.calls.announcements, ['train']); h.voiceDone(); h.flush();
  assert.equal(h.instance.phase.value, 'done'); assert.equal(h.calls.finish, 1); assert.equal(h.points.updates, 1);
  h.cleanup();
});

test('completed rounds wait for another manual start, including LUCK programs', () => {
  for (const reduced of [false, true]) for (const outcome of [{ target: 5, winners: [5], mode: 'normal' }, draw('train'), draw('grandSlam')]) {
    const h = harness({ reduced, outcome }); h.instance.addBet('apple'); h.instance.start(); h.instance.start(); h.flush();
    assert.equal(h.calls.draws, 1); assert.equal(h.calls.finish, 1); assert.equal(h.points.updates, 1);
    assert.equal(h.instance.spinning.value, false); assert.equal(h.timers.size, 0); assert.equal(h.instance.canStart.value, true);
    const balance = h.points.points; h.flush(); assert.equal(h.points.points, balance); assert.equal(h.calls.draws, 1);
    h.instance.start(); h.flush();
    assert.equal(h.calls.draws, 2); assert.equal(h.calls.finish, 2); assert.equal(h.points.updates, 2); h.cleanup();
  }
});

test('play again uses current bets, or restores the last slip when cleared, and rapid clicks start only one round', () => {
  const h = harness({ reduced: true }); h.instance.addBet('apple'); h.instance.start(); h.flush();
  h.instance.clearBets(); assert.equal(h.instance.replayStake.value, 1);
  h.instance.playAgain(); h.instance.playAgain(); h.flush();
  assert.equal(h.calls.draws, 2); assert.equal(h.points.updates, 2); assert.equal(h.points.points, 1008);
  assert.deepEqual(plain(h.instance.lastResult.value.bets), { apple: 1 });
  h.instance.clearBets(); h.instance.addBet('orange'); h.instance.playAgain(); h.flush();
  assert.equal(h.points.points, 1007); assert.deepEqual(plain(h.instance.lastResult.value.bets), { orange: 1 });
  const balance = h.points.points; h.flush(); assert.equal(h.calls.draws, 3); assert.equal(h.points.points, balance);
  h.cleanup(); h.instance.playAgain(); assert.equal(h.calls.draws, 3);
});

test('play again cannot charge or draw when the current or restored slip exceeds the balance', () => {
  const h = harness({ reduced: true, balance: 1 }); h.instance.addBet('bar'); h.instance.start(); h.flush();
  assert.equal(h.points.points, 0);
  h.instance.playAgain(); assert.equal(h.instance.error.value, '当前积分不足');
  h.instance.clearBets(); assert.equal(h.instance.replayStake.value, 1); h.instance.playAgain();
  assert.equal(h.instance.error.value, '当前积分不足'); assert.equal(h.calls.draws, 1); assert.equal(h.points.updates, 1);
  h.cleanup();
});

test('train moves as a full light group, stops on the drawn result and never awards passed cells', () => {
  const outcome = draw('train', [weightTicket(FRUIT_ODDS.trainStarts, 20)]), h = harness({ outcome, deferredVoice: true });
  h.instance.addBet('bar'); h.instance.start(); h.flush();
  const paidBalance = h.points.points;
  h.voiceDone();
  assert.equal(h.instance.movingCells.value.length, 0);
  let frames = 0;
  while (h.timers.size) {
    const [id, callback] = h.timers.entries().next().value; h.timers.delete(id); callback();
    if (h.instance.movingCells.value.length) {
      const moving = plain(h.instance.movingCells.value);
      assert.equal(moving.length, 3); assert.equal(new Set(moving).size, 3);
      assert.ok(moving.every(index => ![9, 21].includes(index)));
      assert.ok(moving.includes(h.instance.activeCell.value));
      assert.equal(h.instance.litCells.value.length, 0); frames++;
    }
    assert.equal(h.points.points, paidBalance); assert.equal(h.points.updates, 1);
  }
  assert.ok(frames >= 48); assert.equal(h.calls.trainTicks.length, frames + 1);
  assert.equal(h.calls.finish, 1); assert.deepEqual(plain(h.instance.litCells.value), plain(outcome.winners));
  assert.equal(h.instance.movingCells.value.length, 0); h.cleanup();
});

test('every bonus has a finite animation and settles once in normal and reduced-motion modes', () => {
  for (const reduced of [false, true]) for (const mode of Object.keys(FRUIT_BONUS_CHANCES)) {
    const outcome = draw(mode), h = harness({ reduced, outcome });
    h.instance.addBet('apple'); h.instance.start(); h.instance.start(); h.flush();
    assert.equal(h.instance.lastResult.value.mode, mode); assert.equal(h.instance.litCells.value.length, outcome.winners.length);
    assert.equal(h.calls.finish, 1); assert.equal(h.points.updates, 1); assert.equal(h.instance.spinning.value, false);
    assert.deepEqual(h.calls.announcements, [mode]); assert.equal(h.instance.lastResult.value.layoutVersion, FRUIT_LAYOUT_VERSION);
    assert.equal(h.instance.lastResult.value.oddsVersion, rules.FRUIT_ODDS_VERSION);
    assert.equal(h.instance.lastResult.value.cells.length, 24); h.cleanup();
  }
});

test('leaving during announcement cancels UI work but preserves the already-settled reward', () => {
  const h = harness({ outcome: draw('grandSlam'), deferredVoice: true });
  h.instance.addBet('bar'); h.instance.start(); h.flush(); const balance = h.points.points;
  h.cleanup(); h.voiceDone(); h.flush(); assert.equal(h.calls.finish, 0); assert.equal(h.calls.disposed, true); assert.equal(h.points.points, balance);
});

test('one-point play, preview and free refills do not create phantom payments', () => {
  const h = harness({ balance: 1 }); h.instance.refillPoints(); assert.equal(h.points.updates, 0);
  for (const mode of Object.keys(ARCADE_PROGRAMS)) h.instance.previewSound(mode);
  assert.equal(h.points.updates, 0); assert.equal(h.instance.history.value.length, 0);
  h.instance.addBet('apple'); assert.equal(h.instance.total.value, 1); h.instance.start(); h.flush(); assert.equal(h.points.points, 5);
  h.cleanup(); const empty = harness({ balance: 0 }); empty.instance.refillPoints(); empty.instance.refillPoints(); assert.equal(empty.points.points, 1000); assert.equal(empty.points.updates, 1); empty.cleanup();
});

test('doubling is 50/50, risk is deducted once, capped at three attempts and collect never pays twice', () => {
  for (let roll = 1; roll <= 12; roll++) assert.equal(settleArcadeDoubleUp(5, 'big', roll, 100).payout, roll >= 7 ? 10 : 0);
  const h = harness(); h.instance.addBet('apple'); h.instance.start(); h.flush(); assert.equal(h.points.points, 1004);
  for (const amount of [10, 20, 40]) { h.instance.doubleUp('big'); h.flush(); assert.equal(arcadeRecordPayout(h.instance.lastResult.value), amount); }
  assert.equal(h.points.points, 1039); const updates = h.points.updates; h.instance.doubleUp('big'); h.instance.collect(); assert.equal(h.points.updates, updates); h.cleanup();
  const lost = harness({ roll: 1 }); lost.instance.addBet('apple'); lost.instance.start(); lost.flush(); lost.instance.doubleUp('big'); lost.flush(); assert.equal(lost.points.points, 999); assert.equal(lost.instance.doubleUpStake.value, 0); lost.cleanup();
});

/** 【补充说明】声源计数配合虚拟时钟，检测结算/试听后是否再次自动排入声音，而非只检查 finish 调用次数。 */
function audioHarness() {
  const settings = { muted: false, effects: true, backgroundMusic: true, mode: 'default2' };
  const intervals = new Map();
  const voices = [];
  let intervalId = 0;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect(target) { return target; }, disconnect() {}, gain: param(), frequency: param(), Q: param(), threshold: param(), knee: param(), ratio: param() });
  const context = {
    currentTime: 0, sampleRate: 64, state: 'running', destination: node(),
    createGain: node, createBiquadFilter: node, createDynamicsCompressor: node,
    createBuffer: () => ({ getChannelData: () => new Float32Array(64) }),
    close: () => Promise.resolve(),
  };
  const source = () => {
    const voice = { ...node(), startAt: null, stopAt: null, start(at) { this.startAt = at; }, stop(at = context.currentTime) { this.stopAt = at; } };
    voices.push(voice);
    return voice;
  };
  context.createOscillator = source;
  context.createBufferSource = source;
  const audio = load('src/utils/arcadeAudio.ts', { '@/utils/arcadePrograms': programs, '@/utils/arcadeAnnouncer': { createArcadeAnnouncer: () => ({ announce(mode, done) { done(); }, preload() {}, skip() {}, cancel() {} }) } }, {
    document: { hidden: false },
    window: {
      AudioContext: function () { return context; },
      setInterval(callback, delay) { intervals.set(++intervalId, { callback, delay, next: delay }); return intervalId; },
      clearInterval(id) { intervals.delete(id); },
    },
  }).createArcadeAudio(() => settings);
  return { audio, voices, settings, intervals, advance(seconds) {
    const until = context.currentTime * 1000 + seconds * 1000;
    for (let at = context.currentTime * 1000 + 100; at <= until; at += 100) {
      context.currentTime = at / 1000;
      for (const interval of intervals.values()) {
        if (interval.next <= at) { interval.next += interval.delay; interval.callback(); }
      }
    }
    context.currentTime = until / 1000;
  } };
}


test('every sound preview and settlement ends in silence without idle loops, even after settings sync', () => {
  for (const name of ['coin', 'running', 'payout', ...Object.keys(ARCADE_PROGRAMS)]) {
    const h = audioHarness(); h.audio.preview(name); const count = h.voices.length; assert.ok(count > 0);
    assert.ok(h.voices.every(voice => Number.isFinite(voice.stopAt) && voice.stopAt < 5)); h.advance(30); h.audio.sync(); h.advance(10);
    assert.equal(h.voices.length, count); h.settings.muted = true; h.audio.sync(); h.audio.coin(); assert.equal(h.voices.length, count); h.audio.dispose();
  }
});

test('train plays two bounded whistles before movement, and wheel sounds only follow explicit steps', () => {
  const h = audioHarness(); h.audio.unlock(); h.audio.bonus('train');
  assert.equal(h.voices.filter(voice => voice.startAt === 0).length, 3);
  assert.equal(h.voices.filter(voice => voice.startAt === .34).length, 3);
  assert.ok(h.voices.every(voice => voice.stopAt * 1000 < FRUIT_TRAIN.introMs));
  const whistles = h.voices.length; h.advance(2); assert.equal(h.voices.length, whistles);
  h.audio.trainTick(1, 0); assert.equal(h.voices.length, whistles + 3);
  const moving = h.voices.length; h.advance(30); h.audio.sync(); assert.equal(h.voices.length, moving);
  h.audio.dispose();
});

/** 测试随包语音的自然结束、静音、超时和取消，不调用真实浏览器或网络。 */
function announcerHarness() {
  const timers = new Map(), sources = []; let id = 0;
  const settings = { muted: false, effects: true };
  const context = { decodeAudioData: () => Promise.resolve({ duration: 1 }), createBufferSource() { const source = { connect() {}, disconnect() {}, stop() {}, start() { this.started = true; } }; sources.push(source); return source; } };
  const api = load('src/utils/arcadeAnnouncer.ts', { '@/utils/loadResource': { loadWav: name => name }, '@/utils/arcadePrograms': { ARCADE_PROGRAMS } }, {
    fetch: () => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(1)) }),
    window: { setTimeout(callback) { timers.set(++id, callback); return id; }, clearTimeout(key) { timers.delete(key); } },
  }).createArcadeAnnouncer(() => context, () => ({}), () => settings);
  return { api, sources, settings, timers };
}

test('packaged voice finishes once before continuing; mute, timeout and cancel cannot replay a stale callback', async () => {
  const h = announcerHarness(); let done = 0;
  h.api.announce('train', () => done++); await new Promise(setImmediate);
  assert.equal(done, 0); assert.equal(h.sources.length, 1); assert.equal(h.sources[0].loop, false);
  h.sources[0].onended(); assert.equal(done, 1); assert.equal(h.timers.size, 0);
  h.api.announce('nineLamps', () => done++); h.api.skip(); await new Promise(setImmediate); assert.equal(done, 2); assert.equal(h.sources.length, 1);
  h.api.announce('scatter', () => done++); h.api.cancel(); await new Promise(setImmediate); assert.equal(done, 2);
  h.settings.muted = true; h.api.announce('train', () => done++); assert.equal(done, 3); assert.equal(h.sources.length, 1);
  h.settings.muted = false; h.api.announce('grandSlam', () => done++); [...h.timers.values()][0](); await new Promise(setImmediate); assert.equal(done, 4); assert.equal(h.sources.length, 1);
});
