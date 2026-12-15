# 泛微 E8 页面地图

以下是实测得到的泛微 E8（ecology8）页面结构，只写相对路径，前面加上你们 OA 的地址即可，例如 `http://你们的OA地址/workflow/request/RequestView.jsp`。不同公司可能有二次开发，以实际为准。

| 功能 | 页面 | 结构要点 |
|---|---|---|
| 登录 | `/login/Login.jsp?logintype=1` | 账号 `input[name=loginid]`，密码 `input[name=userpassword]`。登录后进入 `/wui/main.jsp`。未登录访问内页会跳回 `/login/` |
| 待办 | `/workflow/request/RequestView.jsp` | 外层页面嵌 iframe，列表在 `WFSearchResult.jsp` 里的 `table.ListStyle`；每行标题链接含 `requestid=数字`（href 或 onclick）；表头含“请求标题”；底部“共 N 条”和翻页 |
| 已办 | `/workflow/request/RequestHandled.jsp` | 同上 |
| 详情 | `/workflow/request/ViewRequest.jsp?requestid=编号&isovertime=0` | 多层 iframe；表单层里字段为 `id="field数字"`（输入框）和 `id="field数字span"`（只读显示），明细表为 `field数字_行号`；隐藏字段 `requestid`、`workflowid`、`nodeid`、`formid`、`requestname`；签字意见在表头含“签字意见/操作者”的表格；附件链接含 `FileDownload`。没有 WfForm 对象 |
| 流程状态（节点跟踪） | 详情页里的 `/workflow/request/WorkflowRequestPicture.jsp` → 内层 `WorkflowRequestPictureFrame.jsp` | `table.ListStyle` 汇总（序号/节点/操作情况统计）；每个节点一张 `table.ListStyle_3`（操作人/操作状态/接收时间/操作时间/操作耗时） |
| 流程图 | `/workflow/request/WorkflowRequestPictureInner.jsp` | 画在 canvas 上，不便读取，用“流程状态”代替 |
| 新建流程 | `/workflow/request/RequestType.jsp` → `RequestTypeShow.jsp` | 页签：全部流程/我的收藏/常用流程；有搜索框 `searchInput`；每个流程的链接调用 `onNewRequest(workflowid,0,0)`，打开 `AddRequest.jsp?workflowid=…`。本工具不新建流程 |

注意：打开详情页会让“流程状态”里你的状态变成“已查看”。
