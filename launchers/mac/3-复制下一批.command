#!/bin/bash
# 把最近一次摘要的某一批复制到剪贴板。
cd "$(dirname "$0")/../.."
read -r -p "复制第几批？（直接回车 = 第 1 批）： " N
node bin/oa-approve.js copy "${N:-1}"
echo; read -r -p "按回车关闭" _
