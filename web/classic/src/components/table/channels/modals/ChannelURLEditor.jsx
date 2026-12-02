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
import React, { useId } from 'react';
import { Button, Input, Select, Typography } from '@douyinfe/semi-ui';
import { IconDelete, IconPlus } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { MAX_CHANNEL_URLS } from './channelURLs';

export default function ChannelURLEditor(props) {
  const { t } = useTranslation();
  const labelId = useId();
  const strategyId = useId();
  const urls = props.urls || [];
  return (
    <section className='flex flex-col gap-3 py-2' aria-labelledby={labelId}>
      <div className='flex items-center justify-between gap-2'>
        <Typography.Text id={labelId} strong>
          {t('Alternative URLs')}
        </Typography.Text>
        <Button
          htmlType='button'
          size='small'
          type='tertiary'
          icon={<IconPlus aria-hidden='true' />}
          disabled={props.disabled || urls.length >= MAX_CHANNEL_URLS - 1}
          onClick={() => props.onURLsChange([...urls, ''])}
        >
          {t('Add URL')}
        </Button>
      </div>
      {urls.map((url, index) => (
        <div key={index} className='flex min-w-0 items-center gap-2'>
          <Input
            className='min-w-0 flex-1'
            value={url}
            disabled={props.disabled}
            aria-label={t('Alternative URL {{number}}', { number: index + 1 })}
            placeholder='https://api.example.com'
            onChange={(value) =>
              props.onURLsChange(
                urls.map((entry, row) => (row === index ? value : entry)),
              )
            }
          />
          <Button
            htmlType='button'
            theme='borderless'
            type='tertiary'
            icon={<IconDelete />}
            disabled={props.disabled}
            aria-label={t('Remove URL {{number}}', { number: index + 1 })}
            onClick={() =>
              props.onURLsChange(urls.filter((_, row) => row !== index))
            }
          />
        </div>
      ))}
      {urls.length > 0 && (
        <>
          <label id={strategyId} className='text-sm font-medium'>
            {t('URL selection strategy')}
          </label>
          <Select
            className='w-full'
            aria-labelledby={strategyId}
            value={props.strategy || 'random'}
            disabled={props.disabled}
            onChange={props.onStrategyChange}
            optionList={[
              { value: 'random', label: t('Random') },
              { value: 'round_robin', label: t('Round robin') },
              { value: 'latency', label: t('Lowest latency') },
            ]}
          />
          <Typography.Text type='tertiary'>
            {t(
              'Use equivalent entrances of the same upstream with the same credentials and model access.',
            )}
          </Typography.Text>
        </>
      )}
    </section>
  );
}
