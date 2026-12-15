'use strict';
// 读取泛微 E8 页面。全部在无界面浏览器里进行，不占用户屏幕；登录（login 命令）除外。
// 只做读取：打开列表页和详情页，不点任何按钮，不提交、不保存。
const fs = require('fs');
const { PATHS } = require('./config');
const { log } = require('./log');

function oaError(code, message) { const e = new Error(message); e.code = code; return e; }

function loadPlaywright() {
  try { return require('playwright'); } catch (_) {
    throw oaError('NO_PLAYWRIGHT', '没有找到 Playwright。请在程序目录运行：npm install');
  }
}

// browser = auto：先用本机已装的 Chrome，再用 Edge，最后用 Playwright 自带的 Chromium
async function launch(cfg, { headless = true } = {}) {
  const { chromium } = loadPlaywright();
  const order = cfg.browser && cfg.browser !== 'auto' ? [cfg.browser] : ['chrome', 'msedge', 'bundled'];
  let lastErr;
  for (const ch of order) {
    try {
      const opts = { headless };
      if (ch !== 'bundled') opts.channel = ch;
      const browser = await chromium.launch(opts);
      log(`浏览器：${ch === 'bundled' ? 'Playwright 自带 Chromium' : ch}（${headless ? '后台无界面' : '有窗口'}）`);
      return browser;
    } catch (e) { lastErr = e; }
  }
  throw oaError('NO_BROWSER', `打不开浏览器。装有 Chrome 或 Edge 即可；或在程序目录运行：npx playwright install chromium\n${lastErr && lastErr.message}`);
}

async function newContext(browser, { useState = true } = {}) {
  const opts = { locale: 'zh-CN', viewport: { width: 1366, height: 900 } };
  if (useState && fs.existsSync(PATHS.state)) opts.storageState = PATHS.state;
  const context = await browser.newContext(opts);
  // 页面里弹出的提示框一律取消；页面自己打开的新窗口直接关掉
  context.on('page', (p) => {
    p.on('dialog', (d) => d.dismiss().catch(() => {}));
  });
  return context;
}

async function saveState(context) {
  await context.storageState({ path: PATHS.state });
  try { fs.chmodSync(PATHS.state, 0o600); } catch (_) {}
}

async function lightPage(context) {
  const page = await context.newPage();
  page.on('dialog', (d) => d.dismiss().catch(() => {}));
  // 不下载图片、字体、音视频，加快速度
  await page.route('**/*', (route) => {
    const t = route.request().resourceType();
    if (t === 'image' || t === 'font' || t === 'media') return route.abort();
    return route.continue();
  });
  return page;
}

// 泛微 E8 的登录页有两种地址：/login/Login.jsp，以及跳转后的 /wui/theme/ecology8/page/login.jsp
const LOGIN_URL_RE = /\/login\/|\/login\.jsp/i;
const isLoginUrl = (u) => LOGIN_URL_RE.test(String(u).split('?')[0]);

async function isLoginPage(page) {
  if (isLoginUrl(page.url())) return true;
  for (const f of page.frames()) {
    const has = await f.$('input[name="userpassword"], input#userpassword').catch(() => null);
    if (has) return true;
  }
  return false;
}

async function waitForFrame(page, pred, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const f = page.frames().find((fr) => { try { return pred(fr); } catch (_) { return false; } });
    if (f) return f;
    await page.waitForTimeout(300);
  }
  return null;
}

// ---------- 登录 ----------

