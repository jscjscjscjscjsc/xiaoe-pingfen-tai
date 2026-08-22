import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CDP, evaluate, pageFn, sleep } from './cdp.mjs';

// 试卷批阅适配器：面向小鹅通“考试-批阅列表/批阅页”。
// 页面结构要点（2026-08 实测）：
//  - 批阅列表：/t/exam/examination#/examIndex/examDetail?...activePan=reviewList
//    顶部有“全部/未批阅/已批阅 (N)”统计，“批阅”链接 href 含 /examIndex/appraise。
//  - 批阅页：/t/exam/examination#/examIndex/appraise?user_id=...&id=uexam_...
//    每题主观题有“打分”数字输入框（input[type=number]）和一个 UEditor 评语 iframe。
//  - UEditor iframe 按实例编号懒加载（iframe[src*='ueditorInstantN']），滚动/隐藏时
//    contentDocument 可能不可用；填评语前必须确认 8 个编辑器都就绪，不足则刷新页面重来。
//  - 提交按钮文本为“提交”，提交成功后自动回到 examDetail 列表页。
const CDP_PORT = Number(process.env.XIAOE_CDP_PORT || 9223);
const profile = join(homedir(), '.xiaoe-grader', 'chrome-profile');
const chromeCandidates = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe')
].filter(Boolean);

export class XiaoeExamAdapter {
  constructor(cdp, targetUrl, notify) { this.cdp = cdp; this.targetUrl = targetUrl; this.notify = notify; }

