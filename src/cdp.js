import { setTimeout as delay } from 'node:timers/promises';
import { LaunchError } from './messages.js';

const RESPONSE_HEADERS_TO_RECREATE = new Set([
  'content-encoding', 'content-length', 'transfer-encoding', 'etag', 'cache-control',
]);

class Connection {
  #id = 0;
  #pending = new Map();

  constructor(socket, onEvent) {
    this.socket = socket;
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id === undefined) {
        onEvent(message);
        return;
      }

      const pending = this.#pending.get(message.id);
      // 超时或关闭后，先前的请求仍可能姗姗来迟。
      if (!pending) {
        return;
      }
      this.#pending.delete(message.id);
      if (message.error) {
        pending.reject(new LaunchError('debugRequestFailed', { method: pending.method, detail: message.error.message }));
      } else {
        pending.resolve(message.result);
      }
    });
    socket.addEventListener('close', () => {
      for (const pending of this.#pending.values()) {
      pending.reject(new LaunchError('debugDisconnected'));
      }
      this.#pending.clear();
    });
  }

  request(method, params = {}, sessionId) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { method, resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
}

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new LaunchError('debugConnectTimeout'));
    }, 5000);
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve(socket);
    }, { once: true });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new LaunchError('debugConnectFailed'));
    }, { once: true });
  });
}

export async function translateOnStartup(endpoint, transform) {
  const socket = await openSocket(endpoint);
  const completion = Promise.withResolvers();
  const timer = new AbortController();

  const cdp = new Connection(socket, (event) => {
    handle(event).catch(completion.reject);
  });
  socket.addEventListener('close', () => completion.reject(new LaunchError('debugDisconnected')), { once: true });

  async function handle({ method, params, sessionId }) {
    if (method === 'Target.attachedToTarget') {
      if (params.targetInfo.type === 'page') {
        // Chromium 在本机服务上加载桌面主界面；不拦截外部网页。
        await cdp.request('Fetch.enable', {
          patterns: [{
            urlPattern: 'https://127.0.0.1:*/main.js*',
            resourceType: 'Script',
            requestStage: 'Response',
          }],
        }, params.sessionId);
      }
      return;
    }

    if (method !== 'Fetch.requestPaused') {
      return;
    }
    const { requestId, responseStatusCode, responseHeaders, request } = params;
    const url = new URL(request.url);
    if (url.protocol !== 'https:' || url.hostname !== '127.0.0.1' || url.pathname !== '/main.js' ||
        responseStatusCode !== 200) {
      await cdp.request('Fetch.continueRequest', { requestId }, sessionId);
      return;
    }

    try {
      const { body, base64Encoded } = await cdp.request('Fetch.getResponseBody', { requestId }, sessionId);
      const translated = transform(Buffer.from(body, base64Encoded ? 'base64' : 'utf8'));
      const headers = responseHeaders.filter(({ name }) => !RESPONSE_HEADERS_TO_RECREATE.has(name.toLowerCase()));
      headers.push({ name: 'Cache-Control', value: 'no-store' });
      await cdp.request('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: headers,
        body: translated.toString('base64'),
      }, sessionId);
      completion.resolve();
    } catch (error) {
      // 指纹或文案不匹配时，把这次响应按原样交给客户端。
      await cdp.request('Fetch.continueRequest', { requestId }, sessionId);
      throw error;
    }
  }

  try {
    await Promise.race([
      Promise.all([
        cdp.request('Target.setAutoAttach', {
          autoAttach: true,
          waitForDebuggerOnStart: false,
          flatten: true,
          filter: [{ type: 'page' }],
        }),
        completion.promise,
      ]),
      delay(25_000, undefined, { signal: timer.signal }).then(() => {
        throw new LaunchError('mainNotIntercepted');
      }),
    ]);
  } finally {
    timer.abort();
    socket.close();
  }
}
