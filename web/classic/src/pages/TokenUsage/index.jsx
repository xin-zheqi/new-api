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

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Col,
  DatePicker,
  Empty,
  Input,
  Row,
  Select,
  Table,
  Tag,
  Typography,
} from '@douyinfe/semi-ui';
import { VChart } from '../../components/common/ui/VChart';
import { API, renderNumber, renderQuota, showError } from '../../helpers';
import CardPro from '../../components/common/ui/CardPro';
import CardTable from '../../components/common/ui/CardTable';
import { useIsMobile } from '../../hooks/common/useIsMobile';
import { createCardProPagination } from '../../helpers/utils';
import { IconSearch } from '@douyinfe/semi-icons';
import '../../styles/enterprise-resources.css';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

function unix(date) {
  if (!date) return undefined;
  const value =
    date instanceof Date ? date.getTime() : new Date(date).getTime();
  if (!Number.isFinite(value)) return undefined;
  return Math.floor(value / 1000);
}

function getPresetRange(type) {
  const now = new Date();
  const start = new Date(now);
  const end = new Date(now);
  if (type === 'today') {
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (type === 'yesterday') {
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    end.setDate(end.getDate() - 1);
    end.setHours(23, 59, 59, 999);
  } else if (type === '7d') {
    start.setDate(start.getDate() - 6);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (type === '30d') {
    start.setDate(start.getDate() - 29);
    start.setHours(0, 0, 0, 0);
    end.setHours(23, 59, 59, 999);
  } else if (type === 'month') {
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    end.setMonth(end.getMonth() + 1, 0);
    end.setHours(23, 59, 59, 999);
  } else {
    return [null, null];
  }
  return [start, end];
}

function formatTokens(value) {
  const n = Number(value || 0);
  if (n === 0) return '-';
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(1)}K`;
  if (n < 1000000000) return `${(n / 1000000).toFixed(2)}M`;
  return `${(n / 1000000000).toFixed(2)}B`;
}

function statusTag(status, t) {
  if (status === 1) return <Tag color='green'>{t('已启用')}</Tag>;
  if (status === 2) return <Tag color='grey'>{t('已禁用')}</Tag>;
  if (status === 3) return <Tag color='orange'>{t('已过期')}</Tag>;
  if (status === 4) return <Tag color='red'>{t('已耗尽')}</Tag>;
  return <Tag>{t('未知状态')}</Tag>;
}

function formatDisplayKey(key) {
  if (!key) return 'sk-...';
  return key.startsWith('sk-') ? key : `sk-${key}`;
}

function UsagePie({ models }) {
  const { t } = useTranslation();
  const values = (models || [])
    .filter((model) => model.quota > 0)
    .slice(0, 12)
    .map((model) => ({
      model: model.model_name || t('未知模型'),
      quota: model.quota,
      quotaText: renderQuota(model.quota, 4),
    }));

  if (values.length === 0) {
    return (
      <div className='flex items-center justify-center h-48 border rounded-md text-semi-color-text-2'>
        {t('暂无用量数据')}
      </div>
    );
  }

  return (
    <div style={{ height: 240 }}>
      <VChart
        spec={{
          background: 'transparent',
          type: 'pie',
          data: [{ id: 'usage', values }],
          outerRadius: 0.78,
          innerRadius: 0.45,
          valueField: 'quota',
          categoryField: 'model',
          legends: { visible: true, orient: 'bottom' },
          tooltip: {
            mark: {
              content: [
                {
                  key: (datum) => datum.model,
                  value: (datum) => datum.quotaText,
                },
              ],
            },
          },
        }}
      />
    </div>
  );
}

function ExpandedRow({ record }) {
  const { t } = useTranslation();
  const columns = [
    {
      title: t('模型'),
      dataIndex: 'model_name',
      render: (text) => text || t('未知模型'),
    },
    {
      title: t('用量'),
      dataIndex: 'quota',
      align: 'right',
      render: (text) => renderQuota(text, 4),
    },
    {
      title: t('总 Tokens'),
      dataIndex: 'total_tokens',
      align: 'right',
      render: formatTokens,
    },
    {
      title: t('提示 Tokens'),
      dataIndex: 'prompt_tokens',
      align: 'right',
      render: formatTokens,
    },
    {
      title: t('补全 Tokens'),
      dataIndex: 'completion_tokens',
      align: 'right',
      render: formatTokens,
    },
    {
      title: t('请求次数'),
      dataIndex: 'requests',
      align: 'right',
      render: renderNumber,
    },
  ];

  return (
    <div className='p-3'>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={8}>
          <div className='space-y-3'>
            <Typography.Text strong>{t('模型分布')}</Typography.Text>
            <UsagePie models={record.models} />
          </div>
        </Col>
        <Col xs={24} lg={16}>
          <div className='space-y-3'>
            <Typography.Text strong>{t('模型明细')}</Typography.Text>
            <Table
              columns={columns}
              dataSource={record.models || []}
              pagination={false}
              rowKey='model_name'
              size='small'
            />
          </div>
        </Col>
      </Row>
    </div>
  );
}

export default function TokenUsage() {
  const { t, i18n } = useTranslation();
  const dateShortcutsLabelId = useId();
  const [exporting, setExporting] = useState(false);
  const exportWorkbook = async () => {
    if (!appliedFilters || loading || exporting) return;
    setExporting(true);
    try {
      const response = await API.get('/api/token/usage/export', {
        responseType: 'blob',
        params: {
          ...appliedFilters,
          lang: i18n.language,
        },
      });
      const blob = response.data;
      if (!blob.type.includes('spreadsheetml')) {
        let message = t('Export failed');
        try {
          message = JSON.parse(await blob.text()).message || message;
        } catch {
          /* Not an XLSX response. */
        }
        throw new Error(message);
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'token-usage.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      showError(error.message || t('Export failed'));
    } finally {
      setExporting(false);
    }
  };
  const isMobile = useIsMobile();
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [keyword, setKeyword] = useState('');
  const [range, setRange] = useState(() => getPresetRange('7d'));
  const [rangePreset, setRangePreset] = useState('7d');
  const [appliedFilters, setAppliedFilters] = useState(null);
  const initialFilters = useRef({
    keyword: '',
    start_timestamp: unix(range?.[0]),
    end_timestamp: unix(range?.[1]),
  });
  const requestSequence = useRef(0);

  // Preserve this query contract when syncing the enterprise UI to main:
  // only successful queries commit filters/page; exports never use draft edits.
  const loadData = async (
    nextPage = page,
    nextSize = pageSize,
    filters = appliedFilters || initialFilters.current,
  ) => {
    const sequence = ++requestSequence.current;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('p', String(nextPage));
      params.set('page_size', String(nextSize));
      if (filters.keyword) params.set('keyword', filters.keyword);
      if (filters.start_timestamp !== undefined) {
        params.set('start_timestamp', String(filters.start_timestamp));
      }
      if (filters.end_timestamp !== undefined) {
        params.set('end_timestamp', String(filters.end_timestamp));
      }
      const res = await API.get(`/api/token/usage/models?${params}`);
      if (sequence !== requestSequence.current) return;
      const { success, message, data } = res.data || {};
      if (!success) {
        showError(message || t('加载令牌用量失败'));
        return;
      }
      setItems(data?.page?.items || []);
      setTotal(data?.page?.total || 0);
      setSummary(data?.summary || {});
      setPage(nextPage);
      setPageSize(nextSize);
      setAppliedFilters(filters);
    } catch (error) {
      if (sequence === requestSequence.current) {
        showError(error.message || t('加载令牌用量失败'));
      }
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  };

  const applyFilters = () =>
    loadData(1, pageSize, {
      keyword: keyword.trim(),
      start_timestamp: unix(range?.[0]),
      end_timestamp: unix(range?.[1]),
    });

  useEffect(() => {
    loadData(1, 20, initialFilters.current);
    return () => {
      // Ignore responses after unmount, including React StrictMode's first run.
      requestSequence.current += 1;
    };
  }, []);

  const columns = useMemo(
    () => [
      {
        title: t('API Key'),
        dataIndex: 'key',
        render: (text, record) => (
          <div>
            <div className='font-medium'>
              {record.token_name || t('令牌名称')}
            </div>
            <Typography.Text type='tertiary' size='small' className='font-mono'>
              {formatDisplayKey(text)}
            </Typography.Text>
          </div>
        ),
      },
      {
        title: t('状态'),
        dataIndex: 'status',
        render: (status) => statusTag(status, t),
      },
      {
        title: t('用量'),
        dataIndex: 'quota',
        align: 'right',
        render: (text) => renderQuota(text, 4),
      },
      {
        title: t('模型'),
        dataIndex: 'model_count',
        align: 'right',
      },
      {
        title: t('总 Tokens'),
        dataIndex: 'total_tokens',
        align: 'right',
        render: formatTokens,
      },
      {
        title: t('请求次数'),
        dataIndex: 'requests',
        align: 'right',
        render: renderNumber,
      },
    ],
    [t],
  );

  const statsArea = (
    <dl className='classic-usage-summary' aria-label={t('令牌用量')}>
      <div className='classic-usage-metric'>
        <dt>{t('总用量')}</dt>
        <dd>{renderQuota(summary.quota || 0, 4)}</dd>
      </div>
      <div className='classic-usage-metric'>
        <dt>{t('请求次数')}</dt>
        <dd>{renderNumber(summary.requests || 0)}</dd>
      </div>
      <div className='classic-usage-metric'>
        <dt>{t('总 Tokens')}</dt>
        <dd>{formatTokens(summary.total_tokens || 0)}</dd>
      </div>
      <div className='classic-usage-metric'>
        <dt>{t('活跃令牌')}</dt>
        <dd>
          {summary.active_key_count || 0}/{summary.total_key_count || 0}
        </dd>
      </div>
    </dl>
  );

  const searchArea = (
    <div className='classic-usage-filters'>
      <Input
        className='classic-usage-keyword'
        prefix={<IconSearch />}
        placeholder={t('按令牌名称筛选')}
        value={keyword}
        onChange={setKeyword}
        onEnterPress={applyFilters}
      />
      <div className='classic-usage-preset'>
        <span id={dateShortcutsLabelId} className='sr-only'>
          {t('Date shortcuts')}
        </span>
        <Select
          aria-labelledby={dateShortcutsLabelId}
          value={rangePreset}
          placeholder={t('自定义')}
          onChange={(preset) => {
            setRangePreset(preset);
            setRange(getPresetRange(preset));
          }}
          optionList={[
            { value: 'today', label: t('今天') },
            { value: 'yesterday', label: t('昨天') },
            { value: '7d', label: t('7天') },
            { value: '30d', label: t('30天') },
            { value: 'month', label: t('本月') },
            { value: 'all', label: t('全部时间') },
          ]}
        />
      </div>
      <DatePicker
        className='classic-usage-date-range'
        type='dateTimeRange'
        value={range}
        onChange={(value) => {
          setRange(value || [null, null]);
          setRangePreset(undefined);
        }}
        showClear
      />
      <div className='classic-usage-filter-actions'>
        <Button theme='solid' onClick={applyFilters}>
          {t('查询')}
        </Button>
        <Button
          loading={exporting}
          disabled={loading || !appliedFilters}
          onClick={exportWorkbook}
        >
          {t('Export spreadsheet')}
        </Button>
      </div>
    </div>
  );

  return (
    <section
      className='classic-console-page classic-token-usage-page'
      aria-labelledby='token-usage-title'
    >
      <header className='classic-resource-page-header'>
        <h1 id='token-usage-title'>{t('令牌用量')}</h1>
        <Button
          theme='outline'
          loading={loading}
          onClick={() => loadData(1, pageSize)}
        >
          {t('刷新')}
        </Button>
      </header>
      <CardPro
        className='classic-token-usage-panel'
        type='type2'
        collapseMobileActions={false}
        statsArea={statsArea}
        searchArea={searchArea}
        paginationArea={createCardProPagination({
          currentPage: page,
          pageSize,
          total,
          onPageChange: (nextPage) => {
            loadData(nextPage, pageSize);
          },
          onPageSizeChange: (nextSize) => {
            loadData(1, nextSize);
          },
          isMobile,
          t,
        })}
        t={t}
      >
        <CardTable
          columns={columns}
          dataSource={items}
          loading={loading}
          rowKey='token_id'
          empty={<Empty description={t('暂无令牌用量')} />}
          expandedRowRender={(record) => <ExpandedRow record={record} />}
          hideExpandedColumn={false}
          expandRowByClick
          pagination={{
            currentPage: page,
            pageSize,
            total,
            pageSizeOpts: PAGE_SIZE_OPTIONS,
            showSizeChanger: true,
            onPageChange: (nextPage) => {
              loadData(nextPage, pageSize);
            },
            onPageSizeChange: (nextSize) => {
              loadData(1, nextSize);
            },
          }}
          hidePagination={true}
          className='overflow-hidden'
          size='small'
        />
      </CardPro>
    </section>
  );
}
