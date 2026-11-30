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
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DatePicker,
  Input,
  Modal,
  Select,
  SideSheet,
  Space,
  Table,
  Tag,
} from '@douyinfe/semi-ui';
import { showError } from '../../helpers';
import { auditRequest } from './api';
import Matches from './Matches';
export default function Records() {
  const { t } = useTranslation();
  const [filters, setFilters] = useState({
    keyword: '',
    action: '',
    range: [],
  });
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState('');
  const [details, setDetails] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    auditRequest('/records?' + query + '&page=' + page)
      .then((data) => {
        if (alive) setRows(data);
      })
      .catch((error) => {
        if (alive) showError(error.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [query, page, version]);
  useEffect(() => {
    let alive = true;
    setDetails(null);
    setDetailError('');
    if (selected)
      auditRequest('/records/' + selected)
        .then((data) => {
          if (alive) setDetails(data);
        })
        .catch((error) => {
          if (alive) setDetailError(error.message);
        });
    return () => {
      alive = false;
    };
  }, [selected]);
  const search = () => {
    const params = new URLSearchParams({
      keyword: filters.keyword,
      action: filters.action,
    });
    if (filters.range?.[0])
      params.set(
        'start_timestamp',
        String(Math.floor(new Date(filters.range[0]).getTime() / 1000)),
      );
    if (filters.range?.[1])
      params.set(
        'end_timestamp',
        String(Math.floor(new Date(filters.range[1]).getTime() / 1000)),
      );
    setPage(1);
    setQuery(params.toString());
    setVersion((value) => value + 1);
  };
  const remove = (id = '') =>
    Modal.confirm({
      title: t('Delete'),
      onOk: async () => {
        try {
          await auditRequest('/records' + (id ? '/' + id : ''), 'DELETE');
          setSelected('');
          setVersion((value) => value + 1);
        } catch (error) {
          showError(error.message);
          throw error;
        }
      },
    });
  const columns = [
    {
      title: t('Time'),
      dataIndex: 'created_at',
      width: 190,
      render: (value) => new Date(value * 1000).toLocaleString(),
    },
    {
      title: t('API key name'),
      dataIndex: 'token_name',
      ellipsis: true,
      width: 180,
    },
    { title: t('Model'), dataIndex: 'model', ellipsis: true, width: 180 },
    {
      title: t('Action'),
      dataIndex: 'action',
      width: 100,
      render: (value) => (
        <Tag color={value === 'block' ? 'red' : 'blue'}>{t(value)}</Tag>
      ),
    },
    { title: t('Matches'), dataIndex: 'match_count', width: 80 },
    {
      title: t('Request ID'),
      dataIndex: 'request_id',
      ellipsis: true,
      width: 220,
    },
    {
      title: t('Actions'),
      width: 144,
      render: (_, row) => (
        <Space>
          <Button
            theme='borderless'
            size='small'
            onClick={() => setSelected(row.id)}
          >
            {t('Details')}
          </Button>
          <Button
            theme='borderless'
            size='small'
            type='danger'
            onClick={() => remove(row.id)}
          >
            {t('Delete')}
          </Button>
        </Space>
      ),
    },
  ];
  return (
    <div className='classic-audit-records'>
      <div className='classic-audit-filters'>
        <label className='classic-audit-keyword-filter'>
          {t('Search')}
          <Input
            aria-label={t('Request ID, key name or model')}
            placeholder={t('Request ID, key name or model')}
            maxLength={128}
            value={filters.keyword}
            onChange={(keyword) => setFilters({ ...filters, keyword })}
          />
        </label>
        <label className='classic-audit-action-filter'>
          {t('Action')}
          <Select
            aria-label={t('Action')}
            value={filters.action}
            onChange={(action) => setFilters({ ...filters, action })}
            optionList={[
              { value: '', label: t('All') },
              ...['warn', 'replace', 'block'].map((value) => ({
                value,
                label: t(value),
              })),
            ]}
          />
        </label>
        <label className='classic-audit-time-filter'>
          {t('Time')}
          <DatePicker
            type='dateTimeRange'
            aria-label={t('Time')}
            value={filters.range}
            onChange={(range) => setFilters({ ...filters, range: range || [] })}
          />
        </label>
        <Button theme='solid' onClick={search}>
          {t('Search')}
        </Button>
      </div>
      <div className='classic-audit-record-actions'>
        <Button type='danger' theme='borderless' onClick={() => remove()}>
          {t('Delete all my records')}
        </Button>
      </div>
      <Table
        className='classic-audit-record-table'
        size='small'
        rowKey='id'
        dataSource={rows.items}
        columns={columns}
        loading={loading}
        empty={t('No audit records')}
        scroll={{ x: 1094 }}
        pagination={{
          currentPage: page,
          pageSize: 20,
          total: rows.total,
          onPageChange: setPage,
        }}
      />
      <SideSheet
        title={t('Match details')}
        className='classic-audit-details'
        visible={!!selected}
        width={640}
        onCancel={() => setSelected('')}
        style={{ maxWidth: '100vw' }}
        keepDOM={false}
      >
        {details ? (
          <Matches result={details} />
        ) : (
          <p role='status'>{detailError || t('Loading...')}</p>
        )}
      </SideSheet>
    </div>
  );
}
/*
Copyright (C) 2023-2026 QuantumNous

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
