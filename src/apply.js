'use strict';
// 读回 ChatGPT 的结果，和本次摘要对上号，生成一个本地网页：每条单据的建议、理由、意见草稿，
// 意见旁边有“复制”按钮，标题点开就是 OA 里的这条单据。提交仍由本人在 OA 里点。
const fs = require('fs');
const path = require('path');

const KEYMAP = {
  id: ['id', 'requestid', '编号', '单据'],
  decision: ['建议', 'decision', '结论'],
  rules: ['规则', 'rules', 'rule', '命中规则'],
  reason: ['理由', 'reason', 'reasons'],
  comment: ['意见', 'comment', '签字意见', '意见草稿'],
};

function pick(obj, keys) {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null) return Array.isArray(obj[k]) ? obj[k].join('；') : String(obj[k]);
  return '';
}

function parseResults(text) {
  const out = [];
  const errors = [];
  const src = String(text || '').replace(/\r/g, '');
  const start = src.indexOf('===结果开始===');
  const body = start >= 0 ? src.slice(start) : src;
  for (const raw of body.split('\n')) {
    const line = raw.trim().replace(/^[-*]\s+/, '').replace(/,$/, '');
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const o = JSON.parse(line);
      const id = pick(o, KEYMAP.id).replace(/^#/, '').trim();
      if (!/^\d+$/.test(id)) { errors.push(line.slice(0, 60)); continue; }
      out.push({ id, decision: pick(o, KEYMAP.decision), rules: pick(o, KEYMAP.rules), reason: pick(o, KEYMAP.reason), comment: pick(o, KEYMAP.comment) });
    } catch (_) { errors.push(line.slice(0, 60)); }
  }
  return { results: out, errors };
}

function mergeResults(runDir, results) {
  const f = path.join(runDir, 'results.json');
  const old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
  for (const r of results) old[r.id] = r;
  fs.writeFileSync(f, JSON.stringify(old, null, 2), 'utf8');
  return old;
}

const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function badge(decision) {
  const d = decision || '';
  const cls = /同意/.test(d) ? 'ok' : /退回|驳回/.test(d) ? 'no' : /补充/.test(d) ? 'more' : 'me';
  return `<span class="badge ${cls}">${esc(d || '待结果')}</span>`;
}

function buildReport(meta, resultsById) {
  const rows = meta.items.map((it) => {
    const r = resultsById[it.requestid];
    const link = `${meta.baseUrl}/workflow/request/ViewRequest.jsp?requestid=${encodeURIComponent(it.requestid)}&isovertime=0`;
    const comment = r ? r.comment : '';
    return `<tr>
  <td><a href="${esc(link)}" target="_blank" rel="noopener">${esc(it.title || it.requestid)}</a><div class="sub">${esc(it.workflow)} · #${esc(it.requestid)}</div></td>
  <td>${r ? badge(r.decision) : '<span class="badge wait">待结果</span>'}<div class="sub">${esc(r ? r.rules : '')}</div></td>
  <td>${esc(r ? r.reason : '')}</td>
  <td>${comment ? `<div class="cm">${esc(comment)}</div><button data-c="${esc(comment)}">复制意见</button>` : ''}</td>
</tr>`;
  }).join('\n');
  const done = meta.items.filter((it) => resultsById[it.requestid]).length;
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>OA 审批建议</title>
<style>
body{font:14px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:24px;color:#222}
h1{font-size:18px;margin:0 0 4px} .note{color:#666;margin-bottom:16px}
table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #e5e5e5;padding:8px;vertical-align:top;text-align:left}
th{background:#f6f6f6;font-weight:600} .sub{color:#888;font-size:12px}
.badge{display:inline-block;padding:1px 8px;border-radius:10px;font-size:12px;background:#eee}
.ok{background:#d8f3dc}.no{background:#ffd6d6}.more{background:#fff1c2}.me{background:#dde7ff}.wait{background:#eee;color:#888}
.cm{margin-bottom:4px} button{font-size:12px;padding:2px 8px;cursor:pointer}
</style></head><body>
<h1>OA 审批建议</h1>
<div class="note">共 ${meta.items.length} 条，已有建议 ${done} 条。建议由 ChatGPT 按你的规则给出，只供参考；请在 OA 里打开单据核对后自己提交。</div>
<table><thead><tr><th>单据</th><th>建议</th><th>理由</th><th>签字意见草稿</th></tr></thead><tbody>
${rows}
</tbody></table>
<script>
document.querySelectorAll('button[data-c]').forEach(function(b){b.addEventListener('click',function(){
  var t=b.getAttribute('data-c');
  function ok(){b.textContent='已复制';setTimeout(function(){b.textContent='复制意见'},1500)}
  if(navigator.clipboard&&window.isSecureContext){navigator.clipboard.writeText(t).then(ok,fallback)}else{fallback()}
  function fallback(){var a=document.createElement('textarea');a.value=t;document.body.appendChild(a);a.select();document.execCommand('copy');a.remove();ok()}
})});
</script></body></html>`;
}

function writeReport(meta, resultsById) {
  const f = path.join(meta.dir, 'report.html');
  fs.writeFileSync(f, buildReport(meta, resultsById), 'utf8');
  return f;
}

module.exports = { parseResults, mergeResults, buildReport, writeReport };
