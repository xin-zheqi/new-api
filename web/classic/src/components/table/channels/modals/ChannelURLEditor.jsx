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
import { Button, Input, Select } from '@douyinfe/semi-ui';
import { IconDelete, IconPlus } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { CHANNEL_URL_STRATEGIES, MAX_CHANNEL_URLS } from './channelURLs';

export default function ChannelURLEditor(props) {
  const { t } = useTranslation();
  const labelId = useId();
  const strategyId = useId();
  const urls = props.urls || [];
  return (
    <section
      className='flex min-w-0 flex-col gap-3 py-2 text-[15px] leading-normal'
      aria-labelledby={labelId}
    >
      <div className='flex items-center justify-between gap-2'>
        <strong id={labelId} className='text-base font-semibold'>
          {t('Alternative URLs')}
        </strong>
        <Button
          htmlType='button'
          style={{ fontSize: 15, minHeight: 40 }}
          type='tertiary'
          icon={<IconPlus aria-hidden='true' />}
          disabled={props.disabled || urls.length >= MAX_CHANNEL_URLS - 1}
          onClick={() => props.onURLsChange([...urls, ''])}
        >
          {t('Add URL')}
        </Button>
      </div>
      {urls.map((url, index) => (
        <div
          key={index}
          className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5'
        >
          <label
            className='col-span-2 font-medium'
            htmlFor={`${labelId}-${index}`}
          >
            {t('Alternative URL {{number}}', { number: index + 1 })}
          </label>
          <Input
            id={`${labelId}-${index}`}
            className='min-w-0 [&_input]:text-base'
            size='large'
            inputMode='url'
            autoCapitalize='none'
            spellCheck={false}
            value={url}
            disabled={props.disabled}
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
            style={{ minHeight: 40, minWidth: 40 }}
            title={t('Remove URL {{number}}', { number: index + 1 })}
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
          <div className='flex flex-col gap-1.5'>
            <label id={strategyId} className='font-medium'>
              {t('URL selection strategy')}
            </label>
            <Select
              className='w-full'
              size='large'
              dropdownClassName='[&_.semi-select-option]:text-[15px]'
              aria-labelledby={strategyId}
              value={props.strategy || 'random'}
              disabled={props.disabled}
              onChange={props.onStrategyChange}
              optionList={Object.entries(CHANNEL_URL_STRATEGIES).map(
                ([value, key]) => ({ value, label: t(key) }),
              )}
            />
          </div>
          <p className='text-[var(--semi-color-text-1)]'>
            {t(
              'Use equivalent entrances of the same upstream with the same credentials and model access.',
            )}
          </p>
        </>
      )}
    </section>
  );
}
