import { readFile, readdir } from 'node:fs/promises';
import { LaunchError, messageParts } from './messages.js';
import { prepareTranslation } from './translate.js';

const DATA = new URL('./data/', import.meta.url);
const LOCALES = new URL('locales/', DATA);
const DEFAULT_LOCALE = 'zh-CN';
const LOCALE_ID = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const CLI_MESSAGES = {
  usage: [],
  started: ['version', 'language'],
  failed: ['detail'],
  nodeRequired: [],
  windowsOnly: [],
  clientRunning: [],
  unknownVersion: [],
  unsupportedVersion: ['version'],
  invalidUserData: [],
  clientExited: [],
  noEndpoint: [],
  debugRequestFailed: ['method', 'detail'],
  debugDisconnected: [],
  debugConnectTimeout: [],
  debugConnectFailed: [],
  mainNotIntercepted: [],
  missingTranslations: ['locale', 'version', 'keys'],
  invalidMessage: ['key', 'placeholders'],
  bundleFingerprint: [],
  bundleOffset: ['offset'],
};

async function localeIds() {
  const entries = await readdir(LOCALES, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name.slice(0, -5))
    .sort();
}

function requiredText(value, key, permitEmpty = false) {
  if (typeof value !== 'string' || (!permitEmpty && !value.trim())) {
    throw new Error(`${key} 必须是${permitEmpty ? '' : '非空'}字符串`);
  }
}

function requiredObject(value, key) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${key} 必须是对象`);
  }
}

function validateDuration(duration) {
  requiredObject(duration, 'duration');
  requiredText(duration.separator, 'duration.separator', true);
  requiredObject(duration.units, 'duration.units');
  for (const unit of ['day', 'hour', 'minute']) {
    const key = `duration.units.${unit}`;
    const forms = duration.units[unit];
    requiredObject(forms, key);
    requiredText(forms.other, `${key}.other`);
    for (const [category, text] of Object.entries(forms)) {
      const field = `${key}.${category}`;
      if (!PLURAL_CATEGORIES.includes(category)) {
        throw new Error(`${field} 不是有效的复数类别`);
      }
      requiredText(text, field);
      messageParts(text, ['count'], field);
    }
  }
}

async function readLanguage(id) {
  try {
    if (!LOCALE_ID.test(id) || Intl.getCanonicalLocales(id)[0] !== id) {
      throw new Error('文件名必须使用规范的语言标识，例如 zh-CN');
    }
    const pack = JSON.parse(await readFile(new URL(`${id}.json`, LOCALES), 'utf8'));
    requiredObject(pack, '语言文件');
    const { name, ui, cli, duration } = pack;
    requiredText(name, 'name');
    requiredObject(ui, 'ui');
    requiredObject(cli, 'cli');
    for (const [key, text] of Object.entries(ui)) {
      requiredText(text, `ui.${key}`);
    }
    for (const [key, names] of Object.entries(CLI_MESSAGES)) {
      requiredText(cli[key], `cli.${key}`);
      messageParts(cli[key], names, `cli.${key}`);
    }
    validateDuration(duration);
    return { id, name, ui, cli, duration };
  } catch (error) {
    const detail = error instanceof LaunchError
      ? `${error.values.key} 的占位符应为 ${error.values.placeholders}`
      : error.message;
    throw new Error(`语言文件 ${id}.json 无效：${detail}`, { cause: error });
  }
}

export async function loadLanguage(id = DEFAULT_LOCALE) {
  const installed = await localeIds();
  if (!installed.includes(id)) {
    throw new Error(`未安装语言 ${id}。用 --list-locales 查看可选语言。`);
  }
  return readLanguage(id);
}

export async function listLanguages() {
  return Promise.all((await localeIds()).map(async (id) => {
    const { name } = await readLanguage(id);
    return { id, name };
  }));
}

export async function prepareLocalization(version, language) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new LaunchError('unknownVersion');
  }
  let profile;
  try {
    profile = JSON.parse(await readFile(new URL(`versions/${version}.json`, DATA), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new LaunchError('unsupportedVersion', { version });
    }
    throw error;
  }
  return prepareTranslation(profile, language, version);
}
