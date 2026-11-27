// 探测“作业本列表”页：读取每个作业的未点评数，并点击“学生作业”确认跳转地址格式。
// 用法: node scripts/probe-exercise-book.mjs [--port 9223]
import { CDP, evaluate, sleep } from '../src/cdp.mjs';

const portIndex = process.argv.indexOf('--port');
const port = portIndex > -1 ? Number(process.argv[portIndex + 1]) : 9223;

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.filter(t => t.type === 'page').find(t => /\/t\/exam\/exercise/.test(t.url)) || list.find(t => t.type === 'page');
if (!page) { console.error('未找到作业页'); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect();
await cdp.send('Runtime.enable');
await cdp.send('Page.enable');

const before = await evaluate(cdp, `(() => {
  const rows = Array.from(document.querySelectorAll('tr'));
  const out = [];
  for (const tr of rows) {
    const cells = Array.from(tr.children).map(td => (td.innerText || '').replace(/\\s+/g, ' ').trim());
    if (!cells.length) continue;
    const links = Array.from(tr.querySelectorAll('a,button,[role="button"]')).map(el => ({ text: (el.innerText || '').trim(), href: el.getAttribute('href') }));
    out.push({ cells, links });
  }
  // 页面级容器，帮助定位 Vue 实例与可点击元素
  const headers = Array.from(document.querySelectorAll('th, [class*="table"] [class*="header"]')).map(el => (el.innerText || '').replace(/\\s+/g, ' ').trim()).filter(Boolean).slice(0, 10);
  return { href: location.href, rows: out, headers };
})()`);
console.log('=== BEFORE ===');
console.log(JSON.stringify(before, null, 2));

// 点击第一行“学生作业”
const clicked = await evaluate(cdp, `(() => {
  const targets = Array.from(document.querySelectorAll('a,button,[role="button"],span,div'))
    .filter(el => (el.innerText || '').trim() === '学生作业');
  const visible = targets.filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const first = visible[0];
  if (!first) return { ok: false, reason: '未找到学生作业入口', total: targets.length };
  first.scrollIntoView({ block: 'center' });
  first.click();
  return { ok: true, tag: first.tagName, cls: String(first.className || ''), count: visible.length };
})()`);
console.log('=== CLICK ===');
console.log(JSON.stringify(clicked, null, 2));

await sleep(3500);
const after = await evaluate(cdp, `(() => ({
  href: location.href,
  title: document.title,
  textHead: (document.body.innerText || '').slice(0, 600),
  tabs: (document.body.innerText || '').split('\\n').map(s => s.trim()).filter(s => /^(全部|未点评|已点评)\\(\\d+\\)$/.test(s)),
  actionCount: Array.from(document.querySelectorAll('*')).filter(el => (el.innerText || '').trim() === '点评作业' && el.getBoundingClientRect().width > 0).length
}))()`);
console.log('=== AFTER ===');
console.log(JSON.stringify(after, null, 2));
cdp.close();
process.exit(0);
