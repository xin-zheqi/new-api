# 渠道多 URL：本地验收记录

日期：2026-12-02。

功能分支分别基于 main（4db2d5230）与 wynn-ui（10fd2c41d），保留各自主线界面和原有差异。本功能的后端改动在两个工作区保持一致。请求测试使用本地模拟服务，没有访问生产环境或调用付费模型。

## 后端

使用 golang:1.26.10-bookworm，在两个工作区分批执行相关包回归与构建；首尝试选址修复后再次执行 controller/middleware/relay 回归。实际使用的检查命令：

```sh
go test ./common ./middleware ./relay/... ./router -count=1
go test ./controller ./model ./service -count=1
go test ./controller ./middleware ./relay/... -count=1
go test -race ./service -run TestChannelURL -count=1
go test -race ./model -run '^TestCachedMultiURLChannelsReturnsRoutingSnapshot$' -count=1
go build -o /tmp/new-api .
(cd relaykit && GOWORK=off go test ./dto -run 'TestChannelBaseURLs|TestNormalizeChannelBaseURL' -count=1)
(cd relaykit && GOWORK=off go build ./...)
```

回归覆盖首次请求 A/B/A 轮询且不补查 SQL、单 URL 默认行为、线路冷却与业务错误区分、延迟切换防抖、无凭据探测、不跟随重定向、跨节点刷新确认、权限边界以及任务/WebSocket 入口固定。

## 数据库

两个分支真实数据库矩阵均通过，没有跳过项：

| 引擎 | 实际版本 | 结果 |
| --- | --- | --- |
| SQLite | 3.50.4 | 通过 |
| MySQL | 5.7.44 | 通过 |
| PostgreSQL | 9.6.24 | 通过 |

数据库测试使用隔离容器和私有 Docker 网络。以下 DSN 仅为已清理的本地测试库凭据：

```sh
TEST_MYSQL_DSN='root:multi-url-test@tcp(newapi-multi-url-mysql:3306)/multi_url?charset=utf8mb4&parseTime=True&loc=Local' \
TEST_POSTGRES_DSN='host=newapi-multi-url-postgres user=postgres password=multi-url-test dbname=multi_url port=5432 sslmode=disable' \
go test ./model -run TestChannelBaseURLs -count=1 -v
```

本功能不新增表或列。矩阵覆盖旧单 URL 配置与任务数据保留、新配置读写、重复 AutoMigrate、配置分页、凭据不被状态查询加载，以及私有任务入口不通过普通任务 JSON 泄露。

## 前端

两个分支分别通过整个渠道测试集，新版 232 项、经典版 102 项。新版通过类型检查和改动文件 lint，经典版通过改动文件格式检查。四份前端生产构建均通过。可用以下命令在功能分支复测。

```sh
(cd web && bun run test src/features/channels && bun run typecheck && bun run build)
(cd web/classic && ../node_modules/.bin/vitest run src/components/table/channels && bun run build)
```

使用 Chromium 加载四份生产构建，从渠道管理页进入，并在浏览器中模拟管理接口的正常、失败及检测进行中响应。实际操作覆盖切换服务节点及离线返回、整组和单条测速、切换窗口宽度、编辑中查看线路并返回、增删地址、更换策略和提交。检查了提交请求中的地址和策略。

按 320、390、768 和 1440 CSS 像素宽度检查，覆盖浅色和深色、超长地址及 16 条线路。多地址编辑区和线路状态区的可见文字实测至少 15 px，地址 16 px、延迟 18 px。测试布局均无横向溢出，延迟列对齐。超时和未检测显示“—”，HTTP 403 保留响应码和实际测得的延迟。
