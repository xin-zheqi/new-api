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

import React from 'react';
import { Skeleton } from '@douyinfe/semi-ui';
import { renderNumber, renderQuota } from '../../../helpers';
import CompactModeToggle from '../../common/ui/CompactModeToggle';
import { useMinimumLoadingTime } from '../../../hooks/common/useMinimumLoadingTime';

const LogsActions = ({
  stat,
  loadingStat,
  showStat,
  compactMode,
  setCompactMode,
  t,
}) => {
  const showSkeleton = useMinimumLoadingTime(loadingStat);
  const needSkeleton = showSkeleton || (!showStat && stat !== null);

  const placeholder = (
    <div className='classic-log-stat-strip'>
      {[108, 65, 70, 45, 46].map((width) => (
        <Skeleton.Title
          key={width}
          style={{ width, height: 24, borderRadius: 4 }}
        />
      ))}
    </div>
  );

  return (
    <div className='flex flex-col md:flex-row justify-between items-start md:items-center gap-3 w-full'>
      <Skeleton
        className='classic-log-stat-loading'
        loading={needSkeleton}
        active
        placeholder={placeholder}
      >
        <dl className='classic-log-stat-strip'>
          <div className='classic-log-stat'>
            <dt>{t('消耗额度')}</dt>
            <dd>{stat ? renderQuota(stat.quota ?? 0) : '—'}</dd>
          </div>
          <div className='classic-log-stat'>
            <dt>{t('请求次数')}</dt>
            <dd title={stat ? String(stat.count ?? 0) : undefined}>
              {stat ? renderNumber(stat.count ?? 0) : '—'}
            </dd>
          </div>
          <div className='classic-log-stat'>
            <dt>Token</dt>
            <dd
              title={
                stat?.token_pending ? t('计算中') : stat?.token?.toString()
              }
            >
              {stat && !stat.token_pending
                ? renderNumber(stat.token ?? 0)
                : '—'}
            </dd>
          </div>
          <div className='classic-log-stat'>
            <dt>RPM</dt>
            <dd>{stat ? renderNumber(stat.rpm ?? 0) : '—'}</dd>
          </div>
          <div className='classic-log-stat'>
            <dt>TPM</dt>
            <dd title={stat?.tpm_pending ? t('计算中') : undefined}>
              {stat && !stat.tpm_pending ? renderNumber(stat.tpm ?? 0) : '—'}
            </dd>
          </div>
        </dl>
      </Skeleton>

      <div className='classic-log-toolbar'>
        <CompactModeToggle
          compactMode={compactMode}
          setCompactMode={setCompactMode}
          t={t}
        />
      </div>
    </div>
  );
};

export default LogsActions;
