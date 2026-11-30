/*
Copyright (C) 2025 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Banner,
  Button,
  Card,
  DatePicker,
  Input,
  Space,
  Table,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import { Download, RefreshCw } from 'lucide-react';
import { IconSearch } from '@douyinfe/semi-icons';
import { showError } from '../../helpers/utils';
import { DATE_RANGE_PRESETS } from '../../constants/console.constants';
import { downloadUpstreamRiskFile } from '../../../../shared/upstream-risk-download';
import { getUpstreamRiskDownload, getUpstreamRiskRecords } from './api';

const EMPTY_FILTERS = {
  start: '',
  end: '',
  username: '',
  token_name: '',
  channel_id: '',
  model_name: '',
  request_id: '',
  client_ip: '',
};

export default function UpstreamRisk() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState(() => ({
    ...EMPTY_FILTERS,
    start: new Date(Date.now() - 24 * 60 * 60 * 1000),
  }));
  const [query, setQuery] = useState(() =>
    new URLSearchParams({
      start_timestamp: String(Math.floor(Date.now() / 1000) - 24 * 60 * 60),
    }).toString(),
  );
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState({
    items: [],
    total: 0,
    recording_enabled: false,
  });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const downloadController = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    getUpstreamRiskRecords(query, page, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, page, version]);

  useEffect(() => () => downloadController.current?.abort(), []);

  const search = (event) => {
    event.preventDefault();
    const params = new URLSearchParams();
    if (filters.start)
      params.set(
        'start_timestamp',
        String(Math.floor(new Date(filters.start).getTime() / 1000)),
      );
    if (filters.end)
      params.set(
        'end_timestamp',
        String(Math.floor(new Date(filters.end).getTime() / 1000)),
      );
    if (
      filters.start &&
      filters.end &&
      new Date(filters.start) > new Date(filters.end)
    ) {
      showError(t('End time must not be before start time'));
      return;
    }
    if (
      filters.channel_id &&
      (!/^[1-9]\d*$/.test(filters.channel_id) ||
        !Number.isSafeInteger(Number(filters.channel_id)))
    ) {
      showError(t('Enter a positive ID'));
      return;
    }
    for (const [key, value] of Object.entries(filters)) {
      if (key !== 'start' && key !== 'end' && value.trim())
        params.set(key, value.trim());
    }
    setQuery(params.toString());
    setPage(1);
    setVersion((value) => value + 1);
  };

  const download = async (record) => {
    if (downloadController.current) return;
    const controller = new AbortController();
    downloadController.current = controller;
    setDownloading(true);
    const path = record
      ? `/api/upstream-risk/${encodeURIComponent(record.id)}/download`
      : `/api/upstream-risk/export?${query}`;
    const filename = record
      ? `upstream-risk-${record.id}.txt`
      : `upstream-risk-${new Date().toISOString().slice(0, 10)}.zip`;
    try {
      await downloadUpstreamRiskFile(
        () => getUpstreamRiskDownload(path, controller.signal),
        filename,
        controller.signal,
      );
    } catch (error) {
      if (!controller.signal.aborted && error?.name !== 'AbortError') {
        showError(
          error?.message ===
            'Export is too large; narrow the filters and try again'
            ? t('Export is too large; narrow the filters and try again')
            : t('Unable to download upstream risk records'),
        );
      }
    } finally {
      downloadController.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  };

  const columns = [
    {
      title: t('Time'),
      dataIndex: 'created_at',
      width: 190,
      render: (value) => new Date(value * 1000).toLocaleString(),
    },
    {
      title: t('User'),
      dataIndex: 'username',
      width: 150,
      render: (value) => (
        <div className='truncate' title={value}>
          {value || '—'}
        </div>
      ),
    },
    {
      title: t('令牌'),
      dataIndex: 'token_name',
      width: 150,
      render: (value) => (
        <div className='truncate' title={value}>
          {value || '—'}
        </div>
      ),
    },
    {
      title: t('Channel'),
      dataIndex: 'channel_name',
      width: 150,
      render: (value, row) => (
        <>
          <div className='truncate' title={value}>
            {value || '—'}
          </div>
          <Typography.Text size='small' type='secondary'>
            #{row.channel_id}
          </Typography.Text>
        </>
      ),
    },
    {
      title: t('Model'),
      dataIndex: 'model_name',
      width: 170,
      render: (value, row) => (
        <>
          <div className='truncate' title={value}>
            {value || '—'}
          </div>
          <Typography.Text size='small' type='secondary'>
            {row.endpoint}
          </Typography.Text>
        </>
      ),
    },
    {
      title: t('Status'),
      dataIndex: 'status_code',
      width: 110,
      render: (value, row) => (
        <>
          <Tag color='red'>{value === 0 ? 'WebSocket' : value}</Tag>
          {!row.capture_complete && (
            <div className='mt-1'>
              <Tag color='orange'>{t('Incomplete capture')}</Tag>
            </div>
          )}
          <div className='text-xs mt-1'>{row.error_code}</div>
        </>
      ),
    },
    {
      title: t('Request ID'),
      dataIndex: 'request_id',
      width: 200,
      render: (value, row) => (
        <>
          <div className='truncate font-mono text-xs' title={value}>
            {value || '—'}
          </div>
          <Typography.Text size='small' type='secondary'>
            {row.client_ip}
          </Typography.Text>
        </>
      ),
    },
    {
      title: t('Actions'),
      width: 130,
      fixed: 'right',
      render: (_, row) => (
        <Button
          size='small'
          disabled={downloading || loading || failed}
          onClick={() => void download(row)}
        >
          {t('Download TXT')}
        </Button>
      ),
    },
  ];
  const filterFields = [
    ['username', 'Username'],
    ['token_name', 'Token Name'],
    ['channel_id', 'Channel ID'],
    ['model_name', 'Model'],
    ['request_id', 'Request ID'],
    ['client_ip', 'IP'],
  ];

  return (
    <div className='classic-console-page'>
      <Card bordered={false} shadows={false} className='classic-table-panel'>
        <div className='flex flex-col gap-4'>
          <div className='flex flex-wrap justify-between items-center gap-3'>
            <Space>
              <Typography.Title heading={4} className='!mb-0'>
                {t('Upstream risk control')}
              </Typography.Title>
              {!failed && (
                <Tag color={data.recording_enabled ? 'green' : 'grey'}>
                  {data.recording_enabled
                    ? t('Recording enabled')
                    : t('Recording disabled')}
                </Tag>
              )}
            </Space>
            <Space wrap>
              <Button
                icon={<RefreshCw size={16} />}
                disabled={loading}
                onClick={() => setVersion((value) => value + 1)}
              >
                {t('Refresh')}
              </Button>
              <Button
                icon={<Download size={16} />}
                disabled={loading || downloading || failed || !data.total}
                onClick={() => void download()}
              >
                {t('Download filtered requests')}
              </Button>
              {downloading && (
                <Button
                  onClick={() => {
                    downloadController.current?.abort();
                    setDownloading(false);
                  }}
                >
                  {t('Cancel')}
                </Button>
              )}
            </Space>
          </div>
          <form onSubmit={search} className='flex flex-col gap-2'>
            <div className='grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2'>
              <div className='col-span-1 lg:col-span-2'>
                <DatePicker
                  className='w-full'
                  type='dateTimeRange'
                  placeholder={[t('开始时间'), t('结束时间')]}
                  showClear
                  size='small'
                  value={[filters.start, filters.end].filter(Boolean)}
                  presets={DATE_RANGE_PRESETS.map((preset) => ({
                    text: t(preset.text),
                    start: preset.start(),
                    end: preset.end(),
                  }))}
                  onChange={(dates) =>
                    setFilters((current) => ({
                      ...current,
                      start: dates?.[0] || '',
                      end: dates?.[1] || '',
                    }))
                  }
                />
              </div>
              {filterFields.map(([key, label]) => (
                <Input
                  key={key}
                  className='min-w-0'
                  size='small'
                  aria-label={t(label)}
                  placeholder={t(label)}
                  prefix={<IconSearch aria-hidden='true' />}
                  showClear
                  inputMode={key === 'channel_id' ? 'numeric' : undefined}
                  value={filters[key]}
                  maxLength={key === 'model_name' ? 191 : 128}
                  onChange={(value) =>
                    setFilters((current) => ({ ...current, [key]: value }))
                  }
                />
              ))}
            </div>
            <div className='flex flex-wrap justify-end gap-2'>
              <Button
                htmlType='submit'
                type='tertiary'
                size='small'
                disabled={loading}
              >
                {t('Search')}
              </Button>
              <Button
                type='tertiary'
                size='small'
                disabled={loading}
                onClick={() => {
                  setFilters({ ...EMPTY_FILTERS });
                  setQuery('');
                  setPage(1);
                  setVersion((value) => value + 1);
                }}
              >
                {t('重置')}
              </Button>
            </div>
          </form>
          {failed && (
            <Banner
              type='danger'
              description={t('Unable to load upstream risk records')}
            />
          )}
          {!failed &&
            (data.recorder?.dropped > 0 || data.recorder?.failed > 0) && (
              <Banner
                type='warning'
                description={t(
                  'Some upstream risk records were not saved on this instance: {{dropped}} skipped, {{failed}} failed.',
                  {
                    dropped: data.recorder.dropped,
                    failed: data.recorder.failed,
                  },
                )}
              />
            )}
          <Table
            rowKey='id'
            dataSource={failed ? [] : data.items}
            columns={columns}
            loading={loading}
            empty={t('No upstream risk records')}
            scroll={{ x: 1350 }}
            expandedRowRender={(row) => (
              <pre className='max-h-48 overflow-auto whitespace-pre-wrap break-all p-3 rounded-lg bg-[var(--semi-color-fill-0)] text-xs'>
                {row.error_message || '—'}
              </pre>
            )}
            pagination={{
              currentPage: page,
              pageSize: 20,
              total: failed ? 0 : data.total,
              onPageChange: setPage,
              showTotal: true,
            }}
          />
        </div>
      </Card>
    </div>
  );
}