  static async open(url, notify) {
    let page = await findExamPage();
    if (!page) {
      const chrome = chromeCandidates.find(existsSync);
      if (!chrome) throw new Error('未找到 Chrome。请安装 Chrome 或设置 CHROME_PATH。');
      spawn(chrome, [`--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--new-window', url], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
      for (let i = 0; i < 30 && !page; i++) { await sleep(500); page = await findExamPage(); }
      if (!page) throw new Error('浏览器启动失败，未检测到调试端口。');
    }
    const cdp = new CDP(page.webSocketDebuggerUrl); await cdp.connect();
    await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
    const adapter = new XiaoeExamAdapter(cdp, url, notify);
    const href = await evaluate(cdp, 'location.href');
    // 新任务必须从批阅列表开始。不能把上次遗留的 appraise 页误当入口，
    // 否则统计与第一位学生会失去一致性。
    if (!isTargetExamList(href, url)) await cdp.send('Page.navigate', { url });
    return adapter;
  }

  close() { this.cdp.close(); }

  async waitUntilReady(timeoutMs) {
    const started = Date.now();
    let lastStage = '';
    let lastRedirectAt = 0;
    while (Date.now() - started < timeoutMs) {
      const state = await this.getExamListState().catch(() => null);
      if (state?.unreviewed !== null) return state;
      const location = await this.getLocationState().catch(() => ({ stage: 'loading' }));
      if (location.stage !== lastStage) {
        lastStage = location.stage;
        if (location.stage === 'login') this.notify?.('login_required', { message: '请在打开的浏览器中扫码登录小鹅通。' });
        if (location.stage === 'choose_shop') this.notify?.('choose_shop', { message: '登录成功。请在小鹅通窗口选择考试所在的店铺，系统会自动进入批阅列表。' });
        if (location.stage === 'admin_ready') this.notify?.('returning_assignment', { message: '已识别到店铺登录状态，正在自动返回你填写的试卷批阅页。' });
      }
      if (location.stage === 'admin_ready' && Date.now() - lastRedirectAt > 2500) {
        lastRedirectAt = Date.now();
        await this.navigateToExamList();
      }
      await sleep(1000);
    }
    throw new Error('等待进入批阅列表超时。请确认已扫码，并在店铺列表中选择了正确店铺。');
  }

  async getLocationState() {
    return evaluate(this.cdp, pageFn(() => {
      const href = location.href;
      const text = document.body?.innerText || '';
      if (/chooseShop|选择店铺|店铺列表/i.test(`${href}\n${text}`)) return { stage: 'choose_shop', href };
      if (/LoginCard|login_wechat|扫码登录|微信登录/i.test(`${href}\n${text}`)) return { stage: 'login', href };
      if (href.includes('/exam/examination') && href.includes('examDetail') && href.includes('reviewList')) return { stage: 'exam_list', href };
      if (/examIndex\/appraise/.test(href)) return { stage: 'appraise', href };
      if (href.includes('admin.xiaoe-tech.com/t/')) return { stage: 'admin_ready', href };
      return { stage: 'loading', href };
    }));
  }

  async navigateToExamList() {
    await this.cdp.send('Page.navigate', { url: this.targetUrl });
  }

  async getExamListState() {
    return evaluate(this.cdp, pageFn(() => {
      const lines = (document.body.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const tabs = lines.filter(s => /^(全部|未批阅|已批阅)\(\d+\)$/.test(s));
      const item = tabs.find(s => s.startsWith('未批阅'));
      const examName = (lines.find(s => s.length > 4 && s.endsWith('考试')) || '').trim().slice(0, 160);
      const actions = Array.from(document.querySelectorAll('a[href*="appraise"]')).filter(el => {
        const r = el.getBoundingClientRect();
        return (el.innerText || el.textContent || '').trim() === '批阅' && r.width > 0 && r.height > 0;
      });
      return { href: location.href, assignment: examName, tabs, unreviewed: item ? Number(item.match(/\((\d+)\)/)?.[1]) : null, actionCount: actions.length };
    }));
  }

  // 点击列表中的第一个“批阅”入口，进入批阅页。返回后由调用方等待批阅页就绪。
  async openFirstExam() {
    const clicked = await evaluate(this.cdp, pageFn(() => {
      const action = Array.from(document.querySelectorAll('a[href*="appraise"]'))
        .map(el => ({ el, rect: el.getBoundingClientRect() }))
        .filter(o => (o.el.innerText || o.el.textContent || '').trim() === '批阅' && o.rect.width > 0 && o.rect.height > 0)
        .sort((a, b) => a.rect.top - b.rect.top)[0];
      if (!action) return { ok: false, reason: '没有可处理的未批阅试卷' };
      action.el.scrollIntoView({ block: 'center' }); action.el.click(); return { ok: true };
    }));
    if (!clicked.ok) throw new Error(clicked.reason);
    const started = Date.now();
    while (Date.now() - started < 15000) {
      if (/examIndex\/appraise/.test(await evaluate(this.cdp, 'location.href'))) return;
      await sleep(400);
    }
    throw new Error('批阅链接已点击，但未跳转到批阅页。');
  }

  async waitForAppraisePage(timeoutMs = 30000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const state = await this.getExamState().catch(() => null);
      if (state?.student && state.scoreInputs === 8 && state.editorsReady === 8) return state;
      await sleep(600);
    }
    // UEditor 懒加载：编辑器不足一律刷新页面重新初始化，再重试一次。
    await this.reloadAppraise();
    const started2 = Date.now();
    while (Date.now() - started2 < timeoutMs) {
      const state = await this.getExamState().catch(() => null);
      if (state?.student && state.scoreInputs === 8 && state.editorsReady === 8) return state;
      await sleep(600);
    }
    throw new Error('批阅页已打开，但学员信息、打分框或评语编辑器未就绪。');
  }

  async reloadAppraise() {
    await this.cdp.send('Page.reload', { ignoreCache: false });
    await sleep(3000);
  }

  // 读取批阅页：学员名、8 道主观题的回答与参考答案。回答不可用（空白/图片/音频）
  // 时如实保留占位标记，供模型判断该题按“未作答”或“无法核验内容”处理。
  async getExamState() {
    return evaluate(this.cdp, pageFn(() => {
      const textOf = el => (el?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
      const lines = (document.body.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const personIndex = lines.findIndex(s => s === '答题人：' || s.startsWith('答题人：'));
      const student = personIndex < 0 ? '' : (lines[personIndex] === '答题人：' ? lines[personIndex + 1] : lines[personIndex].replace('答题人：', '').trim());
      const scoreInputs = document.querySelectorAll('input[type="number"]').length;
      const iframes = Array.from(document.querySelectorAll('iframe[src*="ueditorInstant"]'));
      const editors = iframes.filter(f => Boolean(f.contentDocument?.body)).length;
      const questions = [];
      // 每题一个 .qt-container；其内依次有“学员回答：”“参考答案：”“打分”。
      // 图片/音频作答没有可读文本，保留占位提示，不猜测内容。
      const blocks = Array.from(document.querySelectorAll('.qt-container'));
      for (const block of blocks) {
        const ownTexts = [];
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT);
        let current = walker.currentNode;
        while (current) {
          const own = textOf(current);
          const rect = current.getBoundingClientRect();
          if (own && rect.width > 0 && rect.height > 0) ownTexts.push(own);
          current = walker.nextNode();
        }
        const answerIndex = ownTexts.indexOf('学员回答：');
        if (answerIndex < 0) continue;
        const referenceIndex = ownTexts.indexOf('参考答案：');
        const scoreIndex = ownTexts.indexOf('打分');
        const answerEnd = referenceIndex > answerIndex ? referenceIndex : (scoreIndex > answerIndex ? scoreIndex : ownTexts.length);
        const referenceEnd = scoreIndex > referenceIndex ? scoreIndex : ownTexts.length;
        const answer = ownTexts.slice(answerIndex + 1, answerEnd).join(' ').replace(/\s+/g, ' ').trim();
        const reference = referenceIndex > 0 ? ownTexts.slice(referenceIndex + 1, referenceEnd).join(' ').replace(/\s+/g, ' ').trim() : '';
        const hasMedia = block.querySelector('audio, [type="file"]') ? '（作答含图片/音频，未提取到文字）' : '';
        questions.push({
          answer: (answer || hasMedia || '（未作答）').slice(0, 1500),
          reference: reference.slice(0, 2000)
        });
      }
      const questionTexts = questions.length ? questions : Array.from({ length: 8 }, () => ({ answer: '（未作答）', reference: '' }));
      return {
        href: location.href,
        user: new URLSearchParams(location.hash.split('?')[1] || '').get('user_id') || null,
        id: new URLSearchParams(location.hash.split('?')[1] || '').get('id') || null,
        student, scoreInputs, editorsReady: editors, questions: questionTexts
      };
    }));
  }

  // 填写 8 个打分框。用原生 value setter 触发同源 input 事件，确保 Vue 捕获。
  async fillScores(scores) {
    await evaluate(this.cdp, pageFn(list => {
      if (list.length !== 8) return { ok: false, reason: `打分框数量异常（${list.length}）` };
      const inputs = document.querySelectorAll('input[type="number"]');
      if (inputs.length !== 8) return { ok: false, reason: '未找到 8 个打分输入框' };
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      for (let i = 0; i < 8; i++) {
        const score = String(Math.max(0, Math.min(5, Number(list[i]) || 0)));
        if (setter) setter.call(inputs[i], score); else inputs[i].value = score;
        inputs[i].dispatchEvent(new Event('input', { bubbles: true }));
        inputs[i].dispatchEvent(new Event('change', { bubbles: true }));
      }
      return { ok: true };
    }, scores.map(Number)));
  }

  // 填写 8 个评语（UEditor）。先清空已有内容再写入，避免草稿恢复造成重复。
  async fillComments(comments) {
    return evaluate(this.cdp, pageFn(list => {
      if (list.length !== 8) return { ok: false, reason: `评语数量异常（${list.length}）` };
      const frames = Array.from(document.querySelectorAll('iframe[src*="ueditorInstant"]'));
      if (frames.length !== 8) return { ok: false, reason: `评语编辑器数量异常（${frames.length}）` };
      const escape = value => value.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
      for (let i = 0; i < 8; i++) {
        const frame = frames[i];
        const body = frame.contentDocument?.body;
        if (!body) return { ok: false, reason: `第 ${i + 1} 个评语编辑器未就绪` };
        const html = `<p>${escape(String(list[i] || ''))}</p>`;
        body.innerHTML = html;
        body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: String(list[i] || '') }));
        // 同步 UEditor 内部状态：实例编号全局递增且不可预测，按序取当前文档 frame 对应的实例。
        try {
          const instantKey = frame.getAttribute('src')?.match(/ueditorInstant(\d+)/)?.[1];
          if (instantKey && window.UE?.instants?.[`ueditorInstant${instantKey}`]) {
            window.UE.instants[`ueditorInstant${instantKey}`].setContent(html);
          }
        } catch { /* UEditor 实例未暴露时直接写 iframe body 已足够。 */ }
      }
      return { ok: true };
    }, comments.map(String)));
  }

  async submitExam() {
    const clicked = await evaluate(this.cdp, pageFn(() => {
      const buttons = Array.from(document.querySelectorAll('button')).filter(b => (b.innerText || b.textContent || '').trim() === '提交');
      if (!buttons.length) return { ok: false, reason: '找不到提交按钮' };
      const button = buttons[buttons.length - 1];
      button.scrollIntoView({ block: 'center' }); button.click();
      return { ok: true };
    }));
    if (!clicked.ok) throw new Error(clicked.reason);
    const started = Date.now();
    while (Date.now() - started < 20000) {
      await sleep(700);
      const href = await evaluate(this.cdp, 'location.href');
      // 提交成功后跳回批阅列表（examDetail 不再带 appraise）
      if (href.includes('/exam/examination') && !href.includes('/examIndex/appraise') && href.includes('reviewList')) {
        return { confirmed: true, source: 'returned_to_list' };
      }
    }
    throw new Error('提交后未返回批阅列表，未重复点击；等待恢复后重试当前试卷。');
  }

  async getAnyState() {
    const href = await evaluate(this.cdp, 'location.href');
    if (/examIndex\/appraise/.test(href)) return { kind: 'appraise', ...(await this.getExamState()) };
    return { kind: 'list', ...(await this.getExamListState()) };
  }
}

async function findExamPage() {
  try {
    const pages = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json();
    return pages.find(p => p.type === 'page' && /\/t\/exam\/examination/.test(p.url || '')) || pages.find(p => p.type === 'page');
  } catch { return null; }
}

function isTargetExamList(current, target) {
  const hereResource = current.match(/resource_id=([^&]+)/)?.[1];
  const expectedResource = target.match(/resource_id=([^&]+)/)?.[1];
  return current.includes('/exam/examination') && current.includes('reviewList') && hereResource && hereResource === expectedResource;
}