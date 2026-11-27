// 用本机 models.json 中 anmoxuan 网关的密钥，测两个模型的可用性与延迟。
// 只输出耗时和返回片段，不打印密钥。
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const modelsPath = join(homedir(), '.workbuddy', 'models.json');
const list = JSON.parse(readFileSync(modelsPath, 'utf8'));
const entry = list.find(item => String(item.url || '').includes('anmoxuan.xyz'));
if (!entry) { console.error('models.json 里没有 anmoxuan 网关'); process.exit(1); }
const baseUrl = entry.url.replace(/\/chat\/completions$/, '');
const key = entry.apiKey;

const targets = process.argv.slice(2);
for (const model of targets) {
  const started = Date.now();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: '回复两个字：可用' }], max_tokens: 16 }),
      signal: AbortSignal.timeout(60000)
    });
    const text = await res.text();
    const ms = Date.now() - started;
    if (!res.ok) { console.log(`${model}: HTTP ${res.status} ${text.slice(0, 160)} (${ms}ms)`); continue; }
    const data = JSON.parse(text);
    console.log(`${model}: OK ${ms}ms -> ${(data.choices?.[0]?.message?.content || '').trim().slice(0, 30)}`);
  } catch (error) {
    console.log(`${model}: FAIL ${error.message} (${Date.now() - started}ms)`);
  }
}
