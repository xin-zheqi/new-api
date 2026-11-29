# 不使用 .env 的完整 Compose 模板

`compose.yml` 包含 New API、PostgreSQL 15、Redis、备份容器四个服务，参数直接填写在 YAML 中；没有 `.env` 挂载，也没有依赖 `.env` 的变量表达式。备份镜像使用 `thefoolishfox1/new-api-backup:20261117-independent-logs`，默认启用 `BACKUP_AUTO_INIT: "true"`。对象存储默认采用统一 S3 配置连接 MinIO，也可切换到阿里云 OSS。

根目录 `docker-compose.yml` 同样已采用直接填写方式，默认服务名为 `new-api`、`postgres`、`redis`；本示例使用 lab 服务名并显式复用已有卷和网络，方便对照之前的服务器部署。在已经运行的服务器上，主要合并 `backup` 服务、顶部两段 `x-backup-storage-*` 定义和 `backup_state`、`backup_cache` 两个卷；其他配置值以服务器原文件为准。若使用共享密码别名，也需合并顶部 `x-credentials`，或将别名改成直接填写的原值。Redis 使用直接传参的命令列表，不需要 shell 变量展开。

需要填写、核对的内容：

1. 顶部数据库和 Redis **原始密码**，以及应用连接 URL 中对应的 **URL 编码密码**。已有 PostgreSQL 数据卷不会因修改初始化环境变量而更换密码。
2. 原 `SESSION_SECRET`、Cookie 设置、端口、镜像和其他业务参数，均按当前部署填写；原部署已设置 `CRYPTO_SECRET` 时沿用原值，不要随意新增或更换。
3. 实际 PostgreSQL 数据卷和 Docker 网络名称。模板将两者声明为 `external`，填错时会失败，不会自动创建一个空数据库。
4. 已预创建的 MinIO 或 OSS Bucket、S3 API Endpoint、访问凭据，以及备份计划。备份程序不会重复创建 Bucket；密钥和密码中包含 `$` 时，在 YAML 中写成 `$$`；URL 密码还需另做百分号编码。
5. 应用的实际 `logs` 路径，以及配置文件本身的文件名。PostgreSQL 的业务数据已经在数据库中，备份默认不挂载 `data`；只有 SQLite 或明确存在外部持久文件时才挂载 `data` 并设置 `BACKUP_INCLUDE_DATA=true`。当前 runner 尚未实现 MySQL 导出。复制到 `docker-compose.yml` 时，把备份挂载的 `source: ./compose.yml` 相应改为 `./docker-compose.yml`。额外的 Compose override 和外部密钥文件也需只读挂入 `/source/config/`。绑定源设置了 `create_host_path: false`，包括 `./logs` 在内的宿主机目录必须预先存在；程序运行时对日志目录缺失的处理不能替代 Docker 挂载要求。

将模板放到实际部署目录后，相对路径才指向部署目录内的文件。继续使用原来的 Compose 项目名、启动目录及 `-p` 参数。**不要在仓库示例目录直接启动业务服务。** 填好真实凭据的部署文件留在服务器，不回写到 Git。

## MinIO 与阿里云配置

本文件顶部同时保留 `x-backup-storage-minio` 和 `x-backup-storage-aliyun` 两套配置。先在需要使用的块中填写以下字段，不需要修改业务服务或使用 `.env`：

| 字段 | MinIO | 阿里云 OSS |
| --- | --- | --- |
| `BACKUP_REPOSITORY` | `rclone:s3:你的桶/newapi/production` | `rclone:s3:你的桶/newapi/production` |
| `BACKUP_S3_PROVIDER` | `Minio` | `Alibaba` |
| `BACKUP_S3_ENDPOINT` | `https://minio.example.com` | `oss-cn-shenzhen.aliyuncs.com` |
| `BACKUP_S3_REGION` | 默认 `us-east-1`，与服务配置一致 | `cn-shenzhen`，与桶地域一致 |
| `BACKUP_S3_FORCE_PATH_STYLE` | `true` | `false` |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_ACCESS_KEY_SECRET` | MinIO 专用访问凭据 | OSS 专用访问凭据 |
| `BACKUP_ALLOW_INSECURE_S3` | 默认 `false` | `false` |

MinIO 必须填写 S3 API 地址，通常为 `9000` 端口，`9001` 是管理控制台。仅在明确采用可信网络中的 HTTP 服务时，填写如 `http://minio:9000` 并将 `BACKUP_ALLOW_INSECURE_S3` 设为 `"true"`。HTTPS 始终校验证书。凭据也可以用对应 `_FILE` 变量指定容器内只读挂载的文件。

