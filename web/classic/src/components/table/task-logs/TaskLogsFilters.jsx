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

const TaskLogsFilters = ({
  formInitValues,
  setFormApi,
  refresh,
  setShowColumnSelector,
  formApi,
  loading,
  isAdminUser,
  t,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [filterValues, setFilterValues] = useState(formInitValues || {});
  const advancedId = useId();
  const extraCount = ['task_id', ...(isAdminUser ? ['channel_id'] : [])].filter(
    (field) => String(filterValues[field] ?? '').trim() !== '',
  ).length;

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
          {/* 时间选择器 */}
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
          </div>
        </div>
        {/* Keep fields registered when collapsed; hiding filters never clears their values. */}
        <div
          id={advancedId}
          hidden={!expanded}
          className='classic-log-advanced classic-log-filter-grid'
        >
          {/* 任务 ID */}
          <Form.Input
            field='task_id'
            label={t('任务 ID')}
            prefix={<IconSearch />}
            placeholder={t('任务 ID')}
            showClear
            size='small'
          />

          {/* 渠道 ID - 仅管理员可见 */}
          {isAdminUser && (
            <Form.Input
              field='channel_id'
              label={t('渠道 ID')}
              prefix={<IconSearch />}
              placeholder={t('渠道 ID')}
              showClear
              size='small'
            />
          )}
        </div>
      </div>
    </Form>
  );
};

export default TaskLogsFilters;
