#!/bin/bash
# 后台读取待办并生成摘要，完成后把第 1 批复制到剪贴板。浏览器不弹窗口。
cd "$(dirname "$0")/../.." && node bin/oa-approve.js run --copy
echo; read -r -p "按回车关闭" _
