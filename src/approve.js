'use strict';
// 按白名单在泛微 E8 里填写签字意见，并（可选）点“批准”。见 GitHub issue #2。
//
// 规则文件 ~/.oa-approve/rules.md：每条规则一行，以 R 编号开头，例如
//   R04 请假：天数 ≤ 3 天，且类型是年假或调休 → 同意。意见：“同意。” [自动]
// 行尾带 [自动] 的规则才允许程序自动提交。规则由用户自己（或通过 ChatGPT）维护，后果由用户负责。
//
// 程序在提交前自己核对，不依赖 ChatGPT：
//   建议是“同意”；命中的规则至少一条，而且每一条都在规则文件里、都带 [自动]；意见不为空；
//   这张单据的详情读到了（摘要里没有“详情未读到”）；页面上有“批准”按钮，requestid 对得上。
// 任何一条不满足就不提交，只给建议。
const fs = require('fs');
const { log } = require('./log');

const AUTO_MARK = /[［\[]\s*自动\s*[］\]]\s*$/;

// 读出规则：{ R04: { auto: true, text: '...' } }
function parseRules(text) {
  const rules = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s*[-*]\s*/, '').replace(/\s+$/, '');
    const m = line.match(/^(R\d+)\b/i);
    if (!m) continue;
    rules[m[1].toUpperCase()] = { auto: AUTO_MARK.test(line), text: line };
  }
  return rules;
}

function loadRules(file) {
  if (!fs.existsSync(file)) return {};
  return parseRules(fs.readFileSync(file, 'utf8'));
}

// 判断一条 ChatGPT 结果能不能自动提交。result 是 apply 存下的格式 { decision, rules, comment }
// （rules 是“R01；R02”这样的字符串）。返回 { ok, why }
function checkAuto(result, rules, item) {
  if (!result) return { ok: false, why: '没有 ChatGPT 的建议' };
  const decision = String(result.decision || result['建议'] || '').replace(/\s/g, '');
  if (decision !== '同意') return { ok: false, why: `建议是“${decision || '空'}”，不是“同意”` };
  const raw = Array.isArray(result.rules || result['规则']) ? (result.rules || result['规则']).join(',') : String(result.rules || result['规则'] || '');
  // 每个片段都必须是规范的规则编号（R 加数字，和规则文件里写法一致）；有任何认不出的片段就不放行，
  // 防止“R04；R02（金额超限）”这种写法把 R02 漏掉
  const parts = raw.split(/[；;,，、]+/).map((r) => r.replace(/\s+/g, '')).filter(Boolean);
  if (!parts.length) return { ok: false, why: '没有写命中哪条规则' };
  const bad = parts.find((r) => !/^R\d+$/i.test(r));
  if (bad) return { ok: false, why: `规则编号“${bad}”写法认不出` };
  const ids = parts.map((r) => r.toUpperCase());
  for (const id of ids) {
    if (!rules[id]) return { ok: false, why: `规则 ${id} 不在规则文件里` };
    if (!rules[id].auto) return { ok: false, why: `规则 ${id} 没有标 [自动]` };
  }
  if (!String(result.comment || result['意见'] || '').replace(/\s/g, '')) return { ok: false, why: '签字意见是空的' };
  if (!item || item.detailOk !== true) return { ok: false, why: '这张单据的详情没读到（或摘要是旧版本生成的）' };
  return { ok: true, why: `命中 ${ids.join('、')}（[自动]）` };
}

// ---------- 页面操作（在 OA 页面里运行的代码不用 trim/Map/Set：E8 会改写它们；
// 也不直接返回对象：E8 改写 Map 后，对象传回来会变成 undefined，一律返回字符串或数字） ----------

