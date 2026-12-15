'use strict';
// 定时启动：Mac 用 launchd（~/Library/LaunchAgents），Windows 用“任务计划程序”。
// 定时任务以后台方式运行 run --scheduled，不弹窗口；结果用系统通知告诉用户。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IS_MAC, IS_WIN, run } = require('./platform');
const { PATHS, REPO_DIR } = require('./config');

const BIN = path.join(REPO_DIR, 'bin', 'oa-approve.js');
const LABEL_PREFIX = 'com.oa-approve.run.';
const WIN_FOLDER = 'OA-Approve';

function parseTimes(list) {
  const times = [];
  for (const t of list) {
    const m = String(t).match(/^(\d{1,2}):(\d{2})$/);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`时间格式应为 时:分，例如 08:30，收到：${t}`);
    times.push({ h: Number(m[1]), m: Number(m[2]), tag: m[1].padStart(2, '0') + m[2] });
  }
  if (!times.length) throw new Error('请给出至少一个时间，例如：oa-approve schedule add 08:30 13:30');
  return times;
}

// ---------- Mac ----------
function macAgentsDir() { return path.join(os.homedir(), 'Library', 'LaunchAgents'); }

function plistFor(t, weekdays) {
  const intervals = weekdays
    ? [1, 2, 3, 4, 5].map((w) => `<dict><key>Weekday</key><integer>${w}</integer><key>Hour</key><integer>${t.h}</integer><key>Minute</key><integer>${t.m}</integer></dict>`).join('')
    : `<dict><key>Hour</key><integer>${t.h}</integer><key>Minute</key><integer>${t.m}</integer></dict>`;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL_PREFIX}${t.tag}</string>
<key>ProgramArguments</key><array><string>${esc(process.execPath)}</string><string>${esc(BIN)}</string><string>run</string><string>--scheduled</string></array>
<key>StartCalendarInterval</key><array>${intervals}</array>
<key>StandardOutPath</key><string>${esc(path.join(PATHS.logs, 'launchd.out.log'))}</string>
<key>StandardErrorPath</key><string>${esc(path.join(PATHS.logs, 'launchd.err.log'))}</string>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
</dict></plist>
`;
}

async function macAdd(times, weekdays) {
  fs.mkdirSync(macAgentsDir(), { recursive: true });
  const uid = process.getuid();
  for (const t of times) {
    const label = LABEL_PREFIX + t.tag;
    const file = path.join(macAgentsDir(), `${label}.plist`);
    try { await run('launchctl', ['bootout', `gui/${uid}/${label}`]); } catch (_) {}
    fs.writeFileSync(file, plistFor(t, weekdays), 'utf8');
    try { await run('launchctl', ['bootstrap', `gui/${uid}`, file]); }
    catch (_) { await run('launchctl', ['load', '-w', file]); }
  }
}

function macList() {
  if (!fs.existsSync(macAgentsDir())) return [];
  return fs.readdirSync(macAgentsDir()).filter((f) => f.startsWith(LABEL_PREFIX)).map((f) => {
    const tag = f.slice(LABEL_PREFIX.length).replace('.plist', '');
    const wk = /Weekday/.test(fs.readFileSync(path.join(macAgentsDir(), f), 'utf8'));
    return `${tag.slice(0, 2)}:${tag.slice(2)}${wk ? '（周一至周五）' : '（每天）'}`;
  });
}

async function macRemove(times) {
  const uid = process.getuid();
  const tags = times ? times.map((t) => t.tag) : macList().map((s) => s.slice(0, 5).replace(':', ''));
  for (const tag of tags) {
    const label = LABEL_PREFIX + tag;
    try { await run('launchctl', ['bootout', `gui/${uid}/${label}`]); } catch (_) {}
    fs.rmSync(path.join(macAgentsDir(), `${label}.plist`), { force: true });
  }
}

// ---------- Windows ----------
function winTaskName(tag) { return `\\${WIN_FOLDER}\\run-${tag}`; }

async function winAdd(times, weekdays) {
  const vbs = path.join(REPO_DIR, 'launchers', 'windows', 'run-hidden.vbs');
  const tr = `wscript.exe "${vbs}" "${process.execPath}" "${BIN}" run --scheduled`;
  if (tr.length > 261) throw new Error('程序所在路径太长，Windows 任务计划放不下。请把程序文件夹放到较短的路径，例如 C:\\oa-approve');
  for (const t of times) {
    const args = ['/Create', '/F', '/TN', winTaskName(t.tag), '/TR', tr, '/ST', `${String(t.h).padStart(2, '0')}:${String(t.m).padStart(2, '0')}`];
    if (weekdays) args.push('/SC', 'WEEKLY', '/D', 'MON,TUE,WED,THU,FRI'); else args.push('/SC', 'DAILY');
    await run('schtasks.exe', args);
  }
}

async function winList() {
  let out = '';
  try { out = await run('schtasks.exe', ['/Query', '/FO', 'CSV', '/NH']); } catch (_) { return []; }
  return [...new Set(out.split(/\r?\n/).map((l) => (l.match(/"\\OA-Approve\\run-(\d{4})"/) || [])[1]).filter(Boolean))]
    .map((tag) => `${tag.slice(0, 2)}:${tag.slice(2)}`);
}

async function winRemove(times) {
  const tags = times ? times.map((t) => t.tag) : (await winList()).map((s) => s.replace(':', ''));
  for (const tag of tags) { try { await run('schtasks.exe', ['/Delete', '/F', '/TN', winTaskName(tag)]); } catch (_) {} }
}

// ---------- 对外 ----------
async function add(list, { weekdays = false } = {}) {
  const times = parseTimes(list);
  if (IS_MAC) return macAdd(times, weekdays);
  if (IS_WIN) return winAdd(times, weekdays);
  throw new Error('定时启动只支持 Windows 和 Mac');
}
async function list() { if (IS_MAC) return macList(); if (IS_WIN) return winList(); return []; }
async function remove(listArg) {
  const times = listArg && listArg.length ? parseTimes(listArg) : null;
  if (IS_MAC) return macRemove(times);
  if (IS_WIN) return winRemove(times);
}

module.exports = { add, list, remove, parseTimes, plistFor };