然后只修改 `backup.environment` 中的一行选择存储，两个配置块都留在当前文件中：

```yaml
# backup.environment 内选择 MinIO（默认）。
<<: *backup-storage-minio
```

改用阿里云时，将这一行替换为 `<<: *backup-storage-aliyun`，不能同时保留两个 `<<`。不需要新增 YAML 文件或额外 `-f` 参数，未选中的顶部配置块不会启动服务或建立连接。不要在 `backup.environment` 重复填写存储字段，否则重复字段会覆盖选中的配置。

旧 `rclone:oss:桶/前缀` 和 `BACKUP_OSS_*` 仍受支持，无需为了升级改成 S3 变量。只有 `rclone:s3:` 才读取 `BACKUP_S3_*`，不要把两套配置混用。切换服务商不会复制历史快照：迁移历史要完整复制原加密仓库并保留密码、核验仓库 ID；决定新建空历史时须先确认旧仓库仍被保留，再显式执行 `init`。不要删除原数据或状态卷来解除身份保护。

## 启动与检查

以下均在实际部署目录执行。假设服务器文件名为 `compose.yml`；如果原文件叫 `docker-compose.yml`，替换命令中的文件名。

```bash
# 只校验配置，不创建、重启或修改服务。
docker compose -f compose.yml --profile backup config -q

# 只拉取备份镜像。
docker compose -f compose.yml --profile backup pull backup

# 只启动备份容器；首轮自动检查仓库，必要时在明确的空前缀中初始化。
docker compose -f compose.yml --profile backup up -d --no-deps backup

# 查看首轮备份结果；成功后按主说明做恢复演练。
docker compose -f compose.yml --profile backup logs --tail=100 backup
```

备份加密密码仍通过 `./secrets/backup/restic-password` 独立文件提供。只写密码正文，限制访问权限，并在其他安全位置保存一份；它与对象存储访问凭据无关。

Bucket、访问凭据和密码文件需提前准备。已有有效仓库会直接复用；更新或重建容器不需要再次执行 `init`。新机器接入旧仓库时，完整仓库地址、密码和原 `BACKUP_HOST`/`BACKUP_TAG` 必须正确；初次空状态无法判断“填错了但合法的空前缀”，所以不能省略地址核对。状态卷应尽量保留，以发现已经使用过的仓库被删除或替换。

多个节点共用首次创建的空仓库时，先只启动一个节点，确认初始化和备份成功，再启动其他节点；不要让多个主机并发执行首次初始化。网络、权限、密码错误或非空损坏目录不会触发自动创建。`BACKUP_AUTO_INIT: "false"` 可关闭自动创建，已有仓库仍可用；`init` 是可选的人工操作，设置为 `false` 后也能显式执行。仓库身份保护错误需先人工核对，不能靠删除状态卷或反复 `init` 掩盖。

数据库导出使用 PostgreSQL custom 格式；模板中的 `BACKUP_DB_COMPRESSION: "9"` 会优先节省空间。可在更重视备份速度时改为 `0` 到 `8`，恢复仍使用 `pg_restore`。

单机配置使用 `BACKUP_MODE: "database-and-logs"`。主从配置只在数据库写节点使用该模式，从节点改为 `BACKUP_MODE: "logs-only"`，并删除或忽略数据库连接参数。所有节点的 `BACKUP_HOST` 使用同一个部署标识，`BACKUP_NODE_ID` 使用各自稳定且唯一的值；例如主节点为 `primary-1`，两个从节点为 `replica-1`、`replica-2`。日志快照会按节点标签隔离，面板可以按节点筛选。每台备份容器只挂载本机 `./logs`，不会尝试读取其他服务器目录。

面板所在节点的 `/state/catalog` 是本地索引，不会通过 OSS 自动合并其他节点的列表。需要集中查看共享仓库中的全部节点时，在该节点执行 `index-snapshots`；导入使用共享部署身份，因此可以写入主节点和从节点的日志快照。完整快照 ID 的详情和恢复仍可直接访问 OSS，不依赖索引卷。

手动立即备份仍可执行；它与调度任务共用锁，正在备份时应先等待结束：

```bash
docker compose -f compose.yml --profile backup run --rm --no-deps backup backup
```

已有容器的卷和网络可只读查看，下面不会修改容器：

```bash
# 容器名请换成当前实际名称；卷名称与网络名称以输出为准。
docker inspect postgres-lab --format '{{json .Mounts}}'
docker inspect postgres-lab --format '{{json .NetworkSettings.Networks}}'
```

备份范围、在线一致性、恢复和保留策略见上一级 `README.md`。

