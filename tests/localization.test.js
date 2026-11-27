import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { listLanguages, loadLanguage, prepareLocalization } from '../src/localization.js';

const execute = promisify(execFile);
const source = new URL('../src/', import.meta.url);

test('只新增一个 JSON 就能列出和选择新语言，删除后即不可用', async (t) => {
  const tempRoot = await realpath(tmpdir());
  const copy = await mkdtemp(join(tempRoot, 'antigravity-i18n-test-'));
  t.after(async () => {
    const target = await realpath(copy);
    assert.equal(dirname(target), tempRoot);
    assert.equal(target, copy);
    await rm(target, { recursive: true, force: true });
  });

  await cp(source, join(copy, 'src'), { recursive: true });
  await cp(new URL('../package.json', import.meta.url), join(copy, 'package.json'));
  const cli = (...args) => execute(process.execPath, [join(copy, 'src', 'cli.js'), ...args]);
  const localization = await import(pathToFileURL(join(copy, 'src', 'localization.js')));
  const data = join(copy, 'src', 'data');

  const bundle = Buffer.from('const menu = [["Give Feedback"]]; const label = "Settings";');
  const version = '0.0.0';
  await writeFile(join(data, 'versions', `${version}.json`), JSON.stringify({
    sha256: createHash('sha256').update(bundle).digest('hex'),
    navigation: { offset: bundle.indexOf('"Give Feedback"'), anchor: 'Give Feedback', key: 'nav.feedback', labels: {} },
    strings: [{ key: 'nav.settings', source: 'Settings', offsets: [bundle.indexOf('"Settings"')] }],
  }));

  const locale = 'fr-x-i18ntest';
  const localeFile = join(data, 'locales', `${locale}.json`);
  const { stdout: before } = await cli('--list-locales');
  assert.match(before, /^zh-CN\t简体中文$/m);
  assert.ok(!before.includes(locale));
  await assert.rejects(cli('--locale', locale, '--help'), { code: 1 });

  const pack = JSON.parse(await readFile(join(data, 'locales', 'zh-CN.json'), 'utf8'));
  pack.name = 'Français (test)';
  pack.cli.usage = 'Utilisation : antigravity-i18n [--locale]';
  pack.ui['nav.settings'] = 'Paramètres';
  await writeFile(localeFile, JSON.stringify(pack), { flag: 'wx' });

  assert.ok((await cli('--list-locales')).stdout.includes(`${locale}\t${pack.name}`));
  assert.match((await cli('--locale', locale, '--help')).stdout, /^Utilisation/);
  assert.match((await cli('--help')).stdout, /^用法/);
  const localized = await localization.prepareLocalization(version, await localization.loadLanguage(locale));
  assert.match(localized(bundle).toString('utf8'), /const label = "Paramètres";/);
  const defaultLanguage = await localization.prepareLocalization(version, await localization.loadLanguage());
  assert.match(defaultLanguage(bundle).toString('utf8'), /const label = "设置";/);

  delete pack.ui['nav.settings'];
  await writeFile(localeFile, JSON.stringify(pack));
  await assert.rejects(localization.prepareLocalization(version, await localization.loadLanguage(locale)), {
    code: 'missingTranslations', values: { locale, version, keys: 'nav.settings' },
  });

  await writeFile(localeFile, '{');
  await assert.rejects(cli('--locale', locale, '--help'), (error) => {
    assert.equal(error.code, 1);
    assert.ok(error.stderr.includes(`语言文件 ${locale}.json 无效`));
    return true;
  });
  await rm(localeFile);
  await assert.rejects(cli('--locale', locale, '--help'), { code: 1 });
  assert.equal((await cli('--list-locales')).stdout, before);
});

test('自动检查所有随项目发布的语言和版本', async () => {
  const versions = (await readdir(new URL('data/versions/', source)))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -5));
  assert.ok(versions.length > 0);
  const defaultLanguage = await loadLanguage();
  for (const version of versions) {
    const profile = JSON.parse(await readFile(new URL(`data/versions/${version}.json`, source), 'utf8'));
    const offsets = [profile.navigation.offset, ...profile.strings.flatMap((entry) => entry.offsets)];
    assert.equal(offsets.length, new Set(offsets).size, `版本 ${version} 有重复的字节位置`);
    await prepareLocalization(version, defaultLanguage);
  }

  for (const { id } of await listLanguages()) {
    if (id === defaultLanguage.id) {
      continue;
    }
    const language = await loadLanguage(id);
    let compatible = false;
    for (const version of versions) {
      try {
        await prepareLocalization(version, language);
        compatible = true;
      } catch (error) {
        if (error.code !== 'missingTranslations') {
          throw error;
        }
      }
    }
    assert.ok(compatible, `语言 ${id} 至少需要完整覆盖一个已适配的版本`);
  }
});
