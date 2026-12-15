#!/bin/bash
# 打开一个浏览器窗口，本人登录 OA，保存登录状态。只有这一步会出现窗口。
cd "$(dirname "$0")/../.." && node bin/oa-approve.js login
echo; read -r -p "按回车关闭" _
