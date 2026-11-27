#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { launch } from './launcher.js';
import { listLanguages, loadLanguage } from './localization.js';
import { LaunchError, renderMessage } from './messages.js';

let language;
try {
  const { values } = parseArgs({ options: {
    exe: { type: 'string' },
    help: { type: 'boolean', short: 'h' },
    locale: { type: 'string' },
    'list-locales': { type: 'boolean' },
  } });
  if (values['list-locales']) {
    for (const { id, name } of await listLanguages()) {
      console.log(`${id}\t${name}`);
    }
  } else {
    language = await loadLanguage(values.locale);
    if (values.help) {
      console.log(language.cli.usage);
    } else {
      if (typeof WebSocket !== 'function' || typeof Promise.withResolvers !== 'function') {
        throw new LaunchError('nodeRequired');
      }
      const version = await launch({ exe: values.exe, language });
      console.log(renderMessage(language.cli.started, { version, language: language.name }));
    }
  }
} catch (error) {
  if (language) {
    const detail = error instanceof LaunchError
      ? renderMessage(language.cli[error.code], error.values)
      : error.message;
    console.error(renderMessage(language.cli.failed, { detail }));
  } else {
    // 语言还未成功加载时，只能使用默认的报错提示。
    console.error('启动失败：' + error.message);
  }
  process.exitCode = 1;
}
