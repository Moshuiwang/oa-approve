'use strict';
// 与操作系统打交道的部分：剪贴板、系统通知、打开文件、钥匙串。Windows 与 Mac 各一套。
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const { PATHS } = require('./config');

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
const SERVICE = 'oa-approve';

function run(cmd, args, { input, env, inherit } = {}) {
  return new Promise((resolve, reject) => {
    if (inherit) {
      const p = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...env } });
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve('') : reject(new Error(`${cmd} 退出码 ${code}`))));
      return;
    }
    const p = execFile(cmd, args, { env: { ...process.env, ...env }, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).toString().trim())) : resolve(stdout.toString())));
    if (input !== undefined) { p.stdin.write(input); p.stdin.end(); }
  });
}

function psArgs(script) {
  // 用 -EncodedCommand 传 PowerShell 脚本，避免引号和中文转义问题
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded];
}

// ---------- 剪贴板 ----------
async function copyText(text) {
  if (IS_MAC) return run('pbcopy', [], { input: text, env: { LANG: 'en_US.UTF-8', LC_CTYPE: 'UTF-8' } });
  if (IS_WIN) {
    const tmp = require('path').join(PATHS.home, '.clip.txt');
    fs.writeFileSync(tmp, text, 'utf8');
    try {
      await run('powershell.exe', psArgs(`Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 -LiteralPath '${tmp.replace(/'/g, "''")}')`));
    } finally { fs.rmSync(tmp, { force: true }); }
    return;
  }
  throw new Error('当前系统不支持自动复制，请直接打开摘要文件复制');
}

async function readClipboard() {
  if (IS_MAC) return run('pbpaste', [], { env: { LANG: 'en_US.UTF-8', LC_CTYPE: 'UTF-8' } });
  if (IS_WIN) return run('powershell.exe', psArgs('[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'));
  throw new Error('当前系统不支持读取剪贴板，请把结果保存成文件后用：oa-approve apply 文件路径');
}

// ---------- 系统通知 ----------
async function notify(title, message) {
  try {
    if (IS_MAC) {
      const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      await run('osascript', ['-e', `display notification "${esc(message)}" with title "${esc(title)}"`]);
    } else if (IS_WIN) {
      const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$n = New-Object System.Windows.Forms.NotifyIcon
$n.Icon = [System.Drawing.SystemIcons]::Information
$n.BalloonTipTitle = $env:OA_NOTIFY_TITLE
$n.BalloonTipText = $env:OA_NOTIFY_TEXT
$n.Visible = $true
$n.ShowBalloonTip(10000)
Start-Sleep -Seconds 8
$n.Dispose()`;
      await run('powershell.exe', psArgs(script), { env: { OA_NOTIFY_TITLE: title, OA_NOTIFY_TEXT: message } });
    }
  } catch (_) { /* 通知失败不影响主流程，信息已写进日志 */ }
}

// ---------- 用默认程序打开文件 ----------
async function openFile(file) {
  if (IS_MAC) return run('open', [file]);
  // 不用 cmd /c start "" 文件：Node 会把 "" 转写成 "\"\""，start 会把它当成别的参数（Windows 实测）
  if (IS_WIN) return run('powershell.exe', psArgs('Start-Process -FilePath $env:OA_OPEN_FILE'), { env: { OA_OPEN_FILE: file } });
  return run('xdg-open', [file]);
}

// ---------- 密码保存（可选，只在用户自己执行 password set 时） ----------
// Mac：系统钥匙串；Windows：DPAPI 加密文件。
// Windows 默认按“当前用户”加密：只有本人账户、且在输入过 Windows 密码的会话里（桌面、定时任务）能解开。
// 可选 machine：按“本机”加密，本机任何账户的程序都能解开（靠用户目录的文件权限挡住其他人），
// 好处是用 SSH 密钥等不输 Windows 密码的方式登录时也能自动登录。文件里以 “M:” 开头区分。
const PS_MACHINE_PROTECT = `Add-Type -AssemblyName System.Security; function ProtectM([string]$t) { 'M:' + [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($t), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)) }`;

async function setPassword(username, { machine = false } = {}) {
  if (!username) throw new Error('请先在配置文件里填 username');
  if (IS_MAC) {
    // -w 不带值：由 security 在终端里提示输入，密码不经过本程序
    console.log('接下来系统会提示输入两次 OA 密码（输入时不显示）。');
    return run('security', ['add-generic-password', '-U', '-a', username, '-s', SERVICE, '-l', 'OA 审批助手', '-w'], { inherit: true });
  }
  if (IS_WIN) {
    const target = PATHS.secretWin.replace(/'/g, "''");
    const script = machine
      ? `${PS_MACHINE_PROTECT}; $p = Read-Host -AsSecureString 'OA 密码（输入时不显示）'; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($p); $t=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); Set-Content -LiteralPath '${target}' -Value (ProtectM $t) -Encoding ASCII`
      : `$p = Read-Host -AsSecureString 'OA 密码（输入时不显示）'; $p | ConvertFrom-SecureString | Set-Content -LiteralPath '${target}' -Encoding ASCII`;
    return run('powershell.exe', ['-NoProfile', '-Command', script], { inherit: true });
  }
  throw new Error('当前系统不支持保存密码');
}

async function getPassword(username) {
  try {
    if (IS_MAC) return (await run('security', ['find-generic-password', '-a', username, '-s', SERVICE, '-w'])).replace(/\r?\n$/, '');
    if (IS_WIN) {
      if (!fs.existsSync(PATHS.secretWin)) return null;
      const target = PATHS.secretWin.replace(/'/g, "''");
      const script = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; $c = (Get-Content -LiteralPath '${target}' -Raw) -replace '\\s', ''; `
        + `if ($c.StartsWith('M:')) { Add-Type -AssemblyName System.Security; [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($c.Substring(2)), $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)) } `
        + `else { $s = $c | ConvertTo-SecureString; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) }`;
      return (await run('powershell.exe', psArgs(script))).replace(/\r?\n$/, '');
    }
  } catch (_) { return null; }
  return null;
}

async function removePassword(username) {
  if (IS_MAC) { try { await run('security', ['delete-generic-password', '-a', username, '-s', SERVICE]); } catch (_) {} return; }
  if (IS_WIN) { fs.rmSync(PATHS.secretWin, { force: true }); }
}

module.exports = { IS_MAC, IS_WIN, run, psArgs, copyText, readClipboard, notify, openFile, setPassword, getPassword, removePassword };