日志会显示仓库就绪、`archiving_logs` / `logs_archived`、`exporting` / `exported`、`uploading`、`verifying` 等阶段；源日志目录缺失时显示 `logs_missing`。只有 `success` 和应用快照 ID 才表示整轮完成，`logs_archived` 后数据库仍可能失败。内部 Restic 使用 `--quiet` 加固定 `RESTIC_PROGRESS_FPS=0`，避免长备份的周期进度耗尽输出上限。父快照按 `host,tags` 选择，省去随机导出路径引起的未变化文件重复读取；不同部署应设置独立 `BACKUP_HOST`，这不会改变单库快照与跨文件采集的非原子边界。

## 程序日志历史与恢复

默认每轮先把 `/source/logs` 单独归档，之后再备份数据库和配置。日志使用原生 Restic 加密数据块去重，并非每轮重复上传完整文件：追加通常只上传新块，变化文件仍可能完整读取，未变化文件复用父快照。归档完成后，日志轮转、截断、同名重建、删除、目录清空或运行中消失，都不会删除已采集的历史；尚未采集就被删除的字节无法找回。读取权限错误会导致失败，不能当作空目录。主从部署中每个节点使用唯一 `BACKUP_NODE_ID`，日志快照按节点标签隔离。

日志快照默认永久保留，空间随新增内容增长。`BACKUP_KEEP_*` 和普通 `retention` 只清理当前应用角色快照，并保护日志角色快照。不要手动扩大原生 `forget` 的范围或设置按对象年龄删除的存储生命周期规则。工具只管理当前角色快照，不主动删除其他未知对象。

`snapshots` 只列出当前普通应用恢复点；`restore-files` 恢复数据库导出、配置，以及显式启用 `BACKUP_INCLUDE_DATA=true` 时的外部文件，不读取日志快照，输出也不包含 `source/logs`。清单里的日志 ID、节点和采集时间仅供查询，日志始终从独立的 `log-snapshots` 列表选择并通过 `restore-logs` 恢复，两种快照角色不能混用。数据库内的使用日志仍包含在数据库导出中，文件日志与数据库不是同一时刻的原子快照。在实际部署目录运行：

```bash
docker compose -f compose.yml --profile backup run --rm --no-deps backup log-snapshots

mkdir -p restore-test
docker compose -f compose.yml --profile backup run --rm --no-deps \
  -v "$PWD/restore-test:/restore" \
  backup restore-logs REPLACE_WITH_LOG_SNAPSHOT_ID /restore/logs-001
```

从日志列表的时间与 ID 选择恢复点。默认校验快照节点与本机 `BACKUP_NODE_ID` 一致；需要跨节点导出时才显式附加 `--node 原节点ID`。恢复结果默认在 `restore-test/logs-001/source/logs`，目标子目录必须尚不存在；只恢复该次日志视图，不恢复数据库或 `data`，也不会拼接不同版本的同名文件。独立灾后恢复环境的命令见 [RECOVERY.md](RECOVERY.md)。对象存储被删除或有删除权限的凭据被攻破后，工具无法保证找回已丢失的历史。

默认临时加密数据块写入磁盘 `/cache`。主机内存充足且需要尝试减少临时块磁盘读写时，可只向备份服务合并以下配置；数据库导出仍写磁盘：

```yaml
services:
  backup:
    mem_limit: 1g
    environment:
      BACKUP_TEMP_DIR: /restic-tmp
    tmpfs:
      - /tmp:size=64m,mode=1777
      - /restic-tmp:size=256m,mode=0700
```

tmpfs 实际占用计入容器总内存，应先确认主机余量；不要把 Restic 临时块改回 64 MiB `/tmp`。该设置不保证加速网络传输，链路丢包或限速仍需分别处理。

需要按某个快照恢复时，使用独立的 `recovery.compose.yml`，步骤见 `RECOVERY.md`。恢复工具不依赖原数据库或 `data`/`logs` 仍然存在；列出、检查及恢复操作不会自动初始化仓库。

此前临时空间修复版本的本地验证已覆盖完整模板的 profile 开关、直接配置不受 `.env` 干扰、共享密码的 `$` 实际容器传递，以及独立恢复模板从两份加密快照中取回指定旧快照和拒绝覆盖已有恢复目录。该版本通过 60 项单元测试、124 项集成检查，验证无建桶权限的账号正常备份、初始化响应丢失后的安全回读、首次部署、节点重建、全新状态接入旧仓库，以及错误密码、残留数据、仓库丢失等保护。验证未连接生产或真实 OSS；同一空仓库首次须由一个节点初始化。

临时空间修复新增 160 MiB 文件在 64 MiB `/tmp` 下备份并恢复校验。Restic 临时数据默认写入磁盘上的 `/cache`，无需加大内存盘或容器内存。