// 有窗口的手动登录：用户自己输入账号、密码（和验证码），程序只等待并保存登录状态
async function interactiveLogin(cfg) {
  const browser = await launch(cfg, { headless: false });
  try {
    const context = await newContext(browser, { useState: false });
    const page = await context.newPage();
    await page.goto(cfg.baseUrl + cfg.loginPath, { waitUntil: 'domcontentloaded' });
    if (cfg.username) {
      await page.fill('input[name="loginid"], input#loginid', cfg.username).catch(() => {});
    }
    const waitMin = Number(cfg.loginWaitMinutes) || 15;
    console.log(`请在弹出的浏览器窗口里登录 OA（最多等 ${waitMin} 分钟）。登录成功后窗口会自动关闭。`);
    // 每 2 秒看一次：地址不是登录页，并且连续两次都没有登录框，才算登录成功
    const end = Date.now() + waitMin * 60 * 1000;
    let okTimes = 0;
    while (Date.now() < end) {
      if (page.isClosed()) throw oaError('LOGIN_FAILED', '登录窗口被关掉了，登录没有完成');
      const onLogin = await isLoginPage(page).catch(() => true);
      okTimes = onLogin ? 0 : okTimes + 1;
      if (okTimes >= 2) break;
      await page.waitForTimeout(2000).catch(() => {});
    }
    if (okTimes < 2) throw oaError('LOGIN_FAILED', `等了 ${waitMin} 分钟还停在登录页，登录没有完成`);
    await saveState(context);
    log('登录成功，登录状态已保存在本机');
  } finally {
    await browser.close();
  }
}

// 无界面自动登录：只在用户打开 autoLogin 并用 password set 把密码存进系统钥匙串后才会用
async function autoLogin(context, cfg, password) {
  const page = await context.newPage();
  try {
    await page.goto(cfg.baseUrl + cfg.loginPath, { waitUntil: 'domcontentloaded' });
    const captcha = await page.$('input[name*="validate" i], input[name*="captcha" i], img[src*="validate" i]');
    if (captcha) throw oaError('CAPTCHA', '登录页出现验证码，需要本人手动登录');
    await page.fill('input[name="loginid"], input#loginid', cfg.username);
    await page.fill('input[name="userpassword"], input#userpassword', password);
    await Promise.all([
      page.waitForURL((u) => !isLoginUrl(u), { timeout: 30000 }).catch(() => {}),
      page.click('#login, [name="login"], input[type="submit"], button[type="submit"]'),
    ]);
    await page.waitForTimeout(1500);
    if (await isLoginPage(page)) throw oaError('LOGIN_FAILED', '自动登录没有成功（密码可能已改，或需要验证码）');
    await saveState(context);
    log('已用钥匙串里的密码自动登录');
  } finally {
    await page.close();
  }
}

