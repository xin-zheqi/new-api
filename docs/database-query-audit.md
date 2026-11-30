# Database query and index audit — 2026-11-30

All verification used isolated local Docker databases. No production database,
Redis instance, service configuration or container was changed.

## Query changes

| Area | Change | Preserved behavior |
| --- | --- | --- |
| Channel selection | Read candidate channel ID, priority and weight; read distinct groups for cache initialization | Enabled/model/group predicates, schedules, filters, weights and complete selected channel |
| Authentication cache | Read only fields consumed by `ToBaseUser` on a cache miss | Soft deletion, status, role, setting sanitization and authentication version fences |
| Periodic token quota | Read ID and four period fields | Transaction, authoritative row lock and explicit updates |
| Subscription admission | Stop at the first matching ID instead of counting every match | User/status/expiry/overflow predicates and query errors |
| Subscription title | Read plan ID and frozen title | Historical snapshot and legacy fallback |
| OAuth bindings | Replace per-provider reads with one JOIN | User isolation, public response fields, disabled-provider visibility and orphan omission |
| Task plugin overview | Batch channel/task counts; omit inactive historical source | Enabled channels, unfinished tasks, full detail/version source and activation compilation |
| Plugin activation | Read the requested key/version directly | Required version and missing-version errors |
| Invoice/ticket lists | Join users only when keyword filtering requires user fields | Filters, counts, pagination, preloads and existing soft-delete behavior |
| Async task/Midjourney quota | Reuse one current-token read | No historical task-key reuse; normal and locked periodic quota paths |
| Usage-statistic flush | Swap the pending map under a short lock; serialize database flushes separately | New arrivals stay in the next batch; failed deltas merge back; successful deltas are not replayed |
| Duplicate statistic dimensions | Increment one selected row ID atomically | Readers still SUM matching rows; each new delta is applied once |

Full relay configuration, authorization structures, runtime caches and export
payloads are intentionally retained where their consumers need the complete
record. `Select("*").Updates` preserves explicit zero values in writes and is not
an unnecessary SELECT.

Wynn-only console usage presets additionally use five-minute buckets for one
hour and fifteen-minute buckets for three/five hours. These queries aggregate
numeric consume-log columns for one user, have a five-second context timeout,
and do not depend on the newer `total_tokens` column. Other presets retain the
persisted hourly read model. Main does not receive workspace or Wynn UI code.

## Index cleanup

Only these four named ordinary PostgreSQL indexes are candidates:

| Table | Ordinary index | Retained unique index |
| --- | --- | --- |
| users | idx_users_username | uni_users_username |
| top_ups | idx_top_ups_trade_no | uni_top_ups_trade_no |
| subscription_orders | idx_subscription_orders_trade_no | uni_subscription_orders_trade_no |
| two_fas | idx_two_fas_user_id | uni_two_fas_user_id |

The master startup migration checks PostgreSQL catalogs before removal. It
requires the same table, single column, B-tree access method, operator class,
collation and ordering, plus a live/ready/valid equivalent unique index. Partial,
expression, custom, dependent, constraint-backed and replica-identity indexes
are retained. Removal uses `DROP INDEX CONCURRENTLY`, a dedicated connection,
bounded lock/statement timeouts and restoration of the original session settings.
An error is logged and does not prevent startup; a later startup can retry.

The four redundant model index declarations are removed; unique constraints
remain on all dialects. MySQL upgrades retain existing ordinary indexes. SQLite's
pre-existing User table normalization can omit the redundant username index
when it rebuilds the table; the unique constraint still protects equality
lookup and rejects duplicates. No table or application row is deleted by this
cleanup. Workload-dependent overlaps and the Casbin composite index are retained.

## Verification

Runtime: `golang:1.26.10-bookworm`, `GOWORK=off`, `GOEXPERIMENT=greenteagc`.
Real engines: SQLite **3.50.4**, MySQL **5.7.44**, PostgreSQL **9.6.24**.

With dedicated local main/log DSNs configured, these commands passed:

```sh
go test -p 2 ./model ./controller ./service -run 'TestHotpathProjectionDatabaseMatrix|TestAPIOptimizationDatabaseMatrix|TestChannelScheduleDatabaseMatrix|TestUserOAuthBindingSummaryDatabaseMatrix|TestAdminQueryDatabaseMatrix|TestQuotaDataFlushDatabaseMatrix|TestTaskTokenQueryDatabaseMatrix|TestWorkspaceActivity|TestWorkspaceDetailedUsage' -count=1 -v
go test -p 2 ./model -run TestPostgresRedundantIndex -count=1 -v
go test -p 2 ./model ./controller ./service -count=1
```

The index matrix covers fresh and frozen released schemas, two startup passes,
representative authentication/payment/2FA/subscription values, preserved indexes,
duplicate rejection, custom definitions, missing/unsafe unique replacements,
lock timeout/retry and connection settings. New startup DDL is compared directly
with frozen released-model DDL. PostgreSQL already repeatedly normalizes
`users.access_token` to `char(32)`; SQLite already rebuilds `users`. This change
does not add repeated schema operations or claim to fix those baseline behaviors.
The workspace migration matrix also covers a separately configured log database.

Logs are local artifacts: `artifacts/db-query-verified-matrix.log`,
`artifacts/db-query-verified-regression.log`, and
`artifacts/pg-index-cleanup-final.log`. Earlier failed cleanup proposals remain
diagnostic records and are superseded by the final passing matrix.

## Limits

- Catalog equivalence proves these four overlaps; it does not establish that
  every production index is optimal without production cardinalities and plans.
- Reduced database round trips and payloads are established; no production
  latency improvement percentage is claimed.
- Flushes do not add an exactly-once protocol for a database commit whose reply
  is lost, and historical overcounts are not guessed or rewritten.
- No ClickHouse DSN was configured for the newly added optional detailed-usage
  integration test; no new ClickHouse verification claim is made.
