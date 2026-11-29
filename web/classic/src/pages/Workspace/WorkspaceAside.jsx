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

import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { marked } from 'marked';
import { renderQuota } from '../../helpers/render';
import SafeHtml from '../../components/common/SafeHtml';
import NoticeModal from '../../components/layout/NoticeModal';
import { useIsMobile } from '../../hooks/common/useIsMobile';

export function AccountPanel({ user, links, tokens, subscriptions }) {
  const { t } = useTranslation();
  const identities = {
    personal: t('个人'),
    student: t('学生'),
    university: t('高校'),
    enterprise: t('企业'),
  };
  return (
    <section
      className='classic-resource-panel classic-workspace-account'
      data-testid='workspace-account'
      aria-labelledby='workspace-account-title'
    >
      <div className='classic-workspace-account-heading'>
        <div>
          <h2 id='workspace-account-title'>
            {user?.display_name || user?.username || '—'}
          </h2>
          <span>
            {identities[user?.identity] || t('个人')}
            {user?.group && <> · {user.group}</>}
          </span>
        </div>
        {links.personal && (
          <Link to={links.personal.to} aria-label={links.personal.text}>
            <ChevronRight size={20} />
          </Link>
        )}
      </div>
      {links.topup && (
        <div className='classic-workspace-balance'>
          <span>{t('Account balance')}</span>
          <strong>
            {Number.isFinite(user?.quota) ? renderQuota(user.quota) : '—'}
          </strong>
          <div className='classic-account-actions'>
            <Link to={links.topup.to}>{t('Wallet and billing')}</Link>
            {links.invoice && (
              <Link to={links.invoice.to}>{links.invoice.text}</Link>
            )}
          </div>
        </div>
      )}
      {links.token && (
        <div className='classic-account-resource'>
          <span>{t('API access tokens')}</span>
          <strong>{tokens?.data?.total ?? '—'}</strong>
          <Link to={links.token.to}>
            {t('Manage tokens')}
            <ChevronRight size={14} aria-hidden='true' />
          </Link>
        </div>
      )}
      {links.topup && (
        <div className='classic-account-resource'>
          <span>{t('Active subscriptions')}</span>
          {subscriptions?.data?.total === 0 ? (
            <p>{t('No active subscriptions')}</p>
          ) : (
            <strong>{subscriptions?.data?.total ?? '—'}</strong>
          )}
          <Link to={links.topup.to}>
            {subscriptions?.data?.total ? t('管理') : t('Explore plans')}
            <ChevronRight size={14} aria-hidden='true' />
          </Link>
        </div>
      )}
      {!links.topup && links.invoice && (
        <Link className='classic-workspace-invoice' to={links.invoice.to}>
          {links.invoice.text}
          <ChevronRight size={16} aria-hidden='true' />
        </Link>
      )}
    </section>
  );
}

export function AnnouncementPanel({ announcements }) {
  const { t, i18n } = useTranslation();
  const [visible, setVisible] = useState(false);
  const isMobile = useIsMobile();
  const items = Array.isArray(announcements) ? announcements.slice(0, 3) : [];
  return (
    <section
      className='classic-resource-panel classic-workspace-announcements'
      data-testid='workspace-announcements'
      aria-labelledby='workspace-announcements-title'
    >
      <header className='classic-resource-heading'>
        <h2 id='workspace-announcements-title'>{t('系统公告')}</h2>
        <button type='button' onClick={() => setVisible(true)}>
          {t('View all')}
          <ChevronRight size={15} aria-hidden='true' />
        </button>
      </header>
      {items.length ? (
        <ul className='classic-workspace-notices'>
          {items.map((item, index) => {
            const date = new Date(item.publishDate);
            return (
              <li key={`${item.publishDate}-${index}`}>
                <SafeHtml
                  className='classic-workspace-notice-content'
                  html={marked.parse(item.content || '')}
                />
                {item.publishDate && Number.isFinite(date.getTime()) && (
                  <time dateTime={date.toISOString()}>
                    {date.toLocaleDateString(i18n.language, {
                      year: 'numeric',
                      month: '2-digit',
                      day: '2-digit',
                    })}
                  </time>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className='classic-notices-empty'>{t('暂无系统公告')}</p>
      )}
      {visible && (
        <NoticeModal
          visible
          onClose={() => setVisible(false)}
          isMobile={isMobile}
          defaultTab='system'
        />
      )}
    </section>
  );
}
