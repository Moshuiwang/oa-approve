# oa-approve：泛微 OA 审批助手

在你自己的电脑上后台读取泛微 E8 的待办，整理成精简摘要；你把摘要粘到 ChatGPT（Business），按你自己写的规则得到“同意 / 退回 / 补充材料 / 交给本人判断”的建议和签字意见草稿；最后由你在 OA 里核对、提交。

- 不需要服务器，不改 OA，不用 ChatGPT 接口。
- 读取在后台进行，不占屏幕；只有登录时会弹出浏览器窗口。
- 手动启动或定时启动（Mac launchd、Windows 任务计划程序）。
- 登录过期时停下并通知你；可选把密码存进系统钥匙串实现自动登录。
- 省额度：只把精简摘要发给 ChatGPT，30 条约 3 条消息、2 万到 3 万 token（估算）。
- 只读：程序不在 OA 里点任何按钮，不提交、不审批、不新建。

## 责任说明

本项目只提供一种参考做法，不是拿来即用的成品。

- 使用者自己，或者通过 ChatGPT 等 AI 工具，对程序、规则、配置做的任何修改，以及由此产生的审批结果，责任都由使用者本人承担，不由本项目或作者承担。
- AI 给出的建议、起草的意见、执行的操作，都视为使用者本人的操作。
- 是否允许 AI 参与判断或完成审批，请先按所在公司的制度确认。
- 程序按现状提供，不保证适用于每一家公司的 OA 版本和配置。

## 流程

```
OA 待办 ──(本机后台读取)──> 摘要 batch-1.txt …
                                  │ 你粘贴
                                  ▼
                     ChatGPT “OA 审批”项目（你的规则）
                                  │ 你复制结果代码块
                                  ▼
                  report.html：建议、理由、意见草稿、OA 链接
                                  │
                                  ▼
                         你在 OA 里核对并提交
```

## 快速开始

1. 安装 Node.js 20+。
2. 下载本仓库。
3. Mac：`bash launchers/mac/install.sh`；Windows：`powershell -ExecutionPolicy Bypass -File launchers\windows\install.ps1`
4. 双击 `launchers/…/1-登录`，在弹出的窗口登录 OA。
5. 按 `chatgpt/project-instructions.md` 建 ChatGPT 项目，从 `chatgpt/rules-template.md` 写规则。
6. 日常：`2-读取待办` → 粘贴到 ChatGPT → 复制结果代码块 → `4-应用结果`。

不熟悉命令行的同事：把 `chatgpt/deploy-prompt-mac.md` 或 `chatgpt/deploy-prompt-windows.md` 的内容粘给 ChatGPT，它会一步一步带你装。

## 目录

| 路径 | 内容 |
|---|---|
| `bin/oa-approve.js` | 命令行入口（init、login、run、copy、apply、report、schedule、password、status、doctor） |
| `src/` | 读取 OA、生成摘要、读回结果、定时、系统通知与钥匙串 |
| `launchers/mac`、`launchers/windows` | 双击启动器和安装脚本 |
| `chatgpt/` | ChatGPT 项目指令、规则模板、部署提示词 |
| `docs/使用说明.md` | 安装、使用、定时、登录、额度、注意事项 |
| `docs/page-map.md` | 泛微 E8 页面结构（相对路径） |
| `test/` | 自测（合成数据，不连 OA）：`npm test` |

## 隐私

- 个人数据只在 `~/.oa-approve/`：配置、登录 cookie、摘要、日志。仓库里不含任何公司地址、账号或单据。
- 摘要默认隐藏证件号、银行卡、手机号等字段，长数字串打码；可在配置里增减。
- 发给 ChatGPT 前，请确认公司允许把单据内容放进 ChatGPT Business 工作区。

## 已知限制

- 只适配泛微 E8（ecology8）标准页面；二次开发过的表单可能要调整 `src/oa.js`。
- 打开详情会让单据显示“已查看”；不想这样可设 `readDetail: false`。
- 不读附件内容，只数附件个数。