// 打开单据，等到意见编辑器和“批准”按钮都出现。返回 { page, body, top }
async function openForApproval(context, cfg, requestid) {
  const page = await context.newPage();
  const url = new URL(`/workflow/request/ViewRequest.jsp?requestid=${encodeURIComponent(requestid)}`, cfg.baseUrl).href;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: (cfg.pageWaitSeconds || 90) * 1000 });
  const until = Date.now() + (cfg.pageWaitSeconds || 90) * 1000;
  while (Date.now() < until) {
    for (const f of page.frames()) {
      const ok = await f.evaluate(`(function(){
        var r = document.getElementsByName('requestid')[0];
        return typeof UE !== 'undefined' && !!UE.instants && !!document.getElementsByName('remark')[0] && !!r && r.value === ${JSON.stringify(String(requestid))};
      })()`).catch(() => false);
      if (ok) {
        const top = f.parentFrame() || page.mainFrame();
        return { page, body: f, top };
      }
    }
    await page.waitForTimeout(1000);
  }
  await page.close().catch(() => {});
  return null;
}

// 找“批准”按钮：外层框架里 onclick 调 doSubmitNoBack（或 doSubmit）的按钮。返回它在页面里的序号，没有返回 -1
const FIND_APPROVE = `(function(){
  var els = document.querySelectorAll('input[type=button], button');
  for (var i = 0; i < els.length; i++) {
    var e = els[i];
    var t = String(e.value || e.textContent || '').replace(/\\s+/g, '');
    var oc = e.getAttribute('onclick') || '';
    if (t === '批准' && /doSubmit/.test(oc)) return i;
  }
  return -1;
})()`;

async function hasApproveButton(top) {
  return (await top.evaluate(FIND_APPROVE).catch(() => -1)) >= 0;
}

