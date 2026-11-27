import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, rm } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { translateOnStartup } from './cdp.js';
import { prepareLocalization } from './localization.js';
import { LaunchError } from './messages.js';

const execute = promisify(execFile);

async function getClientState(executable) {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    '$version = (Get-Item -LiteralPath $env:AGY_I18N_EXE).VersionInfo.FileVersion',
    "$running = [bool](Get-Process -Name 'Antigravity' -ErrorAction SilentlyContinue)",
    '@{ version = $version; running = $running } | ConvertTo-Json -Compress',
  ].join('; ');
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    env: { ...process.env, AGY_I18N_EXE: executable },
    windowsHide: true,
  });
  return JSON.parse(stdout);
}

async function readPort(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return null;
  }
}

async function waitForEndpoint(file, child) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (child.exitCode !== null) {
      throw new LaunchError('clientExited');
    }
    const contents = await readPort(file);
    if (contents !== null) {
      const [portText, endpoint] = contents.trim().split(/\r?\n/);
      const port = Number(portText);
      if (Number.isInteger(port) && port > 0 && port < 65536 &&
          /^\/devtools\/browser\/[a-f0-9-]+$/i.test(endpoint)) {
        return 'ws://127.0.0.1:' + port + endpoint;
      }
    }
    await delay(25);
  }
  throw new LaunchError('noEndpoint');
}

export async function launch({ exe, language }) {
  if (process.platform !== 'win32') {
    throw new LaunchError('windowsOnly');
  }
  const executable = exe
    ? resolve(exe)
    : join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe');
  const state = await getClientState(executable);
  if (state.running) {
    throw new LaunchError('clientRunning');
  }

  const translate = await prepareLocalization(state.version, language);
  const userData = join(process.env.APPDATA, 'Antigravity');
  if (!isAbsolute(userData)) {
    throw new LaunchError('invalidUserData');
  }

  const portFile = join(userData, 'DevToolsActivePort');
  // 客户端退出后可能遗留旧端口文件，下一次启动不一定会覆盖它。
  await rm(portFile, { force: true });
  const child = spawn(executable, [
    '--user-data-dir=' + userData,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
  ], { detached: true, stdio: 'ignore' });
  await once(child, 'spawn');
  child.unref();

  const endpoint = await waitForEndpoint(portFile, child);
  await translateOnStartup(endpoint, translate);
  return state.version;
}
