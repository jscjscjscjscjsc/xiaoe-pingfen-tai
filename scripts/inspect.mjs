// 连接已有 CDP 会话，输出当前页面状态，便于登录后核对 DOM。
// 用法: node scripts/inspect.mjs [--port 9223] [--text 3000]
import { CDP, evaluate } from '../src/cdp.mjs';

const portIndex = process.argv.indexOf('--port');
const port = portIndex > -1 ? Number(process.argv[portIndex + 1]) : 9223;
const textIndex = process.argv.indexOf('--text');
const textLimit = textIndex > -1 ? Number(process.argv[textIndex + 1]) : 1500;

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.filter(t => t.type === 'page').find(t => /xiaoe-tech\.com/.test(t.url)) || list.find(t => t.type === 'page');
if (!page) { console.error('未找到页面'); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect();
const info = await evaluate(cdp, `(() => {
  const text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n');
  return {
    href: location.href,
    title: document.title,
    textLen: text.length,
    text: text.slice(0, ${textLimit}),
    iframes: Array.from(document.querySelectorAll('iframe')).map(f => f.src).slice(0, 10),
  };
})()`);
console.log(JSON.stringify(info, null, 2));
cdp.close();
