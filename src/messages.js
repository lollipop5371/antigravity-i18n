const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_]*)\}/g;

export class LaunchError extends Error {
  constructor(code, values = {}) {
    super(code);
    this.code = code;
    this.values = values;
  }
}

export function messageParts(message, names, key) {
  const seen = new Set();
  const parts = message.split(PLACEHOLDER).map((part, index) => {
    if (index % 2 === 0) {
      return part;
    }
    seen.add(part);
    return names.indexOf(part);
  });

  if (seen.size !== names.length || names.some((name) => !seen.has(name))) {
    throw new LaunchError('invalidMessage', {
      key,
      placeholders: names.map((name) => '{' + name + '}').join(', ') || '—',
    });
  }
  return parts;
}

export function renderMessage(message, values) {
  // 配额提示会在客户端中调用这个函数，不能依赖本文件的变量。
  return message.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (_, name) => values[name]);
}