// 检查登录状态；过期时按配置决定是自动登录还是停下
async function ensureSession(context, cfg, { getPassword } = {}) {
  const page = await lightPage(context);
  try {
    await page.goto(cfg.baseUrl + '/wui/main.jsp', { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (!(await isLoginPage(page))) return true;
  } catch (e) {
    throw oaError('OA_UNREACHABLE', `连不上 OA（${cfg.baseUrl}）：${e.message.split('\n')[0]}`);
  } finally {
    await page.close();
  }
  if (cfg.autoLogin && cfg.username && getPassword) {
    const pw = await getPassword(cfg.username);
    if (pw) { await autoLogin(context, cfg, pw); return true; }
  }
  throw oaError('SESSION_EXPIRED', 'OA 登录已过期，需要重新登录');
}

// ---------- 列表 ----------

function extractListInFrame() {
  // 泛微 E8 的列表控件把表头和数据放在两个 table.ListStyle 里：一个只有表头，一个放数据行
  const REQ = 'a[href*="requestid="], a[onclick*="requestid="]';
  const tables = Array.from(document.querySelectorAll('table.ListStyle'));
  const headTbl = tables.find((t) => Array.from(t.rows).some((r) => /请求标题/.test(r.innerText)));
  const bodyTbl = tables.find((t) => t.querySelector(REQ)) || headTbl;
  if (!headTbl && !bodyTbl) return { headers: [], items: [], total: null, firstId: null };
  const hRows = Array.from((headTbl || bodyTbl).rows);
  const hRow = hRows.find((r) => /请求标题/.test(r.innerText));
  const headers = hRow ? Array.from(hRow.cells).map((c) => c.innerText.trim()) : [];
  const items = [];
  for (const r of Array.from(bodyTbl.rows)) {
    if (r === hRow) continue;
    const a = r.querySelector(REQ);
    if (!a) continue;
    const s = (a.getAttribute('href') || '') + ' ' + (a.getAttribute('onclick') || '');
    const m = s.match(/requestid=(\d+)/);
    if (!m) continue;
    const cells = Array.from(r.cells).map((c) => c.innerText.trim().replace(/\s+/g, ' '));
    const rec = { requestid: m[1], title: a.innerText.trim().replace(/\s+/g, ' ') };
    headers.forEach((h, i) => { if (h && cells[i] !== undefined && h !== '请求标题') rec[h] = cells[i]; });
    items.push(rec);
  }
  const tm = document.body.innerText.match(/共\s*(\d+)\s*条/);
  return { headers, items, total: tm ? Number(tm[1]) : null, firstId: items[0] ? items[0].requestid : null };
}

async function clickNextPage(frame) {
  const next = await frame.evaluateHandle(() => {
    const cands = Array.from(document.querySelectorAll('a, span, button, input[type="button"]'));
    return cands.find((el) => {
      const txt = (el.innerText || el.value || el.title || '').trim();
      if (!/^(下一页|下页|>)$/.test(txt) && !/next/i.test(el.className || '')) return false;
      const dis = el.disabled || /disable|gray/i.test(el.className || '') || el.getAttribute('disabled') !== null;
      return !dis;
    }) || null;
  });
  const el = next.asElement();
  if (!el) return false;
  await el.click().catch(() => {});
  return true;
}

async function listItems(context, cfg, { source = 'todo', max } = {}) {
  const entry = source === 'handled' ? '/workflow/request/RequestHandled.jsp' : '/workflow/request/RequestView.jsp';
  const page = await lightPage(context);
  try {
    await page.goto(cfg.baseUrl + entry, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (await isLoginPage(page)) throw oaError('SESSION_EXPIRED', 'OA 登录已过期，需要重新登录');
    // OA 有时很慢（实测列表要 60 秒以上才出来），等待上限可在配置里用 pageWaitSeconds 调
    const waitMs = (Number(cfg.pageWaitSeconds) || 90) * 1000;
    const frame = await waitForFrame(page, (f) => /WFSearchResult\.jsp/i.test(f.url()), waitMs);
    if (!frame) throw oaError('LAYOUT_CHANGED', '没有找到待办列表（WFSearchResult.jsp）。OA 页面结构可能变了');
    await frame.waitForSelector('table.ListStyle', { timeout: waitMs }).catch(() => {
      throw oaError('OA_SLOW', `等了 ${waitMs / 1000} 秒列表还没出来，OA 现在可能很慢，稍后再试`);
    });
    // 等数据行出现；列表确实为空时等满 20 秒后照常往下走
    await frame.waitForFunction(() => !!document.querySelector('table.ListStyle a[href*="requestid="], table.ListStyle a[onclick*="requestid="]'),
      null, { timeout: 20000 }).catch(() => {});
    const all = [];
    const seen = new Set();
    let total = null;
    for (let pageNo = 1; pageNo <= 30; pageNo++) {
      const res = await frame.evaluate(extractListInFrame);
      if (total === null) total = res.total;
      for (const it of res.items) if (!seen.has(it.requestid)) { seen.add(it.requestid); all.push(it); }
      if (all.length >= max || (total !== null && all.length >= total)) break;
      const prevFirst = res.firstId;
      if (!(await clickNextPage(frame))) break;
      const changed = await frame.waitForFunction((pf) => {
        const a = document.querySelector('table.ListStyle a[href*="requestid="], table.ListStyle a[onclick*="requestid="]');
        if (!a) return false;
        const m = ((a.getAttribute('href') || '') + (a.getAttribute('onclick') || '')).match(/requestid=(\d+)/);
        return m && m[1] !== pf;
      }, prevFirst, { timeout: 15000 }).then(() => true).catch(() => false);
      if (!changed) break;
    }
    return { items: all.slice(0, max), total };
  } finally {
    await page.close();
  }
}

// ---------- 详情 ----------

function extractDetailInFrame(opts) {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const out = { fields: [], hidden: {}, opinions: '', attachments: 0, pageTitle: document.title || '' };
  const seen = new Set();
  const els = Array.from(document.querySelectorAll('[id^="field"]'));
  const labelOf = (node, isDetailRow) => {
    const cell = node && node.closest('td,th');
    if (!cell) return '';
    if (isDetailRow) {
      const tbl = cell.closest('table');
      const idx = cell.cellIndex;
      if (tbl) {
        for (const r of Array.from(tbl.rows)) {
          if (r.contains(cell)) break;
          const c = r.cells[idx];
          if (c && clean(c.innerText) && !c.querySelector('[id^="field"]')) return clean(c.innerText);
        }
      }
    }
    let prev = cell.previousElementSibling;
    while (prev && !clean(prev.innerText)) prev = prev.previousElementSibling;
    if (prev && !prev.querySelector('[id^="field"]')) return clean(prev.innerText);
    return '';
  };
  for (const el of els) {
    const m = el.id.match(/^field(\d+)(?:_(\d+))?(span)?$/);
    if (!m) continue;
    const key = m[1] + (m[2] !== undefined ? '_' + m[2] : '');
    if (seen.has(key)) continue;
    const span = document.getElementById('field' + key + 'span');
    const input = document.getElementById('field' + key);
    let val = '';
    if (span && clean(span.innerText)) val = clean(span.innerText);
    else if (input) {
      if (input.tagName === 'SELECT') val = input.selectedIndex >= 0 ? clean(input.options[input.selectedIndex].text) : '';
      else if (input.type === 'checkbox') val = input.checked ? '是' : '否';
      else if (input.type !== 'hidden') val = clean(input.value);
    }
    if (!val) continue;
    seen.add(key);
    const isDetailRow = m[2] !== undefined;
    let label = labelOf(span || input, isDetailRow).replace(/[:：*\s]+$/, '');
    if (label.length > 30) label = label.slice(0, 30);
    out.fields.push({ id: key, label: label || ('字段' + m[1]), row: isDetailRow ? Number(m[2]) + 1 : null, value: val });
  }
  for (const n of ['requestid', 'workflowid', 'nodeid', 'formid', 'requestname']) {
    const el = document.querySelector(`input[name="${n}"], input#${n}`);
    if (el && el.value) out.hidden[n] = el.value;
  }
  // 签字意见（泛微 E8 实测结构）：#signall 里每条记录是一个 table.liststyle（操作人、部门、操作、意见正文）
  // 紧跟一个 table.singleSignTbl（头像、操作人、接收人、时间）。接收人只说明交给了谁，不取，省字数
  const signAll = document.getElementById('signall');
  if (signAll) {
    const ts = Array.from(signAll.querySelectorAll('table'));
    const recs = [];
    for (let i = 0; i < ts.length; i++) {
      if (!/liststyle/i.test(ts[i].className)) continue;
      const main = clean(ts[i].innerText);
      const next = ts[i + 1] && /singleSignTbl/.test(ts[i + 1].className) ? ts[i + 1] : null;
      const when = next && next.rows[0] ? (clean(Array.from(next.rows[0].cells).map((c) => c.innerText).join(' ')).match(/\d{4}-\d{1,2}-\d{1,2}( \d{1,2}:\d{2})?/) || [''])[0] : '';
      // 实测 liststyle 里已含“接收人：xx 时间 [节点 / 操作]”：去掉接收人，时间只留到分钟，已有时间就不再补
      const short = main.replace(/接收人[:：].*?(?=\d{4}-\d{1,2}-\d{1,2})/, '').replace(/(\d{4}-\d{1,2}-\d{1,2} \d{1,2}:\d{2}):\d{2}/g, '$1').replace(/\s+/g, ' ').trim();
      if (short) recs.push(when && !/\d{4}-\d{1,2}-\d{1,2}/.test(short) ? `${short}（${when}）` : short);
    }
    if (recs.length) out.opinions = recs.join('；').slice(0, opts.maxOpinionChars || 300);
  }
  // 旧版写法：找表头含“签字意见”或“操作者”的表格，取文字
  const tables = Array.from(document.querySelectorAll('table'));
  const logTbl = tables.filter((t) => t.rows.length > 1 && /签字意见|操作者|处理意见/.test(clean(t.rows[0].innerText)))
    .sort((a, b) => a.innerText.length - b.innerText.length)[0];
  if (logTbl && !out.opinions) out.opinions = clean(logTbl.innerText).slice(0, opts.maxOpinionChars || 300);
  out.attachments = document.querySelectorAll('a[href*="FileDownload"], a[onclick*="FileDownload"], a[onclick*="downloads("], [id^="selectDownload"]').length;
  return out;
}

async function readDetail(context, cfg, requestid) {
  const page = await lightPage(context);
  try {
    await page.goto(`${cfg.baseUrl}/workflow/request/ViewRequest.jsp?requestid=${encodeURIComponent(requestid)}&isovertime=0`,
      { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (await isLoginPage(page)) throw oaError('SESSION_EXPIRED', 'OA 登录已过期，需要重新登录');
    let best = null;
    const end = Date.now() + (Number(cfg.pageWaitSeconds) || 90) * 1000;
    while (Date.now() < end) {
      for (const f of page.frames()) {
        const n = await f.evaluate(() => document.querySelectorAll('[id^="field"]').length).catch(() => 0);
        if (n > 0 && (!best || n > best.n)) best = { f, n };
      }
      if (best) { await page.waitForTimeout(800); break; }
      await page.waitForTimeout(500);
    }
    if (!best) return { fields: [], hidden: {}, opinions: '', attachments: 0, error: '没有读到表单字段' };
    // 等待片刻后再选字段最多的那一层页面
    for (const f of page.frames()) {
      const n = await f.evaluate(() => document.querySelectorAll('[id^="field"]').length).catch(() => 0);
      if (n > best.n) best = { f, n };
    }
    // 签字记录比表单字段晚 9~23 秒才加载（实测），出现了就往下走；设 signWaitSeconds 为 0 可不等
    const signWait = (cfg.signWaitSeconds === undefined ? 30 : Number(cfg.signWaitSeconds)) * 1000;
    if (signWait > 0) {
      // 不能用 waitForFunction：它在页面里依赖 Map，会被泛微改写的 Map 弄坏而立刻失败。改成自己每 0.5 秒查一次
      const until = Date.now() + signWait;
      while (Date.now() < until) {
        const ok = await best.f.evaluate('!!document.querySelector("#signall table.liststyle")').catch(() => false);
        if (ok) break;
        await page.waitForTimeout(500);
      }
    }
    // 泛微表单页改写了全局 Map，Playwright 直接回传对象会得到 undefined；先在页面里转成 JSON 文本再解析
    const opts = JSON.stringify({ maxOpinionChars: cfg.maxOpinionChars });
    const text = await best.f.evaluate(`JSON.stringify((${extractDetailInFrame.toString()})(${opts}))`);
    const out = text ? JSON.parse(text) : null;
    if (!out || !Array.isArray(out.fields)) return { fields: [], hidden: {}, opinions: '', attachments: 0, error: '表单内容没有传回来' };
    if (!out.fields.length) out.error = '表单里没有读到有内容的字段';
    return out;
  } finally {
    await page.close();
  }
}

module.exports = { oaError, isLoginUrl, launch, newContext, saveState, ensureSession, interactiveLogin, listItems, readDetail, extractListInFrame, extractDetailInFrame };
