// 探测小鹅通后台页面：启动浏览器 → 等待扫码登录 → 回到目标地址 → 输出 DOM 结构与截图。
// 用法: node scripts/probe-xiaoe.mjs "<url>" [--timeout 480] [--out .probe]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CDP, evaluate, sleep } from '../src/cdp.mjs';
import { CDP_PORT, launchBrowser, listTargets, resolveBrowser } from '../src/browser.mjs';

const url = process.argv[2];
if (!url) { console.error('缺少 url'); process.exit(1); }
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const timeoutMs = Number(arg('timeout', 480)) * 1000;
const outDir = resolve(arg('out', '.probe'));
mkdirSync(outDir, { recursive: true });

const browser = resolveBrowser();
console.log(`[browser] ${browser.label} -> ${browser.path}`);

let page = (await listTargets(CDP_PORT)).find(t => t.type === 'page');
if (!page) {
  launchBrowser(url, { browser });
  for (let i = 0; i < 40 && !page; i++) { await sleep(500); page = (await listTargets(CDP_PORT)).find(t => t.type === 'page'); }
}
if (!page) { console.error('浏览器未启动'); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect();
await cdp.send('Runtime.enable');
await cdp.send('Page.enable');

const stage = () => evaluate(cdp, `(() => {
  const href = location.href;
  const text = document.body?.innerText || '';
  let s = 'loading';
  if (/chooseShop|选择店铺|店铺列表/.test(href + text)) s = 'choose_shop';
  else if (/LoginCard|login_wechat|扫码登录|微信登录|登录/.test(href + text.slice(0, 2000))) s = 'login';
  else if (href.includes('admin.xiaoe-tech.com/t/')) s = 'admin_ready';
  return { stage: s, href, len: text.length };
})()`);

const started = Date.now();
let lastStage = '';
let navigated = false;
let ready = false;
while (Date.now() - started < timeoutMs) {
  const state = await stage().catch(() => ({ stage: 'loading', href: '', len: 0 }));
  if (state.stage !== lastStage) {
    lastStage = state.stage;
    console.log(`[stage] ${state.stage} ${state.href}`);
    if (state.stage === 'login') console.log('[请操作] 在弹出的浏览器窗口扫码登录小鹅通。');
    if (state.stage === 'choose_shop') console.log('[请操作] 选择习题集所在的店铺。');
  }
  if (state.stage === 'admin_ready') {
    if (!navigated) {
      console.log('[navigate] 已进店铺，直接跳到目标批改地址');
      await cdp.send('Page.navigate', { url });
      navigated = true;
      await sleep(4000);
      continue;
    }
    if (state.len > 300 && state.href.includes('exercise_list')) { ready = true; break; }
    if (state.len > 300 && Date.now() - started > 20000) { ready = true; break; }
  }
  if (Date.now() - started > 60000 && Math.floor((Date.now() - started) / 60000) !== Math.floor((Date.now() - started - 3000) / 60000)) {
    console.log(`[wait] 已等待 ${Math.round((Date.now() - started) / 1000)}s，当前 ${state.stage} ${state.href}`);
  }
  await sleep(2000);
}

if (!ready) {
  console.log('[timeout] 未到达目标页，尝试抓取当前页面');
  navigated = navigated;
}

await sleep(2500);
const dump = await evaluate(cdp, `(() => {
  const text = (document.body.innerText || '').replace(/\\n{3,}/g, '\\n\\n');
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const label = el => (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
  const controls = Array.from(document.querySelectorAll('a,button,[role="button"],input')).filter(visible)
    .map(el => ({ tag: el.tagName.toLowerCase(), text: label(el), cls: String(el.className || '').slice(0, 60), href: el.getAttribute?.('href') || null, type: el.getAttribute?.('type') || null }))
    .filter(item => item.text || item.type === 'checkbox');
  const rows = Array.from(document.querySelectorAll('tr')).filter(visible).slice(0, 8)
    .map(tr => Array.from(tr.children).map(td => (td.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 30)));
  const tabs = Array.from(document.querySelectorAll('[class*="tab"],[class*="Tab"]')).filter(visible).map(label).filter(Boolean).slice(0, 20);
  return {
    href: location.href,
    title: document.title,
    text: text.slice(0, 4000),
    controls: controls.slice(0, 60),
    rows,
    rowCount: document.querySelectorAll('tr').length,
    tabs,
    tables: document.querySelectorAll('table').length,
    iframes: Array.from(document.querySelectorAll('iframe')).map(f => f.src).slice(0, 10),
  };
})()`);

writeFileSync(join(outDir, 'page.json'), JSON.stringify(dump, null, 2), 'utf8');
const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
writeFileSync(join(outDir, 'page.png'), Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify({ ready: true, href: dump.href, title: dump.title, rowCount: dump.rowCount, outDir }, null, 2));
cdp.close();
process.exit(0);
