# Database query and index audit

Validation date: 2026-11-30. This record covers the shared backend changes on
`main`. All database verification used isolated local Docker instances.
Production services and data were not accessed.

## Query changes

- Channel routing reads candidate IDs, priority and weight; cache rebuilds read
  distinct group names. Complete selected channel configuration is retained.
- User-cache misses read only the inputs to `ToBaseUser`. Soft deletion, role,
  account status, settings sanitization and authentication-version fences remain.
- Token-period reservation and settlement project their required fields while
  retaining the transaction and authoritative `lockForUpdate` read.
- Subscription admission stops at one match instead of counting all matches.
  Historical plan-title snapshots and the legacy title fallback remain.
- OAuth account bindings use one user-scoped JOIN instead of N provider reads.
  Disabled providers remain visible; orphan bindings remain omitted.
- Plugin overview batches channel/task counts, omits inactive historical script
  bodies and directly loads a requested activation version. Detail responses
  and compilation validation retain complete source.
- Invoice and ticket lists join users only when a keyword uses user fields.
  Existing filters, pagination, association preloads and soft deletion remain.
- Async task and Midjourney settlement reuse one current-token read instead of
  fetching the same token twice. Historical task keys are not used.
- Usage-statistic flushes swap pending data under a short request-side lock.
  Database I/O runs under a separate flush lock; failed deltas merge back and
  historical duplicate dimension rows receive each new delta once.

Full cache, authorization, relay configuration and detail/export reads were not
mechanically projected. `Select("*").Updates` preserves explicit zero values
and is not a redundant SELECT.

## PostgreSQL index cleanup

The four removed ordinary-index declarations duplicate existing unique
constraints. The unique constraints remain unchanged.

| Table / column | Ordinary index | Retained unique index |
| --- | --- | --- |
| users.username | idx_users_username | uni_users_username |
| top_ups.trade_no | idx_top_ups_trade_no | uni_top_ups_trade_no |
| subscription_orders.trade_no | idx_subscription_orders_trade_no | uni_subscription_orders_trade_no |
| two_fas.user_id | idx_two_fas_user_id | uni_two_fas_user_id |

Only PostgreSQL performs automatic removal of existing indexes. It checks
the actual visible table, column, B-tree method, key order, operator class,
collation and sort options, and requires equivalent valid unique protection.
Custom, partial, expression, dependent, constraint, clustered and replica-identity
indexes are retained. A dedicated connection executes `DROP INDEX CONCURRENTLY`
with bounded waits, then restores its original session timeouts or discards the
connection. Cleanup failure logs a message without preventing startup. Both
master migration paths call it; it does not add slave maintenance.

Fresh schemas use the unique constraints for these lookups on all supported
engines. Existing MySQL ordinary indexes are retained. SQLite's preexisting
users-table normalization rebuild omits the now-undeclared duplicate username
index; its unique protection and representative data remain intact.

Casbin composites and workload-dependent left-prefix overlaps were retained.
No speculative replacement index was added. This audit does not prove every
production index is optimal without production cardinalities and query plans.

## Verification

Runtime: `golang:1.26.10-bookworm`, `GOEXPERIMENT=greenteagc`, `GOWORK=off`.
Private Docker network: `newapi-query-audit`; no database ports were published.

| Real database | Version | Query matrix | Index fresh / upgrade / repeat |
| --- | --- | --- | --- |
| SQLite | 3.50.4 | PASS | PASS |
| MySQL | 5.7.44 | PASS | PASS |
| PostgreSQL | 9.6.24 | PASS | PASS |

The shared query matrix command, with dedicated test DSNs configured, was:

```sh
go test -p 2 ./model ./controller ./service -run 'TestHotpathProjectionDatabaseMatrix|TestAPIOptimizationDatabaseMatrix|TestChannelScheduleDatabaseMatrix|TestUserOAuthBindingSummaryDatabaseMatrix|TestAdminQueryDatabaseMatrix|TestQuotaDataFlushDatabaseMatrix|TestTaskTokenQueryDatabaseMatrix' -count=1 -v
```

Full affected-package regression and application build passed:

```sh
go test -p 2 ./model ./controller ./service -count=1
go build -p 2 -o /tmp/new-api .
```

After synchronizing the PostgreSQL cleanup, its real-engine matrix passed:

```sh
go test -p 2 ./model -run TestPostgresRedundantIndex -count=1 -v
```

The migration matrix exercises fresh schemas and upgrades from frozen released
model definitions, runs migration twice, compares startup DDL with the frozen
baseline, checks exact representative account/authentication/payment/2FA/plan
values, preserves noncandidate indexes and rejects duplicate business keys.
PostgreSQL safety cases cover custom definitions, absent or insufficient unique
replacements, timeout restoration, busy-table timeout and subsequent retry.

The released models already repeat `users.access_token` type normalization on
PostgreSQL and users-table rebuilds on SQLite. These baseline operations are
recorded and directly compared with the changed model's startup DDL; the
cleanup adds no table/type migration beyond that baseline. This is not a claim
that the preexisting GORM behavior has been fixed. No log-database table or
index is affected by this cleanup.

Local logs are `main-query-matrix.log`, `main-query-regression.log` and
`main-pg-cleanup-final.log` under the task artifact directory.

## Boundaries

`main` retains the original classic frontend. Wynn-only workspace endpoints,
console layouts and `total_tokens` schema/backfill changes were not synchronized.
No relaykit source or public API changed. Reduced round trips and transferred
fields are established for the listed paths; no production speedup percentage
is claimed. The usage flush still cannot guarantee exactly-once writes when a
database commits but its response is lost; no new idempotency protocol is claimed.
