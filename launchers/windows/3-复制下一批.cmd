@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
rem 把最近一次摘要的某一批复制到剪贴板。
set N=1
set /p N=复制第几批？（直接回车 = 第 1 批）： 
node bin\oa-approve.js copy %N%
echo.
pause
