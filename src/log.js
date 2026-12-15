'use strict';
// 简单日志：写到 ~/.oa-approve/logs/日期.log，同时输出到终端。不记录密码和单据内容。
const fs = require('fs');
const path = require('path');
const { PATHS, ensureDirs } = require('./config');

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${today()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

let quiet = false;
function setQuiet(q) { quiet = q; }

function log(...args) {
  const line = `[${stamp()}] ${args.join(' ')}`;
  if (!quiet) console.log(args.join(' '));
  try {
    ensureDirs();
    fs.appendFileSync(path.join(PATHS.logs, `${today()}.log`), line + '\n');
  } catch (_) { /* 日志写失败不影响主流程 */ }
}

module.exports = { log, setQuiet, today, stamp };
