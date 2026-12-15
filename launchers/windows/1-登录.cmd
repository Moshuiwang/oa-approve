@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
rem 打开浏览器窗口，本人登录 OA，保存登录状态。
node bin\oa-approve.js login
echo.
pause
