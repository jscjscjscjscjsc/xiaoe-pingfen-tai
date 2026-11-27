// 打开一个带 CDP 调试端口的独立 Chrome 会话，便于登录后检查小鹅通页面结构。
// 用法: node scripts/open-session.mjs "<url>" [--port 9223]
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const url = process.argv[2];
if (!url) { console.error('缺少 url'); process.exit(1); }
const portIndex = process.argv.indexOf('--port');
const port = portIndex > -1 ? Number(process.argv[portIndex + 1]) : 9223;
const profile = join(homedir(), '.xiaoe-grader', 'chrome-profile');

const candidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);
const chrome = candidates.find(existsSync);
if (!chrome) { console.error('未找到 Chrome / Edge，请设置 CHROME_PATH 或 EDGE_PATH'); process.exit(1); }

const child = spawn(chrome, [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--new-window',
  url
], { detached: true, stdio: 'ignore', windowsHide: false });
child.unref();

const started = Date.now();
while (Date.now() - started < 20000) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`);
    const targets = await res.json();
    const pages = targets.filter(t => t.type === 'page');
    if (pages.length) {
      console.log(JSON.stringify(pages.map(p => ({ title: p.title, url: p.url, ws: p.webSocketDebuggerUrl })), null, 2));
      process.exit(0);
    }
  } catch {}
  await new Promise(r => setTimeout(r, 500));
}
console.error('调试端口未就绪');
process.exit(1);
