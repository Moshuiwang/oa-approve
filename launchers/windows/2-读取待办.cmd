@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
rem 后台读取待办并生成摘要，完成后把第 1 批复制到剪贴板。
node bin\oa-approve.js run --copy
echo.
pause
