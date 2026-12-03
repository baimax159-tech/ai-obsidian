# PMS 接口交互契约

## 网关与身份

统一访问 `https://pms-ba.agent-auth.qihoo.net/api`。使用平台颁发的应用 token，HTTP头为 `X-Agent-Auth: Bearer <app_token>`；身份和数据权限是当前授权用户。

GET 参数放在查询字符串，POST 使用 JSON 请求体和 `Content-Type: application/json`。403或业务鉴权失败时停止调用，不改走网页 Cookie 绕过。token 获取流程见 Skill 正文。

## 接口

| 操作 | 方法与路径 | 参数 |
| --- | --- | --- |
| 项目详情 | GET /project/info | id |
| 进展列表 | GET /project/progress/list | project_id、page、size |
| 进展详情 | GET /project/progress/info | project_id、progress_id |
| 新建进展 | POST /project/progress/add | project_id、day、type、content、no_notice；可带file_ids、content_yjs |
| 编辑进展 | POST /project/progress/edit | id、project_id、content、type、no_notice；可带file_ids、content_yjs |

响应一律检查业务 `code=0`，不能只看HTTP200。

### 参数和返回字段

- `project_id` 是目标项目ID；项目详情接口改用参数 `id`。不固定个人项目ID。
- `progress_id` 是进展ID；编辑接口改用参数 `id`。
- `day` 为 `YYYY-MM-DD`，用于新建进展；编辑时不改既有日期。
- `type=1` 为项目进展。
- `content` 为HTML正文；`file_ids` 为附件ID列表。
- 项目详情 `data` 包含 `title`、`is_progress`，新增前检查权限。
- 进展列表 `data` 为数组，使用其中的 `id`、`day`、`type` 定位记录；逐页读取直到不足 `size` 条，不依赖 `total`，发现重复分页时停止。
- 进展详情 `data` 包含 `content`、`ver`、`update_time`、`is_edit`、`all_files`，编辑前检查权限并读取既有附件ID。
- 新增成功响应 `data.id` 为进展ID；编辑成功仍需通过详情接口回读正文。

## 冲突、通知与附件

详情提供 `ver` 和 `update_time`，当前接口契约未提供条件版本写入参数。写入前重读并比较版本、更新时间、正文hash，但这不是服务器原子锁，不能保证检查与写入之间绝无并发修改。

`no_notice=0` 发送通知，`1` 不发送；本Skill固定不发额外通知。编辑时保留读取到的附件ID，不上传或删除附件。

## 协同富文本边界

周报以HTML而非Markdown写入 `content`，采用 `node-table` / `scrollWrapper` / `styled-table` 表格容器。新源报告为 HTML 三列表格，校验后直接复用，仅增加 PMS 容器与表格 class；保留 `strong`、`br`、列表和项目列 `rowspan`，不重新转换或转义整张表。历史 Markdown 源报告仍将加粗转为 `strong`、项目续行转为 `rowspan`。完成日期作为任务正文保留，完成情况按源表逐状态独立成格；不跨项目合并。

新增和编辑必须同时提交 HTML `content` 和与其一致的 Base64 Yjs 更新 `content_yjs`。PMS 协同编辑器从 Yjs 的 `default` XmlFragment 加载，开启协同时不会用 HTML 初始化；只写 HTML 会造成阅读正常、编辑为空。同步脚本从本批完整 HTML 生成新协同正文，保留表格、合并单元格、列表与文本格式，不沿用旧协同状态。运行依赖已随脚本捆绑，无需用户安装。

API 回读 HTML 一致仅证明阅读正文写入。编辑兼容性还须在真实网页刷新、进入编辑模式，确认表格和正文完整加载；未做此项时不得宣称编辑器已验证。修复历史 HTML-only 记录时，先备份原详情，保持正文和附件不变，仅补齐协同状态，再验证阅读和编辑两种模式。

写入超时或断线时结果未确认，先查询远端，不自动重试新增。回读正文不一致时停止，不宣称同步成功。
