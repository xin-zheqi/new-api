export type SnapshotKind = 'application' | 'logs'

export interface Catalog {
  updated_at: string | null
  refreshing: boolean
  stale: boolean
  error: string | null
  total: number | null
  application_count: number | null
  logs_count: number | null
  coverage?: 'partial' | 'complete'
  imported_at?: string | null
  scope?: 'range' | 'exact' | 'index'
}

export interface Snapshot {
  id: string
  short_id: string
  kind: SnapshotKind
  time: string
  hostname: string
  node_id?: string | null
  tags: string[]
  paths: string[]
  files: number | null
  total_bytes: number | null
  added_bytes: number | null
  duration_seconds: number | null
  backup_start: string | null
  backup_end: string | null
}

export interface SnapshotDetail extends Snapshot {
  excludes: string[]
  restore_command: string
  restore_available: boolean
  restore_reason: string | null
}

export interface SnapshotPage {
  items: Snapshot[]
  total: number
  page: number
  page_size: number
  pages: number
  catalog: Catalog
  facets: { hosts: string[]; nodes?: string[]; tags: string[] }
  range_from?: string | null
  range_to?: string | null
}

export interface PanelStatus {
  checked_at: string
  timezone: string
  services: {
    name: string
    status: 'up' | 'down' | 'unknown'
    check: 'http' | 'tcp' | 'heartbeat'
    latency_ms: number | null
  }[]
  backup: {
    state: string
    phase: string
    updated_at: string | null
    last_success: string | null
    started_at: string | null
    next_run_at: string | null
    snapshot_id: string | null
    logs_snapshot_id: string | null
    error: string | null
    healthy: boolean
    heartbeat_fresh: boolean
  }
  repository: { provider: string; host: string; tag: string; mode?: string; node_id?: string }
  catalog: Catalog
}

export interface Session {
  authenticated: true
  username: string
}
