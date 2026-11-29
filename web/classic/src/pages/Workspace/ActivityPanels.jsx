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
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { renderQuota } from '../../helpers/render';
import { ResourceFeedback } from './ResourcePanels';

export { UsagePreview } from './UsagePreview';

export function RecentActivity({ state, onRetry, to }) {
  const { t, i18n } = useTranslation();
  return (
    <section
      className='classic-resource-panel classic-workspace-activity'
      data-testid='workspace-activity'
      aria-labelledby='workspace-activity-title'
      aria-busy={state.loading}
    >
      <header className='classic-resource-heading'>
        <h2 id='workspace-activity-title'>{t('Recent usage records')}</h2>
        <Link to={to}>
          {t('使用日志')}
          <ArrowRight size={15} aria-hidden='true' />
        </Link>
      </header>
      <ResourceFeedback state={state} onRetry={onRetry} />
      {state.data &&
        (state.data.items.length ? (
          <div className='classic-activity-table-wrap'>
            {/* Explicit table roles preserve semantics when mobile rows use a grid. */}
            <table className='classic-activity-table' role='table'>
              <thead role='rowgroup'>
                <tr role='row'>
                  <th scope='col' role='columnheader'>
                    {t('时间')}
                  </th>
                  <th scope='col' role='columnheader'>
                    {t('模型')} / {t('令牌')}
                  </th>
                  <th scope='col' role='columnheader'>
                    {t('类型')}
                  </th>
                  <th scope='col' role='columnheader'>
                    Tokens
                  </th>
                  <th scope='col' role='columnheader'>
                    {t('消耗')}
                  </th>
                </tr>
              </thead>
              <tbody role='rowgroup'>
                {state.data.items.map((item, index) => (
                  <tr
                    role='row'
                    key={`${item.request_id}-${item.created_at}-${index}`}
                  >
                    <td role='cell'>
                      <time
                        dateTime={new Date(
                          item.created_at * 1000,
                        ).toISOString()}
                      >
                        {new Date(item.created_at * 1000).toLocaleString(
                          i18n.language,
                          {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                            hour12: false,
                          },
                        )}
                      </time>
                    </td>
                    <td role='cell'>
                      <strong title={item.model_name}>
                        {item.model_name || '—'}
                      </strong>
                      <span title={item.token_name}>
                        {item.token_name || '—'}
                      </span>
                    </td>
                    <td role='cell'>
                      <span
                        className={`classic-resource-status classic-resource-status-${item.type === 5 ? 'danger' : 'muted'}`}
                      >
                        {item.type === 5 ? t('错误') : t('消费')}
                      </span>
                    </td>
                    <td role='cell'>
                      <span
                        className='classic-activity-mobile-label'
                        aria-hidden='true'
                      >
                        Tokens
                      </span>
                      {item.type === 5
                        ? '—'
                        : (
                            item.prompt_tokens + item.completion_tokens
                          ).toLocaleString(i18n.language)}
                    </td>
                    <td role='cell'>
                      <span
                        className='classic-activity-mobile-label'
                        aria-hidden='true'
                      >
                        {t('消耗')}
                      </span>
                      {item.type === 5 ? '—' : renderQuota(item.quota)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className='classic-activity-range'>
              {t('Latest 5 records within 7 days')}
            </p>
          </div>
        ) : (
          <div className='classic-resource-empty'>
            <p>{t('No usage records in the last 7 days')}</p>
          </div>
        ))}
    </section>
  );
}
