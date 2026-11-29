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

import React, { useId, useState } from 'react';
import { Button, Form } from '@douyinfe/semi-ui';
import {
  IconChevronDown,
  IconChevronUp,
  IconSearch,
} from '@douyinfe/semi-icons';
import { DATE_RANGE_PRESETS } from '../../../constants/console.constants';

const LogsFilters = ({
  formInitValues,
  setFormApi,
  refresh,
  setShowColumnSelector,
  formApi,
  setLogType,
  loading,
  exportLogs,
  exportingLogs,
  canExportLogs,
  isAdminUser,
  t,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [filterValues, setFilterValues] = useState(formInitValues || {});
  const advancedId = useId();
  const fields = [
    ...(isAdminUser ? [{ field: 'username', label: t('用户名称') }] : []),
    { field: 'token_name', label: t('令牌名称') },
    { field: 'model_name', label: t('模型名称') },
    ...(isAdminUser ? [{ field: 'channel', label: t('渠道 ID') }] : []),
    { field: 'group', label: t('分组') },
    { field: 'request_id', label: t('Request ID') },
  ];
  const extraCount =
    fields.filter(
      ({ field }) => String(filterValues[field] ?? '').trim() !== '',
    ).length + (Number(filterValues.logType || 0) !== 0 ? 1 : 0);

  return (
    <Form
      initValues={formInitValues}
      getFormApi={(api) => setFormApi(api)}
      onSubmit={refresh}
      onValueChange={setFilterValues}
      allowEmpty={true}
      autoComplete='off'
      layout='vertical'
      trigger='change'
      stopValidateWithError={false}
    >
      <div className='classic-log-filters'>
        <div className='classic-log-filter-primary-row'>
          <div className='classic-log-date-range'>
            <Form.DatePicker
              field='dateRange'
              className='w-full'
              type='dateTimeRange'
              placeholder={[t('开始时间'), t('结束时间')]}
              showClear
              pure
              size='small'
              presets={DATE_RANGE_PRESETS.map((preset) => ({
                text: t(preset.text),
                start: preset.start(),
                end: preset.end(),
              }))}
            />
          </div>
          <div className='classic-log-filter-buttons'>
            <Button
              type='primary'
              className='classic-log-filter-primary'
              htmlType='submit'
              loading={loading}
              size='small'
            >
              {t('查询')}
            </Button>
            <Button
              type='tertiary'
              htmlType='button'
              size='small'
              onClick={() => {
                if (formApi) {
                  formApi.reset();
                  setLogType(0);
                  setTimeout(() => refresh(), 100);
                }
              }}
            >
              {t('重置')}
            </Button>
            <Button
              type='tertiary'
              htmlType='button'
              size='small'
              icon={
                expanded ? (
                  <IconChevronUp aria-hidden='true' />
                ) : (
                  <IconChevronDown aria-hidden='true' />
                )
              }
              aria-expanded={expanded}
              aria-controls={advancedId}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? t('收起') : t('More filters')}
              {extraCount > 0 && (
                <span
                  className='classic-log-filter-count'
                  title={t('{{count}} selected', { count: extraCount })}
                >
                  {extraCount}
                </span>
              )}
            </Button>
            <Button
              type='tertiary'
              htmlType='button'
              onClick={() => setShowColumnSelector(true)}
              size='small'
            >
              {t('列设置')}
            </Button>
            <Button
              type='tertiary'
              htmlType='button'
              onClick={exportLogs}
              loading={exportingLogs}
              disabled={loading || exportingLogs || !canExportLogs}
              size='small'
            >
              {exportingLogs ? t('Exporting...') : t('Export table')}
            </Button>
          </div>
        </div>
        {/* Keep fields mounted: collapsing the form must never unregister or clear an applied filter. */}
        <div
          id={advancedId}
          hidden={!expanded}
          className='classic-log-advanced classic-log-filter-grid'
        >
          {fields.map(({ field, label }) => (
            <Form.Input
              key={field}
              field={field}
              label={label}
              prefix={<IconSearch />}
              placeholder={label}
              showClear
              size='small'
            />
          ))}
          <Form.Select
            field='logType'
            label={t('日志类型')}
            placeholder={t('日志类型')}
            className='w-full'
            showClear
            size='small'
            onChange={() => {
              // The form commits its value before the existing automatic query runs.
              setTimeout(() => refresh(), 0);
            }}
          >
            <Form.Select.Option value='0'>{t('全部')}</Form.Select.Option>
            <Form.Select.Option value='1'>{t('充值')}</Form.Select.Option>
            <Form.Select.Option value='2'>{t('消费')}</Form.Select.Option>
            <Form.Select.Option value='3'>{t('管理')}</Form.Select.Option>
            <Form.Select.Option value='4'>{t('系统')}</Form.Select.Option>
            <Form.Select.Option value='5'>{t('错误')}</Form.Select.Option>
            <Form.Select.Option value='6'>{t('退款')}</Form.Select.Option>
            <Form.Select.Option value='7'>{t('登录')}</Form.Select.Option>
          </Form.Select>
        </div>
      </div>
    </Form>
  );
};

export default LogsFilters;