// 把意见写进签字意见编辑器（UEditor），并读回核对。编辑器是点开“签字意见”后才初始化的，
// 所以先展开，再等它就绪（最多 30 秒），写入后读回比对。成功返回 true
async function fillRemark(body, text, waitMs = 30000) {
  const want = String(text);
  await body.evaluate(`(function(){ try { if (typeof initRemark === 'function') initRemark(); } catch (e) {} })()`).catch(() => {});
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    const got = await body.evaluate(`(function(){
      var ed = null;
      for (var k in UE.instants) { if (UE.instants[k] && UE.instants[k].key === 'remark') { ed = UE.instants[k]; break; } }
      if (!ed || !ed.isReady || !ed.body) return null;
      ed.setContent(${JSON.stringify(want)});
      try { ed.sync(); } catch (e) {}
      var ta = document.getElementsByName('remark')[0];
      return JSON.stringify({ editor: ed.getContentTxt(), field: ta ? ta.value : '' });
    })()`).then((t) => (t ? JSON.parse(t) : null)).catch(() => null);
    const norm = (v) => String(v || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\s/g, '');
    if (got && norm(got.editor) === norm(want) && norm(got.field).includes(norm(want))) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const OK_CONFIRM = (m) => /(确定|确认|是否)/.test(m) && /(提交|批准)/.test(m);

// E8 点“批准”后可能弹出页面自己画的提示层（不是浏览器的 confirm），例如“信息确认：可用预算余额不足”。
// 找出所有框架里看得见的提示层，返回 JSON 字符串 [{ text, buttons: [按钮文字] }]
const FIND_LAYERS = `(function(){
  var out = [];
  var els = document.querySelectorAll('div, table');
  for (var i = 0; i < els.length; i++) {
    var e = els[i];
    var cs = getComputedStyle(e);
    var z = parseInt(cs.zIndex, 10) || 0;
    if (z < 1000 || cs.display === 'none' || cs.visibility === 'hidden' || e.offsetWidth < 100) continue;
    var text = String(e.innerText || '').replace(/\\s+/g, ' ');
    if (!/信息确认|提示|警告|确认/.test(text)) continue;
    var bs = e.querySelectorAll('input[type=button], button, a, span');
    var names = [];
    for (var j = 0; j < bs.length; j++) {
      var t = String(bs[j].value || bs[j].textContent || '').replace(/\\s+/g, '');
      if (t && t.length <= 6 && bs[j].offsetWidth > 0) names.push(t);
    }
    out.push({ text: text.slice(0, 400), buttons: names });
  }
  return JSON.stringify(out);
})()`;

// 在提示层里点“确定/继续”一类的按钮。只点层里看得见的、文字完全匹配的按钮
const CLICK_LAYER_OK = `(function(){
  var ok = /^(确定|继续|继续提交|是|确认)$/;
  var els = document.querySelectorAll('div, table');
  for (var i = 0; i < els.length; i++) {
    var e = els[i];
    var cs = getComputedStyle(e);
    if ((parseInt(cs.zIndex, 10) || 0) < 1000 || cs.display === 'none' || cs.visibility === 'hidden' || e.offsetWidth < 100) continue;
    if (!/信息确认|提示|警告|确认/.test(String(e.innerText || ''))) continue;
    var bs = e.querySelectorAll('input[type=button], button, a, span');
    for (var j = 0; j < bs.length; j++) {
      var t = String(bs[j].value || bs[j].textContent || '').replace(/\\s+/g, '');
      if (ok.test(t) && bs[j].offsetWidth > 0) { bs[j].click(); return t; }
    }
  }
  return '';
})()`;

async function readLayers(page) {
  const all = [];
  for (const f of page.frames()) {
    const t = await f.evaluate(FIND_LAYERS).catch(() => '');
    if (!t) continue;
    try { for (const l of JSON.parse(t)) if (l.text.replace(/\s/g, '')) all.push({ frame: f, ...l }); } catch (_) {}
  }
  return all;
}

// 点“批准”并确认结果。页面弹出的确认框只接受“确定提交/批准”一类的 confirm，其他一律取消并报错。
// 返回 { ok: true } 或 { ok: false, why, stop }；stop 为 true 表示遇到意外，整批都应停下
async function clickApprove(page, top, cfg) {
  const dialogs = [];
  const onDialog = async (d) => {
    const msg = d.message();
    const okd = d.type() === 'confirm' && OK_CONFIRM(msg);
    dialogs.push({ msg, ok: okd });
    if (okd) await d.accept().catch(() => {});
    else await d.dismiss().catch(() => {});
  };
  page.on('dialog', onDialog);
  try {
    const idx = await top.evaluate(FIND_APPROVE).catch(() => -1);
    if (idx < 0) return { ok: false, why: '页面上没有“批准”按钮' };
    const btn = (await top.$$('input[type=button], button'))[idx];
    const label = btn ? await btn.evaluate((e) => String(e.value || e.textContent || '').replace(/\s+/g, '') + '|' + (e.getAttribute('onclick') || '')).catch(() => '') : '';
    if (!/^批准\|.*doSubmit/.test(label)) return { ok: false, why: '找到的按钮不是“批准”，没有点', stop: true };
    const before = page.url();
    // E8 的真“批准”按钮藏在隐藏的表格里（尺寸为 0），页面顶部看得见的“批准”只是把点击转给它。
    // 所以不能像人一样点它，直接触发它自己的 onclick（和点顶部按钮效果相同）
    await btn.evaluate((e) => { e.click(); });
    // 提交后 E8 会关闭表单或跳到别的页面。只有明确看到“按钮没了”或“地址变了”才算提交；
    // 框架被销毁导致读不到时，记为“不确定”，交给后面的待办核对
    const until = Date.now() + (cfg.pageWaitSeconds || 90) * 1000;
    let unsure = false;
    const accept = (cfg.approveAcceptWarnings || []).filter(Boolean);
    const accepted = [];
    while (Date.now() < until) {
      await page.waitForTimeout(1500);
      const odd = dialogs.find((x) => !x.ok);
      if (odd) return { ok: false, why: `页面提示：${odd.msg.slice(0, 80)}`, stop: true };
      // 页面自己画的提示层：内容命中“允许自动确认的警告”（approveAcceptWarnings）才点“确定”，否则把原文报给用户
      const layers = (await readLayers(page)).filter((l) => !accepted.includes(l.text));
      if (layers.length) {
        const l = layers[0];
        const hit = accept.find((k) => l.text.includes(k));
        if (!hit) return { ok: false, why: `OA 提示：${l.text.slice(0, 200)}`, stop: true };
        const clicked = await l.frame.evaluate(CLICK_LAYER_OK).catch(() => '');
        if (!clicked) return { ok: false, why: `OA 提示里没找到“确定”按钮：${l.text.slice(0, 120)}`, stop: true };
        accepted.push(l.text);
        log(`OA 提示“${hit}”，按设置确认继续（点了“${clicked}”）`);
        continue;
      }
      if (page.isClosed()) return { ok: true, unsure: true };
      if (page.url() !== before) return { ok: true };
      let still;
      try { still = await top.evaluate(FIND_APPROVE); } catch (_) { unsure = true; continue; }
      if (still < 0) return { ok: true };
    }
    if (unsure) return { ok: true, unsure: true };
    return { ok: false, why: '点了“批准”之后页面没有变化', stop: true };
  } finally {
    page.off('dialog', onDialog);
  }
}

// 回头核对：这条单据已经不在待办里（读完整个待办列表），签字记录里有这次的意见
async function verifyApproved(context, cfg, requestid, text, oa) {
  const { items, total } = await oa.listItems(context, cfg, { source: 'todo', max: 1000 });
  if (total !== null && total > items.length) return { ok: false, why: `待办共 ${total} 条，只读到 ${items.length} 条，没法确认，请到 OA 里看一眼` };
  if (items.some((i) => String(i.requestid) === String(requestid))) return { ok: false, why: '单据还在待办里，请到 OA 里看一眼' };
  let d = null;
  try { d = await oa.readDetail(context, cfg, requestid); } catch (_) { /* 读不到详情不影响“已离开待办”的结论 */ }
  const want = String(text).replace(/\s/g, '').slice(0, 10);
  if (d && want && String(d.opinions || '').replace(/\s/g, '').includes(want)) return { ok: true, why: '已不在待办，签字记录里有这条意见' };
  return { ok: true, why: '已不在待办；签字记录里暂时没看到这条意见，请到 OA 里看一眼' };
}

// 处理一张单据。mode：'fill' 只填（页面留给用户自己点），'submit' 填好并点“批准”。
// 返回 { ok, why, stop?, page? }
async function approveOne(context, cfg, requestid, text, { mode, oa }) {
  const opened = await openForApproval(context, cfg, requestid);
  if (!opened) return { ok: false, why: '单据没打开，或页面上没有签字意见框' };
  const { page, body, top } = opened;
  let keep = false;
  try {
    if (!(await hasApproveButton(top))) return { ok: false, why: '页面上没有“批准”按钮（可能已经处理过）' };
    if (!(await fillRemark(body, text))) return { ok: false, why: '意见没填进去' };
    if (mode !== 'submit') { keep = true; return { ok: true, why: '已填好意见，等你自己点“批准”', page }; }
    const r = await clickApprove(page, top, cfg);
    if (!r.ok) return r;
    const v = await verifyApproved(context, cfg, requestid, text, oa);
    log(`自动批准 ${requestid}：${v.why}`);
    return v.ok ? v : { ...v, stop: true };
  } finally {
    if (!keep) await page.close().catch(() => {});
  }
}

module.exports = { FIND_LAYERS, CLICK_LAYER_OK, readLayers, parseRules, loadRules, checkAuto, approveOne, openForApproval, fillRemark, hasApproveButton, clickApprove, verifyApproved, FIND_APPROVE, OK_CONFIRM };
