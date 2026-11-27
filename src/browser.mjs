// 统一的浏览器解析与启动：优先 Chrome，退到 Edge。
// 两个适配器（作业 / 试卷）和脚本都从这里拿浏览器，避免路径硬编码各写一份。
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CDP_PORT = Number(process.env.XIAOE_CDP_PORT || 9223);

const localAppData = process.env.LOCALAPPDATA || '';

const BROWSER_CANDIDATES = [
  {
    name: 'chrome',
    label: 'Chrome',
    paths: [
      process.env.CHROME_PATH,
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      join(localAppData, 'Google\\Chrome\\Application\\chrome.exe')
    ]
  },
  {
    name: 'edge',
    label: 'Edge',
    paths: [
      process.env.EDGE_PATH,
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      join(localAppData, 'Microsoft\\Edge\\Application\\msedge.exe')
    ]
  }
].map(candidate => ({ ...candidate, paths: candidate.paths.filter(Boolean) }));

export function browserProfileDir(name) {
  return join(homedir(), '.xiaoe-grader', name === 'edge' ? 'edge-profile' : 'chrome-profile');
}

// 显式指定 XIAOE_BROWSER=chrome|edge 时只用该浏览器，否则按 Chrome → Edge 顺序找。
export function resolveBrowser() {
  const preferred = String(process.env.XIAOE_BROWSER || '').trim().toLowerCase();
  const order = preferred ? BROWSER_CANDIDATES.filter(c => c.name === preferred) : BROWSER_CANDIDATES;
  if (preferred && !order.length) throw new Error(`XIAOE_BROWSER=${preferred} 不是受支持的浏览器，请用 chrome 或 edge。`);
  for (const candidate of order) {
    const path = candidate.paths.find(existsSync);
    if (path) return { name: candidate.name, label: candidate.label, path, profile: browserProfileDir(candidate.name) };
  }
  throw new Error('未找到 Chrome 或 Edge。请安装其中之一，或设置 CHROME_PATH / EDGE_PATH 指向浏览器可执行文件。');
}

export async function listTargets(port = CDP_PORT) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
    return await response.json();
  } catch { return []; }
}

export function launchBrowser(url, { port = CDP_PORT, browser, extraArgs = [] } = {}) {
  const target = browser || resolveBrowser();
  const child = spawn(target.path, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${target.profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeSidebarV2,msImplicitSignin',
    ...extraArgs,
    '--new-window',
    url
  ], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  return { ...target, child };
}
