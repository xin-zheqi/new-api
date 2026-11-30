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

import React, { useContext, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Input, Spin } from '@douyinfe/semi-ui';
import { ArrowUpRight, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { UserContext } from '../../context/User';
import { StatusContext } from '../../context/Status';
import { getLucideIcon } from '../../helpers/render';
import { useWorkspaceNavigation } from '../../hooks/common/useWorkspaceNavigation';
import { useWorkspaceSummary } from '../../hooks/common/useWorkspaceSummary';
import { useWorkspaceActivity } from '../../hooks/common/useWorkspaceActivity';
import { SubscriptionPanel, TokenPanel, TicketPanel } from './ResourcePanels';
import { AccountPanel, AnnouncementPanel } from './WorkspaceAside';
import { UsagePreview, RecentActivity } from './ActivityPanels';
import '../../styles/enterprise-workspace.css';

const Workspace = () => {
  const { t } = useTranslation();
  const [userState] = useContext(UserContext);
  const [statusState] = useContext(StatusContext);
  const { sections, loading } = useWorkspaceNavigation();
  const [query, setQuery] = useState('');
  const [usageRange, setUsageRange] = useState('today');
  const user = userState?.user;
  const status = statusState?.status;

  // Navigation is the single source for admin and personal visibility. Do not
  // infer authorization from these links: the APIs still authenticate ownership.
  const services = sections.flatMap((section) =>
    section.items.flatMap((item) =>
      item.items
        ? item.items.map((child) => ({
            ...child,
            iconKey: item.itemKey,
            searchText: `${section.title} ${item.text} ${child.text}`,
          }))
        : [{ ...item, searchText: `${section.title} ${item.text}` }],
    ),
  );
  const links = Object.fromEntries(
    services.map((item) => [item.itemKey, item]),
  );
  const showTokens = Boolean(links.token);
  const showSubscriptions = Boolean(links.topup);
  const showTicket = Boolean(links.ticket);
  const showLogs = Boolean(links.log);
  const showUsage =
    Boolean(links.detail) && status?.enable_data_export === true;
  const showAnnouncements = status?.announcements_enabled === true;
  const summary = useWorkspaceSummary({
    userId: user?.id,
    enabled: !loading,
    showTokens,
    showSubscriptions,
    showTicket,
  });
  const activity = useWorkspaceActivity({
    userId: user?.id,
    enabled: !loading,
    showLogs,
    showUsage,
    usageRange,
  });
  const refresh = () => {
    summary.refresh();
    activity.refresh();
  };
  const refreshing =
    summary.tokens.loading ||
    summary.subscriptions.loading ||
    summary.ticket.loading ||
    activity.logs.loading ||
    activity.usage.loading;
  const search = query.trim().toLocaleLowerCase();
  const results = search
    ? services.filter((item) =>
        item.searchText.toLocaleLowerCase().includes(search),
      )
    : [];
  const quickLinks = ['pricing', 'log', 'detail', 'invoice']
    .map((key) => links[key])
    .filter(Boolean);

  return (
    <section
      className='classic-console-page classic-workspace'
      aria-labelledby='workspace-title'
    >
      <header className='classic-workspace-header'>
        <h1 id='workspace-title'>{t('控制台')}</h1>
        <div className='classic-workspace-tools'>
          <Input
            className='classic-workspace-search'
            prefix={<Search size={17} aria-hidden='true' />}
            aria-label={t('Search services')}
            placeholder={t('Search services')}
            value={query}
            onChange={setQuery}
            showClear
          />
          {!loading &&
            (showTokens ||
              showSubscriptions ||
              showTicket ||
              showLogs ||
              showUsage) && (
              <Button
                className='classic-workspace-refresh'
                icon={<RefreshCw size={16} aria-hidden='true' />}
                onClick={refresh}
                disabled={refreshing}
              >
                {t('Refresh resources')}
              </Button>
            )}
        </div>
      </header>

      {loading ? (
        <div
          className='classic-workspace-empty'
          role='status'
          aria-label={t('加载中...')}
        >
          <Spin />
        </div>
      ) : (
        <>
          {search && (
            <div
              className='classic-workspace-results'
              role='region'
              aria-label={t('Search services')}
            >
              {results.length ? (
                <ul>
                  {results.map((item) => (
                    <li key={item.itemKey}>
                      <Link to={item.to}>
                        <span aria-hidden='true'>
                          {getLucideIcon(item.iconKey || item.itemKey)}
                        </span>
                        {item.text}
                        <ChevronRight size={16} aria-hidden='true' />
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p role='status'>{t('No matching services')}</p>
              )}
            </div>
          )}

          <AccountPanel
            user={user}
            links={links}
            tokens={summary.tokens}
            subscriptions={summary.subscriptions}
          />
          {/* Frequently checked usage comes before token administration. Keep
              DOM order aligned with visual order for mobile and keyboard users.
              Missing sections collapse without reserving an empty slot. */}
          <div className='classic-workspace-grid'>
            <div className='classic-workspace-row'>
              {showUsage && (
                <UsagePreview
                  state={activity.usage}
                  onRetry={refresh}
                  to={links.detail.to}
                  range={usageRange}
                  onRangeChange={setUsageRange}
                />
              )}
              {showAnnouncements && (
                <AnnouncementPanel announcements={status.announcements} />
              )}
            </div>
            <div className='classic-workspace-row'>
              {showLogs && (
                <RecentActivity
                  state={activity.logs}
                  onRetry={refresh}
                  to={links.log.to}
                />
              )}
              {showSubscriptions && (
                <SubscriptionPanel
                  state={summary.subscriptions}
                  onRetry={refresh}
                  to={links.topup.to}
                />
              )}
            </div>
            <div className='classic-workspace-row'>
              {showTokens && (
                <TokenPanel
                  state={summary.tokens}
                  onRetry={refresh}
                  to={links.token.to}
                />
              )}
              {(showTicket || quickLinks.length > 0) && (
                <aside className='classic-workspace-secondary'>
                  {showTicket && (
                    <TicketPanel
                      state={summary.ticket}
                      onRetry={refresh}
                      to={links.ticket.to}
                    />
                  )}
                  {quickLinks.length > 0 && (
                    <section
                      className='classic-workspace-shortcuts'
                      aria-label={t('Quick access')}
                    >
                      <h2>{t('Quick access')}</h2>
                      {quickLinks.map((item) => (
                        <Link key={item.itemKey} to={item.to}>
                          <span aria-hidden='true'>
                            {getLucideIcon(item.itemKey)}
                          </span>
                          {item.text}
                          <ArrowUpRight size={16} aria-hidden='true' />
                        </Link>
                      ))}
                    </section>
                  )}
                </aside>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
};

export default Workspace;
