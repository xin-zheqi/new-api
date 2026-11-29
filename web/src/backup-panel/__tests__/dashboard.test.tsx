import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  AxiosError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios'
import i18next from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import zhTranslations from '@/i18n/locales/zh.json'

import { panelApi } from '../api'
import { App } from '../App'
import type {
  Catalog,
  PanelStatus,
  SnapshotDetail,
  SnapshotPage,
} from '../types'

const catalog: Catalog = {
  updated_at: '2026-11-17T08:00:00Z',
  refreshing: false,
  stale: false,
  error: null,
  total: 40,
  application_count: 25,
  logs_count: 15,
}
const snapshot: SnapshotDetail = {
  id: 'a'.repeat(64),
  short_id: 'aaaaaaaa',
  kind: 'application',
  time: '2026-11-17T06:00:00Z',
  hostname: 'newapi',
  node_id: 'primary-1',
  tags: ['new-api', 'new-api:application'],
  paths: ['/source'],
  files: 4,
  total_bytes: 97703302,
  added_bytes: 97563537,
  duration_seconds: 333,
  backup_start: '2026-11-17T06:00:00Z',
  backup_end: '2026-11-17T06:05:33Z',
  excludes: ['/source/logs'],
  restore_command: `docker compose --profile backup run --rm --no-deps -v ./restore:/restore backup restore-files ${'a'.repeat(64)} /restore/application-aaaaaaaa`,
  restore_available: true,
  restore_reason: null,
}
const status: PanelStatus = {
  checked_at: '2026-11-17T08:00:00Z',
  timezone: 'Asia/Shanghai',
  services: [{ name: 'New API', status: 'up', check: 'http', latency_ms: 5 }],
  backup: {
    state: 'waiting',
    phase: 'waiting',
    updated_at: '2026-11-17T08:00:00Z',
    last_success: '2026-11-17T06:05:33Z',
    started_at: null,
    next_run_at: '2026-11-18T03:30:00+08:00',
    snapshot_id: snapshot.id,
    logs_snapshot_id: null,
    error: null,
    healthy: true,
    heartbeat_fresh: true,
  },
  repository: {
    provider: 'Minio',
    host: 'newapi',
    tag: 'new-api',
    node_id: 'primary-1',
  },
  catalog,
}
let client: QueryClient
let originalAdapter: typeof panelApi.defaults.adapter
let authenticated: boolean
let failedLogin: boolean
let failList: boolean
let listFailureStatus: number
let staleCatalog: boolean
let emptyList: boolean
let detailStatus: number
let snapshotDetail: SnapshotDetail
let requests: InternalAxiosRequestConfig[]

const adapter: AxiosAdapter = async (config) => {
  requests.push(config)
  let data: unknown
  let statusCode = 200
  if (config.url === '/login') {
    if (failedLogin) statusCode = 401
    else {
      authenticated = true
      data = { authenticated: true, username: 'admin' }
    }
  } else if (!authenticated) statusCode = 401
  else if (config.url === '/session') {
    data = { authenticated: true, username: 'admin' }
  } else if (config.url === '/logout') {
    authenticated = false
    data = {}
  } else if (config.url === '/status') data = status
  else if (config.url === '/snapshots') {
    if (failList) statusCode = listFailureStatus
    else {
      data = {
        items: emptyList ? [] : [snapshot],
        total: emptyList ? 0 : 40,
        page: config.params.page,
        page_size: config.params.page_size,
        pages: emptyList ? 0 : 2,
        catalog: { ...catalog, stale: staleCatalog },
        facets: { hosts: ['newapi'], tags: ['new-api'] },
      } satisfies SnapshotPage
    }
  } else if (config.url === `/snapshots/${snapshot.id}`) {
    data = snapshotDetail
    statusCode = detailStatus
  } else throw new Error(`Unexpected endpoint ${config.url}`)
  const response: AxiosResponse = {
    data,
    status: statusCode,
    statusText: '',
    headers: {},
    config,
  }
  if (statusCode >= 400) {
    throw new AxiosError(
      'Request failed',
      'ERR_BAD_RESPONSE',
      config,
      undefined,
      response
    )
  }
  return response
}

function renderPanel() {
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  })
  originalAdapter = panelApi.defaults.adapter
  panelApi.defaults.adapter = adapter
  authenticated = true
  failedLogin = false
  failList = false
  listFailureStatus = 503
  staleCatalog = false
  emptyList = false
  detailStatus = 200
  snapshotDetail = snapshot
  requests = []
})

afterEach(async () => {
  client.clear()
  panelApi.defaults.adapter = originalAdapter
  await i18next.changeLanguage('en')
  i18next.removeResourceBundle('zh', 'translation')
})

