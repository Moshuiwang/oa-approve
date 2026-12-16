'use strict';
// 历史已办单据收集：把已办列表（可选加上详情里的签字记录）存成本机 CSV。
// 只放在本机 ~/.oa-approve/history/，不会发给任何外部服务。
const fs = require('fs');
const path = require('path');

const COLUMNS = ['单据编号', '工作流', '标题', '创建人', '接收日期', '当前节点', '流程状态', '未操作者', '收集时间', '签字记录'];

// 流程状态：只根据列表上能看到的信息推断，推断不出就写“未知”
function deriveStatus(node, pending) {
  if (/归档|结束/.test(String(node || ''))) return '已归档';
  if (String(pending || '').replace(/\s+/g, '') !== '') return '审批中';
  return '未知';
}

// Excel 会把以 = + - @ 开头的单元格当公式执行；前面加单引号，让它按文字显示
function guardFormula(v) {
  const s = String(v == null ? '' : v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}
function unguardFormula(s) {
  return /^'[=+\-@\t\r]/.test(s) ? s.slice(1) : s;
}

function csvCell(v) {
  const s = guardFormula(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows) {
  const lines = [COLUMNS.join(',')];
  for (const r of rows) lines.push(COLUMNS.map((c) => csvCell(r[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n'; // BOM：让 Excel 按 UTF-8 打开
}

// 解析 CSV（支持引号、逗号、换行）。返回二维数组
function parseCsv(text) {
  text = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

function readHistory(file) {
  if (!fs.existsSync(file)) return [];
  const t = parseCsv(fs.readFileSync(file, 'utf8'));
  if (!t.length) return [];
  const head = t[0];
  return t.slice(1).map((cells) => {
    const o = {};
    head.forEach((h, i) => { o[h] = unguardFormula(cells[i] || ''); });
    return o;
  }).filter((o) => o['单据编号']);
}

// 先写临时文件再改名，写到一半被打断也不会弄坏已有的 CSV
// 目标文件被 Excel 打开时 Windows 不让覆盖（EPERM/EBUSY）：重试几次，仍不行就返回 false，不中断收集，
// 数据还在内存里，下次写成功时一并写进去
function writeHistory(file, rows) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, toCsv(rows), 'utf8');
  for (let i = 0; i < 5; i++) {
    try { fs.renameSync(tmp, file); return true; } catch (e) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      const until = Date.now() + 400; while (Date.now() < until) { /* 等一下再试 */ }
    }
  }
  fs.rmSync(tmp, { force: true });
  return false;
}

// 把这次读到的列表并进已有记录：节点、状态、未操作者每次都以列表为准刷新；
// 已有的签字记录保留。列表里有的排前面（新到旧），列表里没出现的旧记录接在后面。
function mergeList(existing, items, now) {
  const old = new Map(existing.map((r) => [r['单据编号'], r]));
  const seen = new Set();
  const out = [];
  for (const it of items) {
    const id = String(it.requestid);
    seen.add(id);
    const prev = old.get(id) || {};
    out.push({
      '单据编号': id,
      '工作流': it['工作流'] || prev['工作流'] || '',
      '标题': it.title || prev['标题'] || '',
      '创建人': it['创建人'] || prev['创建人'] || '',
      '接收日期': it['接收日期'] || prev['接收日期'] || '',
      '当前节点': it['当前节点'] || '',
      '流程状态': deriveStatus(it['当前节点'], it['未操作者']),
      '未操作者': it['未操作者'] || '',
      '收集时间': now,
      '签字记录': prev['签字记录'] || '',
    });
  }
  for (const r of existing) if (!seen.has(r['单据编号'])) out.push(r);
  return out;
}

// 接收日期形如 2026-12-16 17:12:33；只比较前 10 位
function olderThan(dateText, since) {
  const d = String(dateText || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d < since;
}

module.exports = { COLUMNS, deriveStatus, guardFormula, csvCell, toCsv, parseCsv, readHistory, writeHistory, mergeList, olderThan };
