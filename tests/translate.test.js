import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { TranslationMismatch, prepareTranslation } from '../src/translate.js';

const bundle = Buffer.from('const english = "Open";\nconst row = {text:"Conversations"};\nconst menu = [["Provide Feedback","Give Feedback"]];\nconst label = "Open";');
const profile = {
  sha256: createHash('sha256').update(bundle).digest('hex'),
  navigation: {
    anchor: 'Give Feedback',
    key: 'feedback',
    offset: bundle.indexOf('"Give Feedback"'),
    labels: { General: 'general' },
  },
  strings: [
    { key: 'open', source: 'Open', offsets: [bundle.lastIndexOf('"Open"')] },
    { key: 'conversations', source: 'Conversations', offsets: [bundle.indexOf('"Conversations"')], addLabel: true },
  ],
};
const translations = {
  feedback: '意见反馈',
  general: '常规',
  open: '打开',
  conversations: '会话',
};

function translate(input, adaptation, ui = translations, locale = {}) {
  return prepareTranslation(adaptation, { id: 'zh-CN', ui, ...locale }, '1.2.3')(input);
}

test('仅替换已定位的文案，保留跳转使用的标识', () => {
  const result = translate(bundle, profile).toString('utf8');
  assert.equal(result, [
    'const english = "Open";',
    'const row = {text:"Conversations",label:"会话"};',
    'const menu = [["Provide Feedback","意见反馈"],["General","常规"]];',
    'const label = "打开";',
  ].join('\n'));
});

test('拒绝指纹不匹配的界面包', () => {
  assert.throws(() => translate(Buffer.concat([bundle, Buffer.from(' ')]), profile), TranslationMismatch);
});

test('文案位置不匹配或重叠时不生成部分译文', () => {
  for (const offsets of [[0], [profile.strings[0].offsets[0], profile.strings[0].offsets[0]]]) {
    const broken = structuredClone(profile);
    broken.strings[0].offsets = offsets;
    assert.throws(() => translate(bundle, broken), TranslationMismatch);
  }
});

test('动态句子允许重排和重复占位符，但上游仍按原顺序各求值一次', () => {
  const source = '`Manage ${product()} in ${option()}`';
  const input = Buffer.from('const menu = [["Provide Feedback","Give Feedback"]]; ' + source);
  const fixture = {
    sha256: createHash('sha256').update(input).digest('hex'),
    navigation: { ...profile.navigation, offset: input.indexOf('"Give Feedback"') },
    strings: [
      {
        key: 'manage', source, offsets: [input.indexOf(source)],
        format: { product: 'product()', option: { source: 'option()', display: { 'Knowledge Work': 'work' } } },
      },
    ],
  };
  const code = translate(input, fixture, {
    ...translations, manage: '{option}：管理 `{product}`，再打开 {product} ${not code}', work: '知识工作',
  }).toString('utf8');
  const called = [];
  function run(option) {
    return runInNewContext(code, {
      product() { called.push('product'); return 'Antigravity'; },
      option() { called.push('option'); return option; },
    });
  }
  assert.equal(run('Knowledge Work'), '知识工作：管理 `Antigravity`，再打开 Antigravity ${not code}');
  assert.deepEqual(called, ['product', 'option']);
  assert.match(run('New upstream option'), /^New upstream option：/);
  assert.throws(() => translate(input, fixture, { ...translations, manage: '{product} {unknown}', work: '知识工作' }), {
    code: 'invalidMessage', values: { key: 'ui.manage', placeholders: '{product}, {option}' },
  });
});

test('配额时间保留数字，按语言选择单复数，只翻译已知服务端格式', () => {
  const input = Buffer.from('const menu = [["Provide Feedback","Give Feedback"]]; quota');
  const messageKeys = { used: 'used', weekly: 'weekly', '5-hour': 'five' };
  const fixture = {
    sha256: createHash('sha256').update(input).digest('hex'),
    navigation: { ...profile.navigation, offset: input.indexOf('"Give Feedback"') },
    strings: [{ source: 'quota', offsets: [input.indexOf('quota')], quotaStatus: messageKeys }],
  };
  const code = translate(input, fixture, {
    ...translations, used: 'Encore {duration} avant le renouvellement du {period}.',
    weekly: 'quota hebdomadaire', five: 'quota de 5 heures',
  }, {
    id: 'fr-FR', duration: {
      separator: ' et ',
      units: {
        day: { one: '{count} jour', other: '{count} jours' },
        hour: { one: '{count} heure', other: '{count} heures' },
        minute: { one: '{count} minute', other: '{count} minutes' },
      },
    },
  }).toString('utf8');
  for (const [quota, expected] of [
    ['You have used some of your weekly limit, it will fully refresh in 6 days, 1 hour.', 'Encore 6 jours et 1 heure avant le renouvellement du quota hebdomadaire.'],
    ['You have used some of your 5-hour limit, it will fully refresh in 8 minutes.', 'Encore 8 minutes avant le renouvellement du quota de 5 heures.'],
    ['Unknown status from server.', 'Unknown status from server.'],
  ]) {
    assert.equal(runInNewContext(code, { quota }), expected);
  }
});
