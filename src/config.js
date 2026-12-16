'use strict';
// 配置与本机数据目录。个人数据全部放在 ~/.oa-approve/，不放在程序目录里。
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOME_DIR = process.env.OA_APPROVE_HOME || path.join(os.homedir(), '.oa-approve');
const PATHS = {
  home: HOME_DIR,
  config: path.join(HOME_DIR, 'config.json'),
  state: path.join(HOME_DIR, 'session-state.json'), // 登录后的 cookie，只在本机
  out: path.join(HOME_DIR, 'out'),
  latest: path.join(HOME_DIR, 'out', 'latest.json'),
  logs: path.join(HOME_DIR, 'logs'),
  lock: path.join(HOME_DIR, 'run.lock'),
  secretWin: path.join(HOME_DIR, 'password.dpapi'), // 仅 Windows：用当前用户的 DPAPI 加密
  status: path.join(HOME_DIR, 'last-run.json'),
  rules: path.join(HOME_DIR, 'rules.md'), // 审批规则；行尾带 [自动] 的规则允许自动提交
  history: path.join(HOME_DIR, 'history'), // 历史已办收集结果（history.csv）
  approvedLog: path.join(HOME_DIR, 'logs', 'approved.csv'), // 每次自动操作一行
};

const REPO_DIR = path.resolve(__dirname, '..');
const EXAMPLE = path.join(REPO_DIR, 'config.example.json');

function ensureDirs() {
  for (const d of [PATHS.home, PATHS.out, PATHS.logs, PATHS.history]) fs.mkdirSync(d, { recursive: true });
}

function stripComments(text) {
  // 去掉开头的 BOM：Windows 记事本保存 UTF-8 时可能加上，JSON.parse 不认
  return text.replace(/^\uFEFF/, '').replace(/^\s*\/\/.*$/gm, '');
}

function loadConfig({ allowMissing = false } = {}) {
  ensureDirs();
  const defaults = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
  if (!fs.existsSync(PATHS.config)) {
    if (allowMissing) return { ...defaults, _missing: true };
    const err = new Error(`还没有配置文件。请先运行：oa-approve init`);
    err.code = 'NO_CONFIG';
    throw err;
  }
  let user;
  try {
    user = JSON.parse(stripComments(fs.readFileSync(PATHS.config, 'utf8')));
  } catch (e) {
    const err = new Error(`配置文件格式有误（${PATHS.config}）：${e.message}`);
    err.code = 'BAD_CONFIG';
    throw err;
  }
  const cfg = { ...defaults, ...user };
  cfg.baseUrl = String(cfg.baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(cfg.baseUrl)) {
    const err = new Error('配置里的 baseUrl 要以 http:// 或 https:// 开头');
    err.code = 'BAD_CONFIG';
    throw err;
  }
  if (/\boa\.example\.com\b/.test(cfg.baseUrl)) {
    const err = new Error(`配置里的 baseUrl 还是示例地址。请运行 oa-approve init --url 你们OA的地址，或直接编辑 ${PATHS.config}`);
    err.code = 'BAD_CONFIG';
    throw err;
  }
  cfg.batchSize = Math.max(1, Math.min(30, Number(cfg.batchSize) || 10));
  cfg.maxItems = Math.max(1, Math.min(500, Number(cfg.maxItems) || 60));
  return cfg;
}

// 生成或更新配置。url、user 可选：给了就写进去，没给就保留原值。
function initConfig({ url, user } = {}) {
  ensureDirs();
  const existed = fs.existsSync(PATHS.config);
  const cfg = existed ? JSON.parse(stripComments(fs.readFileSync(PATHS.config, 'utf8'))) : JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
  if (url) {
    const u = new URL(/^https?:\/\//.test(url) ? url : 'http://' + url);
    cfg.baseUrl = u.origin; // 只取协议+主机+端口，登录页路径用 loginPath
  }
  if (user !== undefined && user !== true) cfg.username = String(user);
  if (!existed || url || (user !== undefined && user !== true)) fs.writeFileSync(PATHS.config, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
  return { created: !existed, path: PATHS.config, cfg };
}

module.exports = { PATHS, REPO_DIR, ensureDirs, loadConfig, initConfig };