describe('Panel authentication', () => {
  it('keeps backup data hidden until sign-in succeeds and clears it after sign-out', async () => {
    authenticated = false
    const user = userEvent.setup()
    renderPanel()
    await user.type(await screen.findByLabelText('Username'), 'admin')
    await user.type(
      screen.getByLabelText('Password'),
      'a-strong-panel-password'
    )
    expect(requests.some((request) => request.url === '/snapshots')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(
      await screen.findByRole('heading', { name: 'Services & backups' })
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(screen.queryByText('aaaaaaaa')).not.toBeInTheDocument()
  })

  it('shows a safe error when credentials are rejected without exposing the dashboard', async () => {
    authenticated = false
    failedLogin = true
    const user = userEvent.setup()
    renderPanel()
    await user.type(await screen.findByLabelText('Username'), 'admin')
    await user.type(screen.getByLabelText('Password'), 'incorrect')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in failed')
    expect(
      screen.queryByRole('heading', { name: 'Services & backups' })
    ).not.toBeInTheDocument()
  })

  it('returns to sign-in and removes visible backup data when the session expires', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('aaaaaaaa')
    authenticated = false
    await user.click(screen.getByRole('button', { name: 'Refresh view' }))
    expect(await screen.findByLabelText('Password')).toBeVisible()
    expect(screen.queryByText('aaaaaaaa')).not.toBeInTheDocument()
  })
})

describe('Backup discovery', () => {
  it('shows the source node with the same color in the table, details and current node status', async () => {
    const user = userEvent.setup()
    renderPanel()
    const table = await screen.findByRole('table')
    expect(
      within(table).getByRole('columnheader', { name: 'Source node' })
    ).toBeVisible()
    const sourceStyle = within(table)
      .getByText('primary-1')
      .getAttribute('style')
    const statusRegion = await screen.findByRole('region', {
      name: 'Current service status',
    })
    expect(within(statusRegion).getByText('Current node')).toBeVisible()
    expect(within(statusRegion).getByText('primary-1')).toHaveAttribute(
      'style',
      sourceStyle
    )
    await user.click(
      within(table).getByRole('button', { name: 'View snapshot aaaaaaaa' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Source node')).toBeVisible()
    expect(within(dialog).getByText('primary-1')).toHaveAttribute(
      'style',
      sourceStyle
    )
  })

  it('labels application snapshots as data backups and keeps raw tags collapsed', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(
      await screen.findByRole('button', { name: 'View snapshot aaaaaaaa' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Data backup')).toBeVisible()
    expect(within(dialog).getByText('new-api')).not.toBeVisible()
    expect(within(dialog).getByText('new-api:application')).not.toBeVisible()
    await user.click(within(dialog).getByText('Tags'))
    expect(within(dialog).getByText('new-api')).toBeVisible()
    expect(within(dialog).getByText('new-api:application')).toBeVisible()
    expect(
      within(dialog).queryByText('new-apinew-api:application')
    ).not.toBeInTheDocument()
  })

  it('keeps search and dates visible while secondary filters stay collapsed', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('aaaaaaaa')
    expect(screen.getByLabelText('Search backups')).toBeVisible()
    expect(screen.getByLabelText('Captured after')).toBeVisible()
    expect(screen.getByLabelText('Captured before')).toBeVisible()
    expect(screen.getByLabelText('Minimum size (MiB)')).not.toBeVisible()
    await user.click(screen.getByText('Advanced filters'))
    expect(screen.getByLabelText('Minimum size (MiB)')).toBeVisible()
    expect(
      screen.queryByText(
        'Find the right recovery point without changing your services.'
      )
    ).not.toBeInTheDocument()
  })

  it('asks for a narrower query when the backend refuses too many candidates', async () => {
    failList = true
    listFailureStatus = 400
    renderPanel()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Narrow the date range or search for a full snapshot ID.'
    )
  })

  it.each([
    [404, 'This snapshot no longer exists in the repository.'],
    [
      503,
      'Could not verify this backup. Check repository access or try again shortly.',
    ],
  ])(
    'shows a specific repository error for status %s and withholds the restore command',
    async (statusCode, message) => {
      detailStatus = Number(statusCode)
      const user = userEvent.setup()
      renderPanel()
      await user.click(
        await screen.findByRole('button', { name: 'View snapshot aaaaaaaa' })
      )
      const dialog = await screen.findByRole('dialog')
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        String(message)
      )
      expect(
        within(dialog).queryByRole('textbox', {
          name: 'Manual restore command',
        })
      ).not.toBeInTheDocument()
    }
  )

  it('resets pagination on applying filters, changing type and clearing filters', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('aaaaaaaa')
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByText('Page 2 of 2')
    await user.type(screen.getByLabelText('Search backups'), 'newapi')
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    await waitFor(() =>
      expect(requests.at(-1)?.params).toMatchObject({ q: 'newapi', page: 1 })
    )
    await user.click(screen.getByRole('button', { name: 'Log backup' }))
    await waitFor(() =>
      expect(requests.at(-1)?.params).toMatchObject({ kind: 'logs', page: 1 })
    )
    await user.click(screen.getByRole('button', { name: 'Reset' }))
    await waitFor(() => expect(requests.at(-1)?.params.q).toBeUndefined())
    expect(screen.getByLabelText('Search backups')).toHaveValue('')
    expect(requests.every((request) => request.method === 'get')).toBe(true)
  })

  it('rejects inverted date and size ranges before querying the server', async () => {
    const user = userEvent.setup()
    renderPanel()
    await screen.findByText('aaaaaaaa')
    await user.click(screen.getByText('Advanced filters'))
    await user.type(screen.getByLabelText('Minimum size (MiB)'), '100')
    await user.type(screen.getByLabelText('Maximum size (MiB)'), '1')
    const count = requests.length
    await user.click(screen.getByRole('button', { name: 'Apply filters' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Minimum values must not exceed maximum values'
    )
    expect(requests).toHaveLength(count)
  })

  it('opens snapshot details and only copies the manual recovery command', async () => {
    const user = userEvent.setup()
    const clipboard = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue()
    renderPanel()
    await user.click(
      await screen.findByRole('button', { name: 'View snapshot aaaaaaaa' })
    )
    const dialog = await screen.findByRole('dialog')
    const command = await within(dialog).findByRole('textbox', {
      name: 'Manual restore command',
    })
    expect(command).toHaveValue(snapshot.restore_command)
    expect(command).toHaveAttribute('readonly')
    await user.click(
      within(dialog).getByRole('button', { name: 'Copy command' })
    )
    expect(clipboard).toHaveBeenCalledWith(snapshot.restore_command)
    expect(
      await within(dialog).findByRole('button', { name: 'Copied' })
    ).toBeVisible()
    expect(requests.every((request) => request.method === 'get')).toBe(true)
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  })

  it.each([
    [
      'This log snapshot has no source node tag and cannot be restored safely',
      'This log snapshot has no source node tag and cannot be restored safely',
    ],
    [
      'Application restore requires a database or recovery node',
      'Application restore requires a database or recovery node',
    ],
    [
      'This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI',
      'This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI',
    ],
    [
      'Unknown repository error with private diagnostics',
      'Read-only access. Restore backups manually from the server terminal.',
    ],
  ])(
    'withholds the command and shows a safe explanation when restore is unavailable: %s',
    async (reason, message) => {
      snapshotDetail = {
        ...snapshot,
        restore_available: false,
        restore_command: '',
        restore_reason: reason,
      }
      const user = userEvent.setup()
      renderPanel()
      await user.click(
        await screen.findByRole('button', { name: 'View snapshot aaaaaaaa' })
      )
      const dialog = await screen.findByRole('dialog')
      await waitFor(() =>
        expect(within(dialog).getByRole('status')).toHaveTextContent(message)
      )
      expect(
        within(dialog).queryByRole('textbox', {
          name: 'Manual restore command',
        })
      ).not.toBeInTheDocument()
      expect(
        within(dialog).queryByRole('button', { name: 'Copy command' })
      ).not.toBeInTheDocument()
      expect(within(dialog).getByText(snapshot.id)).toBeVisible()
    }
  )

  it('translates a cross-node restore restriction when the language changes while details stay open', async () => {
    const restoreReason =
      'This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI'
    snapshotDetail = {
      ...snapshot,
      kind: 'logs',
      node_id: 'replica-2',
      restore_available: false,
      restore_command: '',
      restore_reason: restoreReason,
    }
    i18next.addResourceBundle('zh', 'translation', zhTranslations.translation)
    const user = userEvent.setup()
    renderPanel()
    await user.click(
      await screen.findByRole('button', { name: 'View snapshot aaaaaaaa' })
    )
    const dialog = await screen.findByRole('dialog')
    await waitFor(() =>
      expect(within(dialog).getByRole('status')).toHaveTextContent(
        restoreReason
      )
    )
    await act(async () => {
      await i18next.changeLanguage('zh')
    })
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      '此日志快照属于其他节点，请在来源节点恢复，或在命令行中明确指定 --node。'
    )
    expect(within(dialog).getByText('replica-2')).toBeVisible()
    expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('shows stale data warnings without hiding the available snapshots', async () => {
    staleCatalog = true
    renderPanel()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'catalog is outdated'
    )
    expect(await screen.findByText('aaaaaaaa')).toBeVisible()
  })

  it('shows an empty result state and disables pagination when filters have no matches', async () => {
    emptyList = true
    renderPanel()
    expect(
      await screen.findByText('No backups match these filters')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
  })

  it('offers a retry when the snapshot request fails', async () => {
    failList = true
    const user = userEvent.setup()
    renderPanel()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Backup lookup is unavailable'
    )
    failList = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('aaaaaaaa')).toBeVisible()
  })
})
