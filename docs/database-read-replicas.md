# PostgreSQL / Redis 主从读写适配

New API 的应用节点角色（`NODE_TYPE=master/slave`）与数据库的复制角色相互独立。
主、从应用节点都可以访问各自就近的只读副本；所有应用节点仍必须连接同一套可写 PostgreSQL 与 Redis。

## Docker Compose 配置

在每台应用节点的 `new-api.environment` 配置。两个读副本开关独立，默认关闭：

```yaml
environment:
  - SQL_DSN=postgresql://writer:URL_ENCODED_PASSWORD@postgres-primary:5432/new-api?sslmode=require
  - SQL_READ_REPLICA_ENABLED=true
  - SQL_READ_REPLICA_DSN=postgresql://reader:URL_ENCODED_PASSWORD@postgres-standby:5432/new-api?sslmode=require
  - SQL_READ_REPLICA_TIMEOUT_MS=5000
  - SQL_READ_REPLICA_MAX_OPEN_CONNS=20
  - SQL_READ_REPLICA_MAX_IDLE_CONNS=5

  - REDIS_CONN_STRING=rediss://:URL_ENCODED_PASSWORD@redis-primary:6379/0
  - REDIS_READ_REPLICA_ENABLED=true
  - REDIS_READ_REPLICA_CONN_STRING=rediss://:URL_ENCODED_PASSWORD@redis-standby:6379/0
```

地址、端口和认证信息按实际部署填写。对于仅通过可信私有网络连接且未配置 TLS 的
PostgreSQL，需要沿用现有的 `ALLOW_INSECURE_REMOTE_DATABASE=true` 配置；
此时 DSN 可使用 `sslmode=disable`。Redis 未配置 TLS 时使用 `redis://`，启用 TLS 则使用
`rediss://`。建议主库和副本均限制网络访问，并为副本配置只读账号。

这些环境变量只配置应用程序的连接和读取策略。PostgreSQL 物理流复制、
Redis 原生复制需要提前在数据库服务器上完成，应用不会自动建立复制关系、修改复制配置或自动切主。

## 哪些数据会读取副本

| 数据 / 操作 | 数据源 |
| --- | --- |
| 数据看板的历史用量、模型排行、流向分析、Wynn UI 控制台的小时用量统计 | PostgreSQL 只读副本 |
| 分组成功率时间线（日志与主业务数据库共享连接时） | PostgreSQL 只读副本 |
| 管理员渠道列表中的 RPM 已满状态 | Redis 只读副本 |
| 认证、用户和令牌权限、实际余额、订阅、扣费、退款、请求限流、渠道调度、所有写前读取 | 主库 / 主 Redis |
| 使用日志原始记录、审计详情、导出、最近请求、实时统计及所有写操作 | 主库 / 主 Redis |

单独配置的 `LOG_SQL_DSN` 始终保持原连接。不使用读副本替代独立日志数据库，
也不改变 SQLite、MySQL、ClickHouse 或原有连接池的行为。开启 SQL 读副本要求主数据库为 PostgreSQL。

## 一致性与故障处理

- PostgreSQL 副本须为同一物理数据库集群、同名数据库、相同有效 schema 搜索路径的热备节点。
  校验会检查 `pg_control_system()` 的集群标识、恢复角色及流复制连接状态，连接保持只读；
  主库及副本使用的数据库账号需要执行该函数的权限，副本账号还需要相应表的 SELECT 权限。
  若非超级用户，可由数据库管理员按需要授权
  `GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO reader;`（主库连接账号也需要该权限）。普通账号应保留默认的系统统计视图读取权限，
  且副本的 `wal_receiver_timeout` 需要在 1–120000 毫秒之间（默认 60000）。
- PostgreSQL 使用独立连接池，默认单次展示读取最长 5 秒；副本不可用时回退到原主库。
  后台每 10 秒检查恢复情况，每条新连接也校验集群、角色和复制连接。默认功能关闭时没有额外连接或检查。
- Redis 核对复制 ID、主从角色、只读状态和复制连接状态，两个连接必须选择同一逻辑 DB。
  主、副 Redis 账号均需要执行 `INFO replication`，副本另需 `TIME`、`ZCOUNT`。
  单次副本读取最长 300 毫秒，无重试；失败后回退主 Redis，15 秒冷却后按需重新检查。
  每条新副本连接校验复制标识，正常连接每 30 秒按需重新校验拓扑。
  渠道 RPM 状态仅供展示，可能随复制延迟暂时落后，实际准入、清除计数和限流始终使用主 Redis。
- 所有副本结果仅用于明确列出的展示查询。不会用于余额计算、写前存在性检查、缓存回填、
  任务调度或持久化更新。复制滞后只会影响统计显示时效（不承诺强实时或固定复制延迟）。
- 切主仍由管理员执行。先处理旧主防止双写，再提升新主、更新所有应用节点的
  `SQL_DSN` / `REDIS_CONN_STRING` 等主连接配置，并相应调整副本地址后重启应用。
  仅改变读副本地址不能完成故障切主。

开关被显式启用但连接参数无效会在启动时报告配置错误；有效配置下的网络或副本故障则自动回退。

关闭相应开关并重启应用，即可退回原先单一主库/主 Redis 连接模式，无需数据库迁移。
