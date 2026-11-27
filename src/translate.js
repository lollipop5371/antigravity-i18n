import { createHash } from 'node:crypto';
import { LaunchError, messageParts, renderMessage } from './messages.js';

export class TranslationMismatch extends LaunchError {}

function literal(text) {
  return Buffer.from(JSON.stringify(text), 'utf8');
}

function displayExpression(source, labels, message) {
  // 远端下发的固定标签在显示时翻译，不改名称、选项值或未识别的文案。
  const cases = Object.entries(labels).map(([english, key]) =>
    'case ' + literal(english) + ':return ' + literal(message(key)) + ';'
  );
  return '((value)=>{switch(value){' + cases.join('') +
    'default:return value;}})(' + source + ')';
}

function formattedExpression(format, parts, message) {
  const body = parts.map((part) => typeof part === 'number'
    ? 'values[' + part + ']'
    : JSON.stringify(part)
  ).join('+');
  const inputs = Object.values(format).map((input) => {
    if (typeof input === 'string') {
      return input;
    }
    if (input.display) {
      return displayExpression(input.source, input.display, message);
    }
    return '(' + input.source + ').join(' + literal(message(input.join)) + ')';
  });

  // 译文可重排或重复占位符，上游表达式仍按原顺序求值并转成文字，每个位置只执行一次。
  const args = inputs.map((input) => '`${' + input + '}`');
  return '((...values)=>' + body + ')(' + args.join(',') + ')';
}

function localizeQuotaStatus(value, messages, locale, duration, render) {
  const match = /^You have used some of your (weekly|5-hour) limit, it will fully refresh in (\d+ (?:days?|hours?|minutes?)(?:, \d+ (?:days?|hours?|minutes?))*)\.$/.exec(value);
  if (!match) {
    // 保留未识别的服务端配额提示，避免把限制或时间翻成错误的含义。
    return value;
  }
  const plural = new Intl.PluralRules(locale);
  const parts = Array.from(match[2].matchAll(/(\d+) (day|hour|minute)s?/g), ([, count, unit]) => {
    const forms = duration.units[unit];
    return render(forms[plural.select(Number(count))] ?? forms.other, { count });
  });
  return render(messages.used, { period: messages[match[1]], duration: parts.join(duration.separator) });
}

export function prepareTranslation(profile, language, version) {
  const missing = new Set();
  function readMessage(key, names = []) {
    if (!Object.hasOwn(language.ui, key)) {
      missing.add(key);
      // 先收集所有缺失项，生成的替换内容不会交给客户端。
      return { text: '', parts: [''] };
    }
    const text = language.ui[key];
    return { text, parts: messageParts(text, names, `ui.${key}`) };
  }
  const message = (key, names) => readMessage(key, names).text;

  const edits = [];
  for (const { key, source, offsets, addLabel, format, spelling, display, quotaStatus } of profile.strings) {
    const original = format || spelling || display || quotaStatus ? Buffer.from(source, 'utf8') : literal(source);
    let replacement;
    if (quotaStatus) {
      const messages = Object.fromEntries(
        Object.entries(quotaStatus).map(([field, id]) => [field, message(id, field === 'used' ? ['period', 'duration'] : [])])
      );
      replacement = Buffer.from(
        '(' + localizeQuotaStatus.toString() + ')(' + source + ',' + JSON.stringify(messages) + ',' +
        JSON.stringify(language.id) + ',' + JSON.stringify(language.duration) + ',' + renderMessage.toString() + ')'
      );
    } else if (display) {
      replacement = Buffer.from(displayExpression(source, display, message));
    } else if (format) {
      const { parts } = readMessage(key, Object.keys(format));
      replacement = Buffer.from(formattedExpression(format, parts, message));
    } else {
      const translated = literal(message(key));
      replacement = addLabel
        ? Buffer.concat([original, Buffer.from(',label:'), translated])
        : translated;
    }

    for (const offset of offsets) {
      edits.push({ offset, original, replacement });
    }
  }

  // 只增加显示标签，导航、测试标识和跳转仍使用原来的页面 ID。
  const nav = profile.navigation;
  const anchor = Buffer.concat([literal(nav.anchor), Buffer.from(']')]);
  const navLabels = Object.entries(nav.labels).map(([page, key]) =>
    Buffer.from(',[' + JSON.stringify(page) + ',' + JSON.stringify(message(key)) + ']')
  );
  edits.push({
    offset: nav.offset,
    original: anchor,
    replacement: Buffer.concat([literal(message(nav.key)), Buffer.from(']'), ...navLabels]),
  });

  if (missing.size) {
    throw new LaunchError('missingTranslations', { locale: language.id, version, keys: [...missing].join(', ') });
  }
  edits.sort((a, b) => a.offset - b.offset);
  return (bundle) => applyEdits(bundle, profile.sha256, edits);
}

function applyEdits(bundle, fingerprint, edits) {
  if (createHash('sha256').update(bundle).digest('hex') !== fingerprint) {
    throw new TranslationMismatch('bundleFingerprint');
  }

  let end = 0;
  const chunks = [];
  for (const { offset, original, replacement } of edits) {
    if (offset < end || !bundle.subarray(offset, offset + original.length).equals(original)) {
      throw new TranslationMismatch('bundleOffset', { offset });
    }
    chunks.push(bundle.subarray(end, offset), replacement);
    end = offset + original.length;
  }
  chunks.push(bundle.subarray(end));
  return Buffer.concat(chunks);
}
