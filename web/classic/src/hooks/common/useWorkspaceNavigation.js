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

import { createContext, createElement, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StatusContext } from '../../context/Status';
import { useSidebar } from './useSidebar';
import { useNavigation } from './useNavigation';

const WorkspaceNavigationContext = createContext(null);

export function WorkspaceNavigationProvider({ children, enabled = true }) {
  // Public routes do not need sidebar preferences. Keep one instance mounted
  // across console routes so lazy pages reuse the sidebar's completed request.
  return enabled
    ? createElement(ActiveWorkspaceNavigationProvider, null, children)
    : children;
}

export function useWorkspaceNavigation() {
  const navigation = useContext(WorkspaceNavigationContext);
  if (!navigation) {
    throw new Error('Workspace navigation requires its console provider');
  }
  return navigation;
}

// The enterprise workbench and sidebar share the existing visibility policy.
// Keep these configuration keys when syncing the navigation to mainline.
function ActiveWorkspaceNavigationProvider({ children }) {
  const { t } = useTranslation();
  const [statusState] = useContext(StatusContext);
  const sidebar = useSidebar();
  const { isModuleVisible } = sidebar;
  const storedStatus = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('status') || '{}');
    } catch {
      return {};
    }
  }, []);
  const status = statusState?.status || storedStatus;
  const headerNavModules = useMemo(() => {
    try {
      const raw = status?.HeaderNavModules;
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  }, [status?.HeaderNavModules]);
  const { mainNavLinks } = useNavigation(t, '', headerNavModules);

  const rawChats = status?.chats ?? localStorage.getItem('chats');
  const chatItems = useMemo(() => {
    try {
      const chats =
        typeof rawChats === 'string' ? JSON.parse(rawChats) : rawChats;
      if (!Array.isArray(chats)) return [];
      return chats.flatMap((chat, index) => {
        if (!chat || typeof chat !== 'object') return [];
        let text;
        for (const [name, link] of Object.entries(chat)) {
          if (typeof link !== 'string') continue;
          if (
            link.startsWith('fluent') ||
            link.startsWith('ccswitch') ||
            link.startsWith('deepchat')
          ) {
            return [];
          }
          text = name;
        }
        return text
          ? [{ text, itemKey: `chat${index}`, to: `/console/chat/${index}` }]
          : [];
      });
    } catch {
      return [];
    }
  }, [rawChats]);

  const drawingEnabled =
    status?.enable_drawing ?? localStorage.getItem('enable_drawing') === 'true';
  const taskEnabled =
    status?.enable_task ?? localStorage.getItem('enable_task') === 'true';

  const workspaceItems = [
    {
      text: t('数据看板'),
      itemKey: 'detail',
      to: '/console/dashboard',
      // Disabling statistics collection must not hide announcements and FAQ.
      // Explicit console/detail visibility still applies below.
    },
    { text: t('令牌管理'), itemKey: 'token', to: '/console/token' },
    {
      text: t('令牌用量'),
      itemKey: 'token_usage',
      configKey: 'token',
      to: '/console/token-usage',
    },
    {
      text: t('Content audit'),
      itemKey: 'content_audit',
      configKey: 'token',
      to: '/console/content-audit',
      enabled: status?.content_audit_enabled === true,
    },
    { text: t('使用日志'), itemKey: 'log', to: '/console/log' },
    {
      text: t('绘图日志'),
      itemKey: 'midjourney',
      to: '/console/midjourney',
      enabled: drawingEnabled,
    },
    {
      text: t('任务日志'),
      itemKey: 'task',
      to: '/console/task',
      enabled: taskEnabled,
    },
  ].filter(
    (item) =>
      item.enabled !== false &&
      isModuleVisible('console', item.configKey || item.itemKey),
  );
  const financeItems = [
    { text: t('钱包管理'), itemKey: 'topup', to: '/console/topup' },
    {
      text: t('抽奖活动'),
      itemKey: 'lottery',
      to: '/console/lottery',
      enabled: status?.lottery_enabled !== false,
    },
    { text: t('个人设置'), itemKey: 'personal', to: '/console/personal' },
    {
      text: t('发票中心'),
      itemKey: 'invoice',
      to: '/console/invoice',
      enabled: status?.invoice_enabled !== false,
    },
    { text: t('工单中心'), itemKey: 'ticket', to: '/console/ticket' },
  ].filter(
    (item) =>
      item.enabled !== false && isModuleVisible('personal', item.itemKey),
  );
  const chatMenuItems = [
    { text: t('操练场'), itemKey: 'playground', to: '/console/playground' },
    {
      text: t('聊天'),
      itemKey: 'chat',
      items: chatItems,
      // With no browser chat links, this group would have no destination.
      enabled: chatItems.length > 0,
    },
  ].filter(
    (item) => item.enabled !== false && isModuleVisible('chat', item.itemKey),
  );

  const sections = [
    {
      key: 'access',
      title: t('Service access'),
      items: [
        ...mainNavLinks.filter((item) => item.itemKey === 'pricing'),
        ...workspaceItems.filter((item) => item.itemKey === 'token'),
        ...chatMenuItems,
      ],
    },
    {
      key: 'usage',
      title: t('Usage analytics'),
      items: workspaceItems.filter((item) => item.itemKey !== 'token'),
    },
    {
      key: 'billing',
      title: t('Billing services'),
      items: ['topup', 'invoice', 'lottery'].flatMap((key) =>
        financeItems.filter((item) => item.itemKey === key),
      ),
    },
    {
      key: 'support',
      title: t('Account and support'),
      items: ['ticket', 'personal'].flatMap((key) =>
        financeItems.filter((item) => item.itemKey === key),
      ),
    },
  ].filter((section) => section.items.length > 0);

  return createElement(
    WorkspaceNavigationContext.Provider,
    {
      value: {
        ...sidebar,
        // Cached/default visibility must not start workbench queries before
        // the current site's policy arrives, even if user preferences are fast.
        loading: sidebar.loading || !statusState?.status,
        sections,
      },
    },
    children,
  );
}
