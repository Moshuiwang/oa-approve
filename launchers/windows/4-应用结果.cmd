@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
rem 先在 ChatGPT 回答里点代码块的复制，再双击这里：读入结果，打开建议网页。
node bin\oa-approve.js apply
echo.
pause
