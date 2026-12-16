#!/bin/bash
# OA 审批助手 Mac 安装脚本。在程序文件夹里运行：bash launchers/mac/install.sh
# 只做四件事：检查 Node、安装依赖、给启动器加执行权限、生成配置。每一步都会打印结果。
set -e
cd "$(dirname "$0")/../.."
APP_DIR="$(pwd)"
echo "程序文件夹：$APP_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "✗ 没有找到 Node.js。请先到 https://nodejs.org 下载 LTS 版安装包，装好后重新打开终端再运行本脚本。"
  exit 1
fi
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node.js 版本是 $(node -v)，需要 20 或更高。请到 https://nodejs.org 安装 LTS 版。"
  exit 1
fi
echo "✓ Node.js $(node -v)"

echo "安装依赖（Playwright），需要一两分钟……"
npm install --no-audit --no-fund
echo "✓ 依赖安装完成"

if [ ! -d "/Applications/Google Chrome.app" ] && [ ! -d "/Applications/Microsoft Edge.app" ]; then
  echo "没有找到 Chrome 或 Edge，改为下载 Playwright 自带的浏览器……"
  npx playwright install chromium
fi

chmod +x launchers/mac/*.command
xattr -d com.apple.quarantine launchers/mac/*.command 2>/dev/null || true
echo "✓ 启动器已可双击：launchers/mac 文件夹"

if [ ! -f "$HOME/.oa-approve/config.json" ]; then
  read -r -p "请输入 OA 登录页地址（浏览器地址栏里的那个）： " OA_URL
  read -r -p "请输入你的 OA 账号（可留空）： " OA_USER
  node bin/oa-approve.js init --url "$OA_URL" --user "$OA_USER"
else
  echo "✓ 已有配置文件：$HOME/.oa-approve/config.json"
fi

echo
echo "安装完成。下一步：双击 launchers/mac/1-登录.command，在弹出的窗口里登录 OA。"
echo "也可以在终端里用：node \"$APP_DIR/bin/oa-approve.js\" doctor 检查安装。"
