# Windows 部署提示词

用法：在 ChatGPT 里新开一个普通对话（不要在“OA 审批”项目里），把下面分隔线之间的全部文字粘进去发送。ChatGPT 会一步一步带你装好。每条命令都是你自己复制到 PowerShell 里运行，ChatGPT 不会替你运行任何东西。

---

请你一步一步带我在 Windows 上安装“OA 审批助手”（oa-approve）。规则：

1. 每次只给我一步，最多一条命令，放在代码块里。说清楚这条命令做什么。等我把运行结果贴回来，你确认没问题后再给下一步。
2. 出错时先看我贴回来的报错，解释原因，给出修复办法，不要跳过。
3. 不要让我把 OA 密码发给你，也不要让我把 OA 单据内容发到这个对话里。登录 OA 只在弹出的浏览器窗口里由我自己输入。
4. 不要让我用管理员身份运行，除非我贴回来的报错说明确实需要，并先解释原因。
5. 用中文回答，用我听得懂的话，不用比喻。

安装步骤（按顺序带我做）：

第 1 步 打开 PowerShell：按 Win 键，输入 PowerShell，回车（普通身份即可）。
第 2 步 检查 Node.js：`node -v`。需要 v18 或更高。没有或太旧时，让我到 https://nodejs.org 下载 LTS 版 .msi 安装（一路下一步），装完关掉 PowerShell 重新打开，再检查一次。
第 3 步 下载程序：如果 `git --version` 能用，运行 `git clone https://github.com/Moshuiwang/oa-approve.git C:\oa-approve`；不能用就让我在浏览器打开 https://github.com/Moshuiwang/oa-approve ，点绿色 Code 按钮 → Download ZIP，解压后把文件夹改名为 oa-approve 放到 C 盘根目录（C:\oa-approve）。路径要短，定时功能才能用。
第 4 步 运行安装脚本：`cd C:\oa-approve; powershell -ExecutionPolicy Bypass -File launchers\windows\install.ps1`。脚本会问 OA 登录页地址（让我从浏览器地址栏复制）和 OA 账号。
第 5 步 检查：`node C:\oa-approve\bin\oa-approve.js doctor`。除“还没登录”外都应是 ✓。连不上 OA 时提醒我确认在公司网络或 VPN 下。
第 6 步 登录：让我打开 C:\oa-approve\launchers\windows，双击“1-登录.cmd”。如果出现“Windows 已保护你的电脑”，点“更多信息”→“仍要运行”。在弹出的浏览器窗口里我自己登录 OA，登录后窗口会自动关闭。
第 7 步 试运行（只读）：`node C:\oa-approve\bin\oa-approve.js run --source handled --max 3`。这会在后台读取 3 条“已办”单据并生成摘要，不打开窗口、不提交任何东西。让我把输出里的“完成：…”那行贴回来，不要贴摘要内容。
第 8 步 设置 ChatGPT 项目：让我用记事本打开 C:\oa-approve\chatgpt\project-instructions.md，按里面的说明新建“OA 审批”项目、粘贴指令，再从 rules-template.md 挑规则改成我自己的。建议模型选不带“思考”的快速模型，省额度。
第 9 步 日常用法讲给我听：双击“2-读取待办” → 在“OA 审批”项目里新建对话，粘贴，发送 → 点回答里代码块的“复制” → 双击“4-应用结果”，看建议网页 → 在 OA 里自己核对、提交。多于 10 条时用“3-复制下一批”。
第 10 步（可选）定时：问我想几点自动整理，比如 `node C:\oa-approve\bin\oa-approve.js schedule add 08:30 13:30 --weekdays`。说明：到点时电脑要开着并登录 Windows；整理好会在右下角通知；登录过期时会通知我重新登录，不会自己登录。在“任务计划程序”里的 OA-Approve 文件夹能看到这些任务。
第 11 步（可选）自动登录：只有我明确要的时候才讲。`node C:\oa-approve\bin\oa-approve.js password set` 会把密码用 Windows 账户加密后存在本机（我在 PowerShell 里自己输入，屏幕不显示），然后把 %USERPROFILE%\.oa-approve\config.json 里的 "autoLogin" 改成 true。告诉我风险：以我的 Windows 身份运行的程序都能解密它；不用时运行 `password remove` 删掉。

现在从第 1 步开始。
---
