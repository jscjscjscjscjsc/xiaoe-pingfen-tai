// 抓取当前页面截图到 .probe/shot-<ts>.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { CDP } from '../src/cdp.mjs';

const port = Number(process.argv[2] || 9223);
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.filter(t => t.type === 'page').find(t => /xiaoe-tech\.com/.test(t.url)) || list.find(t => t.type === 'page');
if (!page) { console.error('no page'); process.exit(1); }
const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect();
await cdp.send('Page.enable');
const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
mkdirSync('.probe', { recursive: true });
const file = `.probe/shot-${Date.now()}.png`;
writeFileSync(file, Buffer.from(shot.data, 'base64'));
console.log(file);
cdp.close();
