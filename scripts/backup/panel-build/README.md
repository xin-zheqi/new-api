# Standalone New API backup panel build

This manifest contains only dependencies imported by `web/src/backup-panel`, its
shared UI components, and the Rsbuild configuration. Direct versions and the lock
file's package integrity values come from `web/bun.lock`; the Docker build uses
`bun install --frozen-lockfile` and keeps integrity verification enabled.

The normal frontend development and tests continue to use `web/package.json`.
When changing panel imports or upgrading shared dependencies, update this manifest
to the corresponding resolved versions in `web/bun.lock`, regenerate this lock
with Bun 1.4.0, and run a complete build:

```sh
docker build -f scripts/backup/Dockerfile -t new-api-backup:local .
```

The narrower dependency set and eight concurrent downloads reduce unnecessary
network traffic during builds. They do not change the browser bundle's source or
remove New API/QuantumNous notices.
