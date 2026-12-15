import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createI18n } from 'vue-i18n';
import { ethers } from 'ethers';

function load(relative, dependencies) {
  const module = { exports: {} };
  const source = fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { module, exports: module.exports, require: name => dependencies[name] });
  return module.exports;
}
const messages = Object.fromEntries(['zh-cn', 'zh-tw', 'en-us'].map(locale => [locale,
  JSON.parse(fs.readFileSync(new URL(`../src/plugin/i18n/${locale}.json`, import.meta.url), 'utf8')),
]));
const missing = [];
const i18n = createI18n({ legacy: false, locale: 'zh-cn', fallbackLocale: 'en-us', messages, missing: (locale, key) => { missing.push({ locale, key }); } });
const { formatGameLabel, useGameLabel } = load('../src/composables/useGameLabel.ts', { 'vue-i18n': { useI18n: () => i18n.global } });
const { houseSelections } = load('../src/web3/houseGame/rules.ts', { ethers: { ethers } });

test('numbers, numeric strings and placeholders never enter the translation engine', () => {
  const translate = key => { throw new Error(`Unexpected numeric translation: ${key}`); };
  for (const value of [...Array.from({ length: 101 }, (_, n) => n), 0.5, -10, '0', '9', '18', '-10', '+10', '0.5', ' 18 ', '—', '']) {
    assert.equal(formatGameLabel(value, translate), String(value));
  }
});

test('all game selections and numeric sum options render in three languages without a missing key', () => {
  const { gameLabel } = useGameLabel();
  for (const locale of Object.keys(messages)) {
    i18n.global.locale.value = locale;
    for (const kind of ['lucky', 'dice', 'coin']) {
      for (const selection of houseSelections(kind)) {
        assert.equal(gameLabel(selection.label), typeof selection.label === 'number' ? String(selection.label) : messages[locale][selection.label]);
        if (kind === 'dice' && selection.kind === 9) assert.equal(gameLabel(selection.number), String(selection.number));
      }
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(houseSelections('lucky').slice(0, 10).every(option => typeof option.label === 'number'));
});

test('text labels keep translating when locale changes, and missing text is never silently swallowed', () => {
  const { gameLabel } = useGameLabel();
  for (const [locale, expected] of [['zh-cn', '红'], ['zh-tw', '紅'], ['en-us', 'Red']]) {
    i18n.global.locale.value = locale;
    assert.equal(gameLabel('红'), expected);
    assert.equal(gameLabel('和值18'), messages[locale]['和值18']);
    assert.equal(gameLabel(18), '18');
  }
  const marker = new Error('Missing text is still reported by the translator');
  assert.throws(() => formatGameLabel('missing-text-key', key => { assert.equal(key, 'missing-text-key'); throw marker; }), error => error === marker);
});
