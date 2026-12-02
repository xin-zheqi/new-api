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

两个分支分别通过现代界面 53 项、经典界面 20 项相关测试。两边的 `npx --yes bun@1.4.0 run typecheck`、改动文件 lint、现代与经典的 `npx --yes bun@1.4.0 run build` 共四次生产构建均通过。

截图检查覆盖编辑器和线路状态的浅色、深色、移动端，以及未检测、403、过期和超时状态。临时开发服务器、数据库容器与测试网络已清理，截图保留供审阅。
