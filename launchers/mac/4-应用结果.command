#!/bin/bash
# 先在 ChatGPT 的回答里点代码块的“复制”，再双击这里：读入结果，打开建议网页。
cd "$(dirname "$0")/../.." && node bin/oa-approve.js apply
echo; read -r -p "按回车关闭" _
