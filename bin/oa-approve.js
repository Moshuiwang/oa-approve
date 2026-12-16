#!/usr/bin/env node
'use strict';
// OA 审批助手命令行入口。所有命令只读 OA，不提交、不审批、不新建。
const fs = require('fs');
const path = require('path');
const { PATHS, loadConfig, initConfig, ensureDirs } = require('../src/config');
const { log, setQuiet } = require('../src/log');
const platform = require('../src/platform');

const HELP = `OA 审批助手（只读 OA，提交由本人完成）

常用命令：
  oa-approve init --url OA地址 [--user 账号]   生成配置文件 ~/.oa-approve/config.json
  oa-approve login                打开浏览器窗口，本人登录 OA，保存登录状态
  oa-approve run [选项]           后台读取待办，生成摘要（不占屏幕）
      --copy                      完成后把第 1 批摘要复制到剪贴板
      --max 数量                  最多读取多少条（默认取配置 maxItems）
      --source todo|handled       读待办（默认）或已办（测试用）
      --no-detail                 只读列表，不打开详情
  oa-approve copy [批次号]        把最近一次摘要的某一批复制到剪贴板（默认第 1 批）
  oa-approve apply [文件]         读入 ChatGPT 的结果（默认从剪贴板），生成建议网页并打开
  oa-approve report               重新打开最近一次的建议网页
  oa-approve schedule add 08:30 [13:30 ...] [--weekdays]   设置定时运行
  oa-approve schedule list        查看定时
  oa-approve schedule remove [时间]  删除定时（不写时间则全部删除）
  oa-approve password set         把 OA 密码存进系统钥匙串（可选，用于定时运行时自动登录）
  oa-approve password remove      删除保存的密码
  oa-approve status               查看上次运行结果和定时设置
  oa-approve doctor               检查安装是否完整
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (['max', 'source', 'url', 'user'].includes(k) && next !== undefined) { args[k] = next; i++; } else args[k] = true;
    } else args._.push(a);
  }
  return args;
}

function writeStatus(obj) {
  ensureDirs();
  fs.writeFileSync(PATHS.status, JSON.stringify({ at: new Date().toISOString(), ...obj }, null, 2), 'utf8');
}

function acquireLock() {
  ensureDirs();
  if (fs.existsSync(PATHS.lock)) {
    const age = Date.now() - fs.statSync(PATHS.lock).mtimeMs;
    // 上次运行被 Ctrl+C 或关窗口打断时锁会留下；记录的进程已经不在了，就当没有锁
    const pid = Number(fs.readFileSync(PATHS.lock, 'utf8'));
    let alive = false;
    try { if (pid) { process.kill(pid, 0); alive = true; } } catch (e) { alive = e.code === 'EPERM'; }
    if (alive && age < 30 * 60 * 1000) return false;
  }
  fs.writeFileSync(PATHS.lock, String(process.pid));
  return true;
}
function releaseLock() { fs.rmSync(PATHS.lock, { force: true }); }

async function cmdRun(args) {
  const scheduled = !!args.scheduled;
  if (scheduled) setQuiet(true);
  const cfg = loadConfig();
  const notifyOn = cfg.notify !== false;
  const source = args.source || cfg.source || 'todo';
  const max = Number(args.max) || cfg.maxItems;
  const withDetail = args['no-detail'] ? false : cfg.readDetail !== false;
  if (!acquireLock()) { log('上一次运行还没结束，这次跳过'); return 0; }
  const oa = require('../src/oa');
  const { writeRun, cleanupOld, newRunDir } = require('../src/digest');
  const started = Date.now();
  let browser;
  try {
    log(`开始读取${source === 'handled' ? '已办' : '待办'}（最多 ${max} 条，${withDetail ? '含详情' : '只读列表'}）`);
    browser = await oa.launch(cfg, { headless: true });
    const context = await oa.newContext(browser);
    await oa.ensureSession(context, cfg, { getPassword: platform.getPassword });
    const { items, total } = await oa.listItems(context, cfg, { source, max });
    log(`列表共 ${total === null ? '?' : total} 条，本次读取 ${items.length} 条`);
    if (withDetail) {
      for (let i = 0; i < items.length; i++) {
        try {
          items[i].detail = await oa.readDetail(context, cfg, items[i].requestid);
        } catch (e) {
          if (e.code === 'SESSION_EXPIRED') throw e;
          items[i].detail = { error: e.message.split('\n')[0] };
        }
        if (!scheduled) process.stdout.write(`\r读取详情 ${i + 1}/${items.length}`);
      }
      if (!scheduled && items.length) process.stdout.write('\n');
    }
    // 附件：先定好这次的摘要目录，下载完再写摘要，摘要里能标出哪些已下载
    let dl = null;
    const runDir = withDetail && cfg.downloadAttachments ? newRunDir() : null;
    if (runDir && items.length) {
      dl = await oa.downloadAttachments(context, cfg, items, runDir);
    }
    await oa.saveState(context);
    const removed = cleanupOld(cfg);
    if (!items.length) {
      log('没有待处理的单据');
      writeStatus({ ok: true, count: 0, seconds: Math.round((Date.now() - started) / 1000) });
      if (notifyOn && scheduled) await platform.notify('OA 审批助手', '现在没有待办');
      return 0;
    }
    const meta = writeRun(items, cfg, { source, dir: runDir });
    if (dl) log(`附件：下载 ${dl.saved} 个${dl.skipped ? `，按设置跳过 ${dl.skipped} 个` : ''}${dl.failed ? `，失败 ${dl.failed} 个` : ''}，在 ${path.join(meta.dir, '附件')}`);
    const secs = Math.round((Date.now() - started) / 1000);
    const failed = items.filter((it) => it.detail && it.detail.error).length;
    log(`完成：${items.length} 条，分 ${meta.batches} 批，用时 ${secs} 秒${failed ? `，${failed} 条详情未读到` : ''}${removed ? `，清理旧摘要 ${removed} 份` : ''}`);
    log(`摘要位置：${meta.dir}`);
    writeStatus({ ok: true, count: items.length, batches: meta.batches, failed, seconds: secs, dir: meta.dir });
    if (args.copy) {
      await platform.copyText(fs.readFileSync(path.join(meta.dir, 'batch-1.txt'), 'utf8'));
      log(`第 1 批已复制到剪贴板。打开 ChatGPT 的“OA 审批”Project，新建对话粘贴即可。`);
    }
    if (notifyOn && scheduled) {
      await platform.notify('OA 审批助手', `已整理 ${items.length} 条待办（${meta.batches} 批）。运行“复制摘要”后粘贴到 ChatGPT。`);
    }
    return 0;
  } catch (e) {
    const msg = e.message.split('\n')[0];
    log(`停止：${msg}`);
    writeStatus({ ok: false, code: e.code || 'ERROR', message: msg });
    if (e.code === 'SESSION_EXPIRED' || e.code === 'LOGIN_FAILED' || e.code === 'CAPTCHA') {
      if (notifyOn) await platform.notify('OA 审批助手', `${msg}。请运行“登录”，登录后再运行一次。`);
      return 3;
    }
    if (notifyOn && scheduled) await platform.notify('OA 审批助手', `这次没有完成：${msg}`);
    return e.code === 'NO_CONFIG' || e.code === 'BAD_CONFIG' ? 2 : 4;
  } finally {
    if (browser) await browser.close().catch(() => {});
    releaseLock();
  }
}

async function cmdCopy(args) {
  const { latestRun } = require('../src/digest');
  const meta = latestRun();
  if (!meta) { console.log('还没有摘要。请先运行：oa-approve run'); return 1; }
  const n = Number(args._[1]) || 1;
  if (n < 1 || n > meta.batches) { console.log(`最近一次摘要只有 ${meta.batches} 批`); return 1; }
  const text = fs.readFileSync(path.join(meta.dir, `batch-${n}.txt`), 'utf8');
  await platform.copyText(text);
  console.log(`已复制第 ${n}/${meta.batches} 批（${meta.createdAt.slice(0, 16).replace('T', ' ')} 生成，约 ${text.length} 字）。`);
  console.log('下一步：在 ChatGPT 的“OA 审批”Project 里新建对话，粘贴，发送。');
  if (n < meta.batches) console.log(`下一批：oa-approve copy ${n + 1}`);
  return 0;
}

async function cmdApply(args) {
  const { latestRun } = require('../src/digest');
  const { parseResults, mergeResults, writeReport } = require('../src/apply');
  const meta = latestRun();
  if (!meta) { console.log('还没有摘要。请先运行：oa-approve run'); return 1; }
  const file = args._[1];
  const text = file ? fs.readFileSync(file, 'utf8') : await platform.readClipboard();
  const { results, errors } = parseResults(text);
  if (!results.length) {
    console.log('没有找到结果。请在 ChatGPT 的回答里复制“===结果开始===”到“===结果结束===”之间的内容，再运行一次。');
    return 1;
  }
  const known = new Set(meta.items.map((i) => i.requestid));
  const unknown = results.filter((r) => !known.has(r.id));
  const merged = mergeResults(meta.dir, results.filter((r) => known.has(r.id)));
  const report = writeReport(meta, merged);
  console.log(`读入 ${results.length - unknown.length} 条建议，最近一次摘要共 ${meta.items.length} 条，已有建议 ${Object.keys(merged).length} 条。`);
  if (unknown.length) console.log(`有 ${unknown.length} 条编号不在最近一次摘要里，已忽略。`);
  if (errors.length) console.log(`有 ${errors.length} 行格式不对，已跳过。`);
  await platform.openFile(report).catch(() => console.log(`建议网页：${report}`));
  return 0;
}

async function cmdReport() {
  const { latestRun } = require('../src/digest');
  const meta = latestRun();
  const f = meta && path.join(meta.dir, 'report.html');
  if (!f || !fs.existsSync(f)) { console.log('还没有建议网页。请先运行 apply。'); return 1; }
  await platform.openFile(f);
  return 0;
}

async function cmdSchedule(args) {
  const schedule = require('../src/schedule');
  const sub = args._[1];
  if (sub === 'add') {
    await schedule.add(args._.slice(2), { weekdays: !!args.weekdays });
    console.log('已设置。当前定时：' + ((await schedule.list()).join('，') || '无'));
    console.log('提示：到点时电脑要开着并已登录系统账户；Mac 合盖睡眠时，会在唤醒后补跑一次。');
  } else if (sub === 'remove') {
    await schedule.remove(args._.slice(2));
    console.log('已删除。当前定时：' + ((await schedule.list()).join('，') || '无'));
  } else {
    console.log('当前定时：' + ((await schedule.list()).join('，') || '无'));
  }
  return 0;
}

async function cmdPassword(args) {
  const cfg = loadConfig();
  if (args._[1] === 'set') {
    const machine = !!args.machine;
    if (machine && !platform.IS_WIN) throw new Error('--machine 只用于 Windows');
    await platform.setPassword(cfg.username, { machine });
    console.log(platform.IS_MAC ? '密码已存进本机系统钥匙串。'
      : machine ? '密码已按“本机”加密保存：本机任何账户的程序都能解开，请确认这台电脑只有你自己在用。'
        : '密码已用你的 Windows 账户加密保存，只有你的账户能解开。');
    if (!cfg.autoLogin) console.log(`要让定时运行在登录过期时自动登录，请把配置文件里的 "autoLogin" 改成 true：${PATHS.config}`);
  } else if (args._[1] === 'remove') {
    await platform.removePassword(cfg.username);
    console.log('已删除保存的密码。');
  } else console.log('用法：oa-approve password set [--machine] | remove');
  return 0;
}

async function cmdStatus() {
  const cfg = loadConfig({ allowMissing: true });
  console.log(`配置文件：${cfg._missing ? '未创建（运行 oa-approve init）' : PATHS.config}`);
  console.log(`登录状态文件：${fs.existsSync(PATHS.state) ? '有（' + fs.statSync(PATHS.state).mtime.toLocaleString() + ' 保存）' : '没有（运行 oa-approve login）'}`);
  if (fs.existsSync(PATHS.status)) {
    const s = JSON.parse(fs.readFileSync(PATHS.status, 'utf8'));
    console.log(`上次运行：${new Date(s.at).toLocaleString()}，${s.ok ? `成功，${s.count} 条` : `未完成：${s.message}`}`);
  } else console.log('上次运行：无');
  const schedule = require('../src/schedule');
  console.log('定时：' + ((await schedule.list()).join('，') || '无'));
  return 0;
}

async function cmdDoctor() {
  let ok = true;
  const line = (good, text) => { console.log(`${good ? '✓' : '✗'} ${text}`); if (!good) ok = false; };
  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 18, `Node.js ${process.versions.node}${major >= 18 ? '' : '（需要 18 或更高）'}`);
  let pw = null;
  try { pw = require('playwright'); line(true, 'Playwright 已安装'); } catch (_) { line(false, 'Playwright 未安装：在程序目录运行 npm install'); }
  const cfg = loadConfig({ allowMissing: true });
  line(!cfg._missing, cfg._missing ? '配置文件未创建：运行 oa-approve init' : `配置文件：${PATHS.config}`);
  if (!cfg._missing) line(!!cfg.username, cfg.username ? `OA 账号：${cfg.username}` : '配置里 username 为空（可选，填了登录时会自动带出账号）');
  if (pw) {
    try {
      const oa = require('../src/oa');
      const b = await oa.launch(cfg, { headless: true });
      await b.close();
      line(true, '后台浏览器可以启动');
    } catch (e) { line(false, e.message.split('\n')[0]); }
  }
  try {
    const mod = cfg.baseUrl.startsWith('https') ? require('https') : require('http');
    await new Promise((resolve, reject) => {
      const req = mod.get(cfg.baseUrl + cfg.loginPath, { timeout: 10000 }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('timeout', () => req.destroy(new Error('超时')));
      req.on('error', reject);
    });
    line(true, `能连上 OA：${cfg.baseUrl}`);
  } catch (e) { line(false, `连不上 OA（${cfg.baseUrl}）：${e.message}。请确认在公司网络或 VPN 下`); }
  line(fs.existsSync(PATHS.state), fs.existsSync(PATHS.state) ? '已保存登录状态' : '还没登录：运行 oa-approve login');
  console.log(ok ? '\n检查通过。' : '\n有未通过的项目，按提示处理后再运行 doctor。');
  return ok ? 0 : 1;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  try {
    switch (cmd) {
      case 'init': {
        const r = initConfig({ url: args.url, user: args.user });
        console.log(`${r.created ? '已生成' : '已更新'}配置文件：${r.path}`);
        console.log(`  OA 地址：${r.cfg.baseUrl}${/oa\.example\.com/.test(r.cfg.baseUrl) ? '（还是示例地址，请用 --url 填上你们的 OA 地址）' : ''}`);
        console.log(`  OA 账号：${r.cfg.username || '（未填，可用 --user 填上，登录时会自动带出）'}`);
        return 0;
      }
      case 'login': {
        const cfg = loadConfig();
        try { await require('../src/oa').interactiveLogin(cfg); } catch (e) { log(`登录失败：${e.message.split('\n')[0]}`); throw e; }
        return 0;
      }
      case 'run': return await cmdRun(args);
      case 'copy': return await cmdCopy(args);
      case 'apply': return await cmdApply(args);
      case 'report': return await cmdReport();
      case 'schedule': return await cmdSchedule(args);
      case 'password': return await cmdPassword(args);
      case 'status': return await cmdStatus();
      case 'doctor': return await cmdDoctor();
      default: console.log(HELP); return cmd ? 1 : 0;
    }
  } catch (e) {
    console.error(`出错：${e.message.split('\n')[0]}`);
    return e.code === 'NO_CONFIG' || e.code === 'BAD_CONFIG' ? 2 : 1;
  }
}

main().then((code) => process.exit(code));
