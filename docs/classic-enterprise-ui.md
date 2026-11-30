# 经典前端定制分支

分支：`codex/classic-enterprise-ui`。本分支用于政企、高校、科研用户的经典前端展示与操作流程调整。默认前端仍独立维护；不替换 Semi UI，不修改计费、权限和已有字段。工作台新增只读摘要与活动预览接口，以及两个用户/时间组合索引；已有接口协议保持不变。

## 设计与评审

用清晰的信息层级、稳定的对齐关系、适合长时间阅读的数据密度和明确的操作状态表达可靠性。品牌色用于选中项、主要动作和数据重点；状态色保留业务含义。避免装饰性渐变、卡通空态、大量胶囊和说明小字。

浅色、深色及跟随系统模式都保留。站点名称和图标使用系统实时配置，显式清空配置时恢复项目默认值。项目版权、归属和默认品牌保持完整。

分批提供实际页面截图评审：导航与令牌、模型与用量、账单与发票、工单与账户。截图使用本地虚构数据，不连接生产服务。截图中的站点名称、用户、金额和请求数据仅用于展示，不代表真实运营数据。每批反馈应用到后续页面，也回看已完成页面的一致性。

参考：

- [探究：央企网站首页设计的共性](https://zhuanlan.zhihu.com/p/393472127)
- [企业门户网站设计规范](https://zhuanlan.zhihu.com/p/357661188)
- [浅谈 web 端导航设计](https://zhuanlan.zhihu.com/p/40405686)
- [B 端设计：导航菜单的设计 5 步法](https://www.woshipm.com/pd/3400979.html)
- [腾讯 TDesign 工作台设计](https://tdesign.tencent.com/design/offices)、[任务型工作台](https://tdesign.tencent.com/design/offices-task)
- [华为 OpenTiny TinyPro](https://opentiny.design/pro/home)
- 用户提供的阿里云、腾讯云、华为云控制台参考截图：采用资源数量与具体对象并列、分区有明确关联操作的思路，不复制品牌或业务。

参考其布局秩序、导航和信息组织；业务控制台仍以查询和办理任务为主，不照搬门户新闻区和宣传横幅。

导航采用业务分组、浅层直达、明确的当前位置反馈，并保留既有菜单显隐配置。工作台把当前资源、待处理事项、平台通知和相关操作放在一起；侧栏承担完整功能导航，搜索只在输入时提供匹配的可见入口。参考云服务工作台的信息组织方式，但不复制其产品类别、布局或品牌。文章中的“7±2”不作为菜单数量的硬性限制，应以本平台的实际任务和可扫描性判断。

第三批评审按用户反馈去除内容区蓝色/橙色装饰顶线。桌面采用统一双列栅格，后续按查看频率调整为：用量/公告、最近记录/套餐、令牌/服务支持。各行列边、上下边和间距一致，令牌管理信息下移。套餐余量条表达实际比例，使用中性色；错误与待回复分别使用错误色和提醒色，不给整个区块染色。无套餐时不保留空卡，最近记录扩展到整行；隐藏功能同样自动收缩。手机上日志与令牌明细改为保留全部字段的纵向布局，不要求横向拖动。圆角依组件用途、密度和整体视觉决定，模型卡片保留旧版圆角及官方图标，不将方角作为统一的改造目标。

页面与侧栏标题统一为“控制台”，复用顶栏相同的翻译键；路由、组件名与原配置键保持不变。账户区名称取当前用户 `display_name`，为空时回退 `username`，不是站点名称；预览账户已改为“示例用户”，避免与顶栏的虚构站点名混淆。

控制台令牌预览复用既有 `/api/token/?p=1&size=3` 数据，不增加请求或数据库结构。普通令牌显示 `used_quota` 与 `remain_quota`，无限令牌显示已用额度及“无限额度”；有效日/周/月周期令牌显示周期标签、服务端已处理重置的 `quota_period_used` 与 `period_remaining`，后者缺失时才按周期上限减当期已用回退。周期令牌不使用旧 `used_quota` 冒充累计用量；额度字段缺失显示未知值，不伪造零。令牌剩余额度与账户钱包余额分开展示。

用户后续提供 DeepSeek 用量页与 Kimi 账户总览作为补充参考：采用中性灰背景区分层级、突出主要数值、把筛选/导出与明细放在同一操作层。深色背景调整为石墨灰，蓝色用于交互与数据；不添加整块染色或彩色装饰线。

## 首页、工作台与数据看板

| 地址 | 用途 | 组织方式 |
| --- | --- | --- |
| `/` | 公开品牌与服务展示 | 保留自定义首页、沉浸模式和进入控制台的原入口 |
| `/console` | 登录后的控制台 | 账户余额、用量预览、最近记录、平台公告、生效套餐、接入令牌、当前工单及相关操作 |
| `/console/dashboard` | 原数据看板 | 保留统计、筛选、公告、API 信息、帮助和监控功能 |

工作台与侧栏共享 `useWorkspaceNavigation` 提供的服务分类与配置可见性，避免维护两套入口规则。管理员沿用同一组用户服务，管理功能仍在原管理员区域按权限显示；工作台不会提供额外管理员权限。菜单中的 `console.token` 控制令牌摘要，`personal.topup` 控制套餐与余额，`personal.ticket` 控制工单，`personal.invoice` 与业务开关 `invoice_enabled` 同时控制发票入口。公告遵循 `announcements_enabled`。个人进一步隐藏的功能同样不展示。

摘要按可见性加载：令牌使用已有分页接口 `/api/token/?p=1&size=3`；套餐或工单可见时并行请求 `/api/user/self/workspace`。两项都不可见时不请求该摘要。活动预览另走 `/api/user/self/workspace/activity`，仅查询可见的 `logs`/`usage` 模块。接口失败独立展示重试，不把失败显示成零资源；切换账户、隐藏模块、刷新或卸载时取消旧请求，旧响应不能回写。没有自动轮询，也不加载模型目录、发票资格、历史工单或全量请求日志。账户和公告复用已有 Context。

新摘要接口只接受认证上下文的用户 ID，不接受客户端指定用户。返回生效套餐总数及最早到期的 3 项、一个当前活动工单；不返回付款字段、消息正文或附件。成功及失败响应均设置私有、禁止缓存响应头。套餐标题优先采用购买快照，旧记录缺少标题时一次批量补齐最多 3 个标题。查询使用请求 Context 和既有索引，纯读取，不重置额度或改动原数据，不新增表、索引或迁移。

活动接口同样只接受认证用户身份，每个启用模块一条 SQL：日志限最近 7 天最新 5 条消费/错误事件，按时间、ID 降序；只选展示字段，不取请求正文、密钥、渠道或 `other`，不做全量计数。统计读取已持久化的 `QuotaData` 小时聚合，不从原始日志计算；默认采集间隔为 5 分钟，展示“消费次数”而非成功次数。消费日志可能含流中断等计费场景，不能把它当成请求成功；错误日志不展示为成功扣费。

用量概览可选今天、1/3/5/12/24 小时及 3/7/15/30 天。滚动跨度由服务端时间确定；“今天”由浏览器传本地零点。起止均向下取 UTC 小时，两端包含。30 天最多返回 721 个小时桶；超过 48 小时后图表按浏览器本地日期合并显示。`end_timestamp` 是末桶起点，末桶可能未结束，统计也可能尚未全部写入。短时跨度跨越整点时可能覆盖相邻两个小时桶；这套统计不是精确过去 N 分钟的请求计数。非整点时区的本地零点也会包含首个 UTC 小时桶的整小时数据。

次数、消费和 Token 各自使用独立纵轴，点击图例可单独隐藏或恢复该项，全部隐藏时保留提示及汇总数值。Token 使用 K/M/B 单位，精确总量可通过汇总值的悬停提示查看；没有图表下方说明文字。时间轴与曲线共用 SVG 坐标和绘图区边界，刻度全部对应实际数据桶；不超过 4 桶时逐桶标注，更多时抽取首、中、末桶，抽样标签不代表数据点数量。跨日小时刻度分两行显示日期与时间，选中时间显示在标题旁。区间变化取消上一条活动请求，不会重新查询已经加载的最近使用记录。刷新失败保留原区间与值。关闭数据采集则隐藏用量预览，不查统计库；隐藏日志/看板模块则不发相应请求。

邀请奖励开关 `InvitationRewardEnabled` 位于经典端“系统设置 → 运营设置 → 额度设置”的邀请奖励配置附近；新版沿用已有“系统设置 → 计费 → 额度设置”的位置，不移动原有设置。未写入过该选项的旧实例默认开启。关闭后不展示钱包邀请奖励区块，前端不请求邀请码接口；服务端阻止邀请码读取、奖励划转及密码/OAuth 注册时的邀请奖励发放。原有奖励额度和账户数据保留，重新开启后可继续使用。

活动查询增加 `idx_qdt_user_created_at(user_id,created_at)` 与 `idx_logs_user_created_at_id(user_id,created_at,id)`，使数据库可限定当前用户的时间范围。原有日志按 ID 分页仍使用旧索引。索引不复制业务正文、不新增表；首次升级会创建索引，大表需要预留建索引时间与磁盘空间。优化器会基于实际数据选择计划，`LIMIT` 只限制输出，不能单独作为扫描成本有界的证据。

生效套餐包含额度耗尽但尚未到期的套餐；令牌总数也不代表可用令牌数。到达下一次额度重置时间但尚未落库时，工作台提示额度待更新，不自行重置或显示旧周期剩余额度。工单 `waiting_user` 表示待用户回复，`waiting_admin` 表示等待工作人员处理，不编造“未读数量”。公告点击全部打开原系统公告列表。

`PageLayout` 只在控制台路由启用一个 `WorkspaceNavigationProvider`。侧栏与延迟加载的工作台共用已经获取的偏好；控制台内切页不重新请求偏好，离开控制台后卸载。个人设置保存后的原刷新事件继续更新这份共享状态。

数据导出开关控制数据收集，不再整体隐藏数据看板入口，否则拆分路由后会同时丢失公告等原控制台功能的入口。管理员和个人的 `console.detail` 显隐设置仍然生效。导航中的旧配置键保持不变，兼容原站点配置。

## 与主线共同维护

| 范围 | 本分支差异 | 同步注意事项 |
| --- | --- | --- |
| `styles/enterprise.css`、布局及通用卡片 | 主题变量、层级、尺寸、导航与表格外观 | 新增组件优先使用主题变量；检查深浅两色、键盘焦点、移动端与自定义首页隔离 |
| `components/layout/SiderBar.jsx`、`hooks/common/useWorkspaceNavigation.js`、`pages/Workspace/`、`App.jsx` | 独立工作台、共享业务分类、原看板迁至 `/console/dashboard` | 沿用原配置键和权限过滤；新入口加在共享导航；同步路由时检查登录后的目的页面 |
| `hooks/common/useWorkspaceSummary.js`、`model/workspace.go`、`controller/workspace.go` | 有界只读资源摘要 | 后端可随主线共用；前端分支按可见性调用，保持用户隔离、状态语义和最多 3 项的返回约束 |
| `hooks/common/useWorkspaceActivity.js`、`pages/Workspace/ActivityPanels.jsx`、后端 `workspace_activity.go` 与模型组合索引 | 5 条日志和小时用量预览 | 保持 self 认证、模块显隐、真实统计口径、时间上限与索引；不要替换为全量日志/看板请求 |
| `helpers/utils.jsx`、登录/注册/顶栏/页脚 | 实时状态优先的站点名称、图标 | 保留默认品牌；检查旧缓存、配置清空、OAuth/邮箱两种登录布局和 favicon |
| `components/table/tokens/` | 常驻新增、按选择显示批量操作、展开式高级筛选 | 继续使用原复制、删除确认、编辑和查询处理器；折叠筛选不清空值 |
| `components/table/tokens/modals/EditTokenModal.jsx` | 加载结果绑定编辑会话，加载成功前禁止保存 | 关闭或切换令牌时失效旧请求，防止迟到响应覆盖新令牌；业务修复宜同步回主线 |
| `components/common/ui/CardPro.jsx` | 可选 `collapseMobileActions` | 默认仍为 `true`，原管理员页行为保持；只给需要常驻主动作的用户页设为 `false` |
| `components/table/model-pricing/` | 价格显示偏好集中收纳，默认表格并记住布局选择 | 复用原价格状态、setter 和计算；重置筛选保留布局偏好；检查卡片/表格切换及 TOKENS 计价站点 |
| `pages/TokenUsage/`、`styles/enterprise-resources.css` | 四项指标带、紧凑筛选；草稿与成功查询条件分离 | 查询、翻页、刷新、导出必须与已展示结果一致；业务修复宜同步回主线 |
| `components/table/usage-logs/`、`task-logs/`、`styles/enterprise-logs.css` | 紧凑指标、时间常驻、高级条件折叠与角色字段布局 | 字段折叠不注销、不清空；已应用条件作为列表、统计、分页及导出的同一查询范围 |
| `components/settings/personal/`、`personal-settings.css` | 账户摘要、绑定与安全行布局、通知及偏好区 | 保留原更新接口、验证、危险操作及通知状态；局部滚动适配页脚，避免改变全站布局 |
| `pages/Invoice/UserInvoiceCenter.jsx` | 默认展示申请记录，主按钮进入申请 | 不改变资格、额度、币种、申请日、提交确认；返回不丢草稿，成功后回记录 |
| `pages/Ticket/index.jsx` | 手机端列表/详情切换 | 保留线程挂载、回复草稿及忙碌期间切换保护；桌面和管理员原流程保留 |
| `components/common/ui/EmptyStateIllustration.jsx` | 统一的轻量线性 SVG 空态 | 保留原空态文本和动作，不替换模型/供应商品牌图标 |

这些差异在相应代码附近有短注释。合并主线时按功能合并 API、校验、字段和行为，再处理展示；不要整文件覆盖页面或复制出第二套业务 hook。新增文案通过 `web/scripts/add-missing-keys.mjs` 写入七种语言，再运行 `bun run i18n:sync`。

## 验证入口

经典端单元/组件测试（在 `web/classic` 执行）：

```sh
bun --bun ../node_modules/vitest/vitest.mjs run --maxWorkers=1
bun run build
```

本地浏览器回归：先启动经典端开发服务，再指定仅允许 loopback 的地址。测试中的 API 均由本地 fixture 回答，不使用真实账号或密钥。

```sh
NEWAPI_TEST_URL=http://127.0.0.1:5175 node --test src/components/layout/__tests__/enterprise-layout.browser.mjs
```

该测试需要可解析的 Playwright 模块和 Chromium。可用 `NEWAPI_SCREENSHOT_DIR` 指定截图目录。实际测试结果应在每批交付时记录；此文档不是所有页面均已通过或镜像已发布的声明。

工作台 API 已在独立本地数据库验证：SQLite 3.50.4、MySQL 5.7.44、PostgreSQL 9.6.24，使用 Docker 内 Go 1.26.10。命令：`go test -p 2 -count=1 -v ./model -run '^TestUserWorkspaceDatabaseMatrix$'`。三库验证用户隔离、到期边界、排序、标题回退、有界返回和原始数据未改变；另有 Controller HTTP 契约和 Router 未认证拒绝测试。测试库及临时容器已清理。

2026-11-28 本批验证记录：

- 经典端全量回归 38 个文件、195 项通过；随后新增的资源面板边界回归 16 项通过，覆盖额度待重置、无限额度、令牌过期哨兵及工单未知状态。
- `bun --bun ../node_modules/vitest/vitest.mjs run src/pages/Workspace/__tests__/resource-panels.test.jsx --maxWorkers=1`：16/16。
- 本地浏览器 31/31：深浅主题、1440/390 宽度、模块显隐、限量查询、搜索、失败恢复、空态、公告脚本防护和长链接，以及原用户流程。
- `go test -p 2 -count=1 ./controller ./router -run '^TestWorkspace'`：通过；真实注册路由验证认证和成功/失败响应的禁止缓存契约。
- 所涉及前端文件的 ESLint、Prettier 检查与最终 `bun run build` 通过。
- 截图使用独立本地 fixture，存于 `C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/preview-02/`。本批未提交代码、未发布镜像、未部署生产。

2026-11-28 第三批验证记录（工作台活动预览与资源页精修）：

- 经典端完整单元/组件回归 42 个文件、231 项通过：`bun --bun ../node_modules/vitest/vitest.mjs run --maxWorkers=1`。包含新活动 Hook/组件、模型布局偏好、令牌编辑与用量查询合同。
- 本地浏览器全流程首次 35/36 通过，唯一失败是 Chromium 页面进程退出（`Target crashed`），没有应用断言失败。停止并发重型测试后，最终工作台 18/18 通过，包含双列上下/列边对齐、无横向拖动、空套餐、关闭采集、隐藏模块不请求、失败恢复及公告安全。
- 资源页额外检查：令牌用量明暗与移动端、长列表分页 5/5；模型与令牌长名称 8/8。测试与截图均为本地 fixture。
- 后端真实 SQLite 3.50.4、MySQL 5.7.44、PostgreSQL 9.6.24：`go test -p 2 -count=1 ./model ./controller ./router -run '^TestWorkspaceActivity|^TestWorkspace'` 通过（model 6.682s / controller 0.111s / router 0.041s）。每种引擎同时验证新库、旧结构升级、连续迁移两次、主库内日志表与独立日志库；原数据、既有索引列序/唯一性、主键约束和自增保持。
- 查询计划验证：`go test -p 2 -count=1 -v ./model -run '^TestWorkspaceActivityIndexedQueryPlans$'` 通过。代表性多用户历史样本三库均选择新增用户/时间组合索引；PostgreSQL 日志为倒序索引扫描 + Limit 5。优化器仍可能因数据分布选择其他索引，不强制计划。临时测试数据库、容器、匿名卷和网络已清理。
- 部署注意：两个新增索引首次建立需要读取大表并可能持有锁，PostgreSQL 普通 `CREATE INDEX` 会阻塞对应表写入。正式大表升级应安排维护窗口或提前在线建索引，不能将本地迁移通过解释为首次部署无等待。本次未访问或修改生产。
- 截图归档于 `C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/preview-03/`，本批未提交代码、未推镜像。

2026-11-28 第四批反馈落实（控制台顺序、令牌额度与模型官方图标）：

- 控制台标题与顶栏统一，用量和最近记录前移，令牌明细下移并新增已用/剩余额度；仅复用既有接口字段，无新增后端查询、数据库修改或迁移。
- `bun --bun ../node_modules/vitest/vitest.mjs run src/pages/Workspace/__tests__/resource-panels.test.jsx src/hooks/common/__tests__/workspace-summary.test.jsx --maxWorkers=1`：2 个文件、38 项通过。覆盖定额、无限额度、日/周/月周期、当期重置、服务端剩余额度优先、旧响应回退、缺值及原有显隐/账号隔离。
- `node --test src/components/layout/__tests__/enterprise-layout.browser.mjs`：最终 36/36 通过（111.54 秒）。覆盖控制台明暗与手机布局、额度展示、模块隐藏、搜索/重试/空态，以及导航权限、模型筛选/复制/价格设置、令牌编辑与钱包历史。新增金额断言最初匹配了包含手机标签的整格文本，已改为核对相应单元格金额后复验通过。
- 模型图标专项浏览器 5/5：明暗桌面/手机、显式模型图标优先于厂商图标、未知模型头像回退、复制、选择、详情；保留旧卡片圆角和留白。没有增加图标依赖。
- 所涉及前端文件 ESLint、Prettier 通过；最终 `bun run build` 成功（Rsbuild 2.2.14，4.91 秒）。七种语言复用已有“控制台”和额度文案，无新翻译键。
- 最新本地模拟截图归档于 `C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/preview-04/`。未访问或部署生产、未提交代码、未推镜像；此前新增活动查询索引的首次部署注意仍适用。

2026-11-28 邀请奖励开关与用量概览区间验证记录：

- 邀请奖励开关在经典端及新版原有奖励配置旁显示；旧实例默认开启，关闭后不获取邀请码、不新增邀请奖励、不允许奖励转入余额，已存奖励与归属关系保留。用量概览支持今天、1/3/5/12/24 小时、3/7/15/30 天，次数/消费/Token 图例可分别开关。
- 经典端（`web/classic`）：`node ../node_modules/vitest/vitest.mjs run src/pages/Workspace/__tests__/activity-panels.test.jsx src/hooks/common/__tests__/workspace-activity.test.jsx src/pages/Setting/Operation/__tests__/invitation-setting.test.jsx --maxWorkers=1`，3 个文件、20 项通过；相关 ESLint、Prettier 和 `node ../node_modules/@rsbuild/core/bin/rsbuild.js build` 通过（Rsbuild 2.1.6）。
- 新版（`web`）：`node node_modules/vitest/vitest.mjs run src/features/wallet/hooks/__tests__/invitation-enabled.test.ts --maxWorkers=1`，3 项通过；`node node_modules/@typescript/native-preview/bin/tsgo -b`、相关 Oxlint 与生产构建通过。本机没有可用 Bun，使用现有 Node CLI，不修改依赖管理方式。
- Docker 内 Go 1.26.10，真实 SQLite 3.50.4、MySQL 5.7.44（utf8mb4 测试库）、PostgreSQL 9.6.24：`go test -p 2 -count=1 ./model ./controller ./router -run '^TestInvitationReward|^TestDisabledInvitation|^TestWorkspaceActivity'` 通过，model 12.033s、controller 0.110s；该正则在 router 包没有匹配项，不计入路由覆盖。
- 三库覆盖开关持久化/重载、密码/OAuth 邀请奖励、旧额度保留、当前用户隔离、查询范围、禁用不查询、组合索引与执行计划，以及新库/旧结构升级、重复迁移和独立日志库。独立测试容器、匿名卷及网络已清理，共享构建缓存保留。
- 后续补充 9 个数值时间跨度及非法跨度/重复参数/冲突时间参数回归：`go test -p 2 -count=1 ./controller -run '^TestWorkspaceActivityHTTP'` 通过，0.110s；测试文件已 gofmt。
- 趋势基于现有小时汇总，端点包含相交的小时桶；不是精确到分钟的滑动窗口。超过 48 小时按浏览器本地日历日展示，当前小时可能尚未完整。区间切换取消旧请求，不重复查询已加载的最近记录。
- 桌面/手机、明暗主题和单指标截图位于 `C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/invitation-usage-20261128/`，全部为本地虚构数据；已检查邀请开关、30 天三指标及深色手机布局。`git diff --check` 通过。本批未访问生产、未提交代码、未构建或推送 Docker 镜像。

## 逐页精修清单

共享主题/侧栏生效不代表该页完成。每页分开核对信息结构、主要操作、筛选分页、空态/错误态、权限、明暗主题、手机布局及截图；用户评价后再记录需返修项。本批不涉及生产部署。

| 页面 | 路由 | 当前进度 |
| --- | --- | --- |
| 控制台 | `/console` | 第四批已验证并交付截图 |
| 令牌管理 | `/console/token` | 已专门调整并验证 |
| 模型目录 | `/pricing` | 第四批已验证并交付截图 |
| 令牌用量 | `/console/token-usage` | 已专门调整并验证；本批补充窄屏筛选与 B 单位 |
| 钱包与充值账单 | `/console/topup` | 第五批调整与验证 |
| 用户发票 | `/console/invoice` | 第五批调整与验证 |
| 用户工单 | `/console/ticket` | 第五批调整与验证 |
| 工单管理 | `/console/ticket/admin` | 共享对话区已调整；完整筛选/批量处理页待专门复审 |
| 数据看板 | `/console/dashboard` | 已局部调整；日期筛选、各图表及辅助模块待逐项复审 |
| 个人设置 | `/console/personal` | 本批调整并本地验证，待截图评审 |
| 使用日志 | `/console/log` | 本批调整五项指标与折叠筛选，待截图评审 |
| 任务日志 | `/console/task` | 本批调整紧凑布局与折叠筛选，待截图评审 |
| 绘图日志 | `/console/midjourney` | 待专门调整 |
| 发票管理 | `/console/invoice/admin` | 待专门调整，不能与用户发票页混算 |
| 渠道管理 | `/console/channel` | 待专门调整 |
| 用户管理 | `/console/user` | 待专门调整 |
| 兑换码管理 | `/console/redemption` | 待专门调整 |
| 套餐管理 | `/console/subscription` | 待专门调整 |
| 用户套餐 | `/console/subscription/users` | 待专门调整 |
| 模型管理 | `/console/models` | 待专门调整 |
| 模型部署 | `/console/deployment` | 待专门调整 |
| 身份审核 | `/console/identity-reviews` | 待专门调整 |
| 上游风控 | `/console/upstream-risk` | 待专门调整 |
| 内容审查 | `/console/content-audit` | 待专门调整 |
| 在线调试 | `/console/playground` | 待专门调整 |
| 聊天入口及嵌入页 | `/console/chat/:id?`、`/chat2link` | 待专门调整，保留第三方 iframe 边界 |
| 抽奖 | `/console/lottery` | 待专门调整 |
| 系统设置 | `/console/setting` | 各子页分别复审，见下方清单 |
| 登录 | `/login` | 已调整品牌、主题并测试部分操作，完整流程待复审 |
| 注册 | `/register` | 已调整品牌、主题，完整流程待复审 |
| 密码重置 | `/reset`、`/user/reset` | 待专门调整 |
| OAuth 回调 | `/oauth/*` | 待专门复审 |
| 初始化 | `/setup` | 待专门调整 |
| 公开首页 | `/` | 自定义内容与沉浸模式保持隔离，默认首页待复审 |
| 分组状态 | `/status/groups` | 待专门调整 |
| 余额查询 | `/balance` | 待专门调整 |
| 关于 | `/about` | 待专门调整 |
| 用户协议 | `/user-agreement` | 待专门调整 |
| 隐私政策 | `/privacy-policy` | 待专门调整 |
| 403/404 | `/forbidden`、未知路由 | 待专门调整 |

系统设置需要分别记录：运营设置、数据看板、聊天设置、绘图设置、支付设置、发票设置、倍率设置、速率限制、模型设置、模型部署、性能设置、系统设置、其他设置、内容审查。不能以单个设置页或统一表单 CSS 代替所有子页验收。

后续顺序：个人设置和使用/任务日志 → 渠道、用户与兑换码 → 套餐、模型与部署 → 审核和风控 → 系统设置各子页 → 公开和认证页面。每批保留独立截图和验证记录，再吸收用户反馈。

2026-11-29 使用/任务日志、令牌用量和个人设置精修：

- 使用日志五项指标为额度、消费请求次数、Token、RPM、TPM，字号与间距收紧。请求次数只计消费日志，不把重试诊断、充值、退款或管理事件混算为消费请求；RPM/TPM 为筛选范围与最近 60 秒的交集。
- 使用/任务日志默认只显示时间及动作，高级条件保留挂载；管理员字段按用户、令牌、模型、渠道、分组、Request ID、类型排列。桌面四列、平板两列、手机一列；普通用户没有用户与渠道筛选。折叠按钮显示额外已填条件数。
- 桌面列表面板扩展至视口底部附近，筛选收起后释放的全部高度归日志正文，分页栏固定可见。浏览器断言验证管理员收起后正文增加超过 100px；手机保留自然页面滚动。
- 列表与统计并行发出，只有列表成功后才提交该范围的统计。翻页/改页大小/导出使用成功应用的条件；迟到响应不回写。统计失败显示 `—`，不复用其他范围数值。
- 令牌用量重新对齐筛选/操作，Token 支持 B 单位；个人设置改为账户摘要、绑定/安全操作行和通知偏好区，保留原验证及更新接口。
- 经典端全量 `node ../node_modules/vitest/vitest.mjs run --maxWorkers=1`：49 文件、294 项通过。随后并发请求与失败恢复修改的定向复验：`node ../node_modules/vitest/vitest.mjs run src/hooks/usage-logs/__tests__/statistics.test.jsx src/hooks/usage-logs/__tests__/export.test.jsx src/components/table/usage-logs/__tests__/statistics.test.jsx --maxWorkers=1`，3 文件、24 项通过。
- 本地浏览器：`node --test src/components/layout/__tests__/enterprise-user-pages.browser.mjs` 最终 12/12，通过双主题/1440/390、管理员与普通用户、筛选、列设置、个人安全弹窗及通知保存。原布局套件使用 `--test-name-pattern='enterprise (log|task)'` 12/12；并发修正后使用日志子集 6/6 复验。
- 相关 ESLint、Prettier、`git diff --check` 通过；经典端 `node ../node_modules/@rsbuild/core/bin/rsbuild.js build` 成功，Rsbuild 2.1.6，6.51 秒。本机无 Bun，沿用现有 Node CLI。
- 截图：`C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/user-pages-20261128/`，全部使用本地虚构数据。未访问生产、未提交或发布镜像。

## 使用日志完整 Token 统计与部署注意

新日志写入时一次性计算可空 `logs.total_tokens` 数值，统计直接聚合；OpenAI 已含在输入内的缓存不再累加，Anthropic 独立缓存读写计入一次，已有可靠 `input_tokens_total` 优先。旧 Claude 没有 canonical 写缓存总量时采用 aggregate 与 5m/1h 之和的较大值，保留不完整分时信息之外的写入量。只影响用量展示，不改变计费。

新增 `(total_tokens,id)` 索引用于发现未处理的 NULL 行，不新增迁移状态表。主节点后台每次最多 200 条，批间隔 1 秒，空闲/失败 30 秒，每批最多 10 秒。NULL 标记使进程重启或旧节点小 ID 迟提交都能继续处理，从节点不执行。历史字段、日志内容、既有索引和唯一约束保留。当前筛选包含未处理行时接口返回 `token_pending` / `tpm_pending`，对应指标显示 `—`（悬停“计算中”）；重新查询后读取处理结果，没有新增前端轮询。

首次增加列和组合索引仍是 DDL，尤其大日志表建索引可能等锁、阻塞写入并消耗额外磁盘。后台回填不阻塞启动不代表首次结构迁移零等待；生产应安排维护窗口，或预先按数据库支持的在线方式创建，再先升级主节点、后升级从节点。本批仅在隔离测试库验证，没有对生产做 DDL。

真实数据库：SQLite 3.50.4、MySQL 5.7.44、PostgreSQL 9.6.24、ClickHouse 24.8.14.39，Go 1.26.10。三库验证新库、冻结旧结构升级、连续迁移两次、共库/独立日志库、旧数据与索引/唯一性、数值统计、身份隔离、pending、200 条批界和取消。另有 MySQL/PostgreSQL 两连接交错提交，验证较小 ID 在后续 ID 完成后提交仍被发现。ClickHouse 保留现有表结构，列式表达式独立验证含部分分时缓存。

最终可复现命令（PowerShell，仓库根目录；测试库/网络随后已清理）：

```powershell
docker run --rm --network newapi-log-stat-test-net `
  -v C:/Users/Admin/Desktop/newapi/new-api:/workspace `
  -v newapi-gomod:/go/pkg/mod -v newapi-gocache:/root/.cache/go-build -w /workspace `
  -e 'TEST_MYSQL_DSN=root:local-log-test@tcp(newapi-log-stat-mysql:3306)/log_stats?charset=utf8mb4&parseTime=True' `
  -e 'TEST_MYSQL_DSN_LOG=root:local-log-test@tcp(newapi-log-stat-mysql:3306)/log_stats_separate?charset=utf8mb4&parseTime=True' `
  -e 'TEST_POSTGRES_DSN=host=newapi-log-stat-postgres user=postgres password=local-log-test dbname=log_stats sslmode=disable' `
  -e 'TEST_POSTGRES_DSN_LOG=host=newapi-log-stat-postgres user=postgres password=local-log-test dbname=log_stats_separate sslmode=disable' `
  -e 'TEST_CLICKHOUSE_DSN=clickhouse://default:local-log-test@newapi-log-stat-clickhouse:9000/log_stats' `
  golang:1.26.10-bookworm go test -p 2 -count=1 -v ./model ./controller `
  -run '^TestNormalizedLogTotalTokens$|^TestLogTotalTokensMigrationMatrix$|^TestLogTokenMigrationResumesCommittedBatch$|^TestLogTotalTokenBackfillReplicaAndCancellationDoNotQuery$|^TestLogTokenBackfillFindsOutOfOrderCommits$|^TestLogStatistics'
```

结果 model 2.160s、controller 0.055s，通过。ClickHouse 部分分时缓存用例补充后再次以相同 ClickHouse DSN 执行 `go test -p 2 -count=1 -v ./model -run '^TestLogStatisticsClickHouse$'`，0.068s，通过。临时 MySQL/PostgreSQL/ClickHouse 容器及匿名卷和网络清理，共享 Go 缓存保留。

2026-11-28 用量时间轴修正验证：

- 时间轴移入曲线 SVG，共用实际桶横坐标；1 小时为 2 个刻度，3 小时为 4 个刻度，长区间抽取真实首、中、末桶。选中时间位于标题旁，跨日小时刻度保留日期。
- `node ../node_modules/vitest/vitest.mjs run src/pages/Workspace/__tests__/activity-panels.test.jsx src/hooks/common/__tests__/workspace-activity.test.jsx --maxWorkers=1`：2 个文件、31 项通过，覆盖单桶、短范围、多桶抽样、跨日及既有区间查询行为。
- 本地浏览器 `node --test --test-name-pattern='usage presets and metric legends' src/components/layout/__tests__/enterprise-layout.browser.mjs`：4/4 通过；每组遍历全部时间预设，覆盖明暗主题、1440/390 宽度、刻度与对应曲线点对齐、标签不重复/不重叠/不越界及图例开关。通过运行环境的 `NODE_PATH` 使用已安装的 Playwright，未新增依赖。
- 相关文件 ESLint、Prettier 和 `git diff --check` 通过；`node node_modules/@rsbuild/core/bin/rsbuild.js build` 成功（Rsbuild 2.2.14，5.64 秒）。
- 最新截图：`C:/Users/Admin/.codex/artifacts/classic-enterprise-ui/usage-axis-actual-buckets-20261128/`。已目视检查桌面三小时、手机一/三小时及深色三十天。全部为本地模拟数据，本批无后端或数据库变更，未访问生产、未提交或发布镜像。

## 2026-11-30 发布复核

本批完善内容审计规则/记录/详情、渠道/用户/兑换码弹窗、个人设置、
密码重置/两步验证、模型价格详情/编辑器、模型部署、抽奖、在线调试和
公告等页面的主题表面与布局。这里的完成范围以实际改动与浏览器用例为准，
不把统一 CSS 等同于所有操作流程都已重新验收。

- 顶栏移除模型广场入口；入口继续保留在服务接入。模型广场开关移至
  侧边栏管理，沿用原服务端权限配置。两个导航表单共享保存互斥，避免
  一次保存用旧值覆盖另一次的顶栏/侧栏设置；部分写入失败如实保留成功状态。
- 钱包充值区保持足够宽度，覆盖有/无套餐、有既有订阅、Creem 商品与
  桌面/平板/手机。长名称、价格、输入框和支付草稿保持可用。
- 控制台明确主指标与辅助信息的字重/字号，数字采用等宽数字；资源数量
  使用圆形背景。用量短周期支持五分钟/十五分钟桶，刻度与真实桶位置对齐。
  图表舞台透明，深浅主题分别使用相应表面及边界。
- 全量经典端 Vitest：55 文件、347 项通过；使用 `--testTimeout=15000`
  避免设置页首次加载较大模块时的默认五秒超时。支付错误处理独立测试
  3 项通过。修改及新增 JS/JSX 的 ESLint 通过。
- 浏览器布局/交互回归：83 项，加内容审计 7 项，共 90 项通过，覆盖
  1440/390、双主题、控制台、钱包、令牌、日志、管理列表和内容审计。
  已目视复查深色控制台、无套餐且有订阅的钱包、深色内容审计截图。
- 经典端生产构建通过。本机沿用已安装 Node CLI，未新增前端依赖。
- 日志：`artifacts/frontend-release-vitest-full.log`、
  `artifacts/frontend-release-browser.log`、
  `artifacts/frontend-release-content-audit.log`；截图：
  `artifacts/frontend-release-review/`。全部使用本地虚构数据。

数据库查询和索引的最终范围及真实数据库验证见
`docs/database-query-audit.md`。构建发布结果由发布交接记录另行列出。

## 2026-11-30 控制台页面宽度与边距

Wynn UI 的普通控制台页面统一由 `PageLayout` 提供顶栏偏移和页面边距：
桌面 24px、平板 20px、手机 12px。页面根使用 `classic-console-page`，
不再各自设置 1440/1480px 最大宽度或重复的顶部、侧边距。钱包、发票、
控制台、个人设置、工单、内容审计、令牌和管理页面均使用这套规则。
公共页面的阅读宽度、聊天与在线调试的专用布局保持独立。

列表、上游风控、内容审计和工单去掉包围整个工作区域的外框，保留内部
卡片、字段、表格行及工单分栏的边界。表格控件和结果区保留内部边距，
令牌列表不再贴边。高度统一参考实际可用视口；渠道、用户、兑换码的
外部标题和提示区域通过 flex 分配高度，手机继续使用页面自然滚动。

本次没有修改接口、权限、计费、数据库或主线前端。新增浏览器回归文件
`web/classic/src/components/layout/__tests__/console-page-layout.browser.mjs`，
检查跨页面宽度一致、无页级外框、内部留白、顶栏遮挡和横向溢出。
旧版失败基线在 1920px 下确认钱包两侧各 116px、发票和控制台各 136px、
列表各 32px，日志/渠道有外框、令牌结果区内边距为零。

本地截图保存在 `artifacts/page-layout-review/`，均使用虚构测试数据。

发布前验证结果：

- 页面统一布局浏览器回归：15/15 通过，包含跨页面、双主题、
  1920/1440/768/390px 和 1024×600 矮屏场景。
- 既有企业界面浏览器回归：95/95 通过；内容审计专项：7/7 通过。
- 涉及 JSX 的 ESLint、涉及文件的 Prettier 与 `git diff --check` 均通过。
- Docker 生产构建通过，候选为
  `thefoolishfox1/new-api-wynn-ui:20261130-page-layout`。
- 构建、浏览器日志分别保存在 `artifacts/page-layout-docker-build.log`、
  `artifacts/page-layout-matrix-final.log`、
  `artifacts/page-layout-enterprise-final.log` 和
  `artifacts/page-layout-audit-final.log`。
