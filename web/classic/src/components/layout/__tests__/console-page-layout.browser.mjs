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

import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const baseURL = process.env.NEWAPI_TEST_URL || 'http://127.0.0.1:5175';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname));
const output = process.env.NEWAPI_SCREENSHOT_DIR;
let browser;
before(async () => {
  browser = await chromium.launch({ headless: true });
  if (output) await mkdir(output, { recursive: true });
});
after(async () => browser?.close());

const now = Math.floor(Date.now() / 1000);
const account = {
  id: 7,
  username: 'research-office',
  display_name: '示例用户',
  role: 100,
  status: 1,
  identity: 'personal',
  group: 'default',
  email: 'research@example.invalid',
  quota: 425000000,
  used_quota: 75000000,
  request_count: 2846,
  setting: JSON.stringify({ language: 'zh-CN' }),
};
const token = {
  id: 1,
  name: '科研课题 · 文献分析',
  key: 'local-fixture',
  status: 1,
  remain_quota: 120000000,
  used_quota: 30000000,
  created_time: now - 3600,
  accessed_time: now,
  expired_time: -1,
  unlimited_quota: false,
  model_limits_enabled: false,
  model_limits: '',
  group: 'default',
};
const log = {
  id: 1,
  created_at: now - 130,
  type: 2,
  user_id: 7,
  username: account.username,
  channel: 42,
  channel_id: 42,
  channel_name: '科研渠道',
  model_name: 'gpt-4.1',
  token_name: token.name,
  prompt_tokens: 1800,
  completion_tokens: 800,
  quota: 12000,
  use_time: 4,
  is_stream: true,
  group: 'default',
  request_id: 'local-layout-fixture',
  content: '',
  other: JSON.stringify({
    model_ratio: 1,
    completion_ratio: 2,
    group_ratio: 1,
  }),
  ip: '192.0.2.10',
};
const routes = [
  { name: 'workspace', url: '/console', root: '.classic-workspace' },
  {
    name: 'tokens',
    url: '/console/token',
    root: '.classic-token-workspace',
    panel: '.classic-token-panel',
  },
  {
    name: 'logs',
    url: '/console/log',
    root: '.classic-log-page',
    panel: '.classic-log-panel',
  },
  { name: 'wallet', url: '/console/topup', root: '.classic-wallet' },
  { name: 'invoices', url: '/console/invoice', root: '.classic-invoice-page' },
  { name: 'tickets', url: '/console/ticket', root: '.classic-ticket-page' },
  {
    name: 'dashboard',
    url: '/console/dashboard',
    root: '.classic-dashboard-header',
    headerOnly: true,
  },
  {
    name: 'channels',
    url: '/console/channel',
    root: '.classic-channel-page',
    panel: '.classic-channel-panel',
  },
];

async function fixture(
  width,
  theme,
  { height = 1050, rows = 1, passthrough = false, tickets = [] } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    ({ account, theme }) => {
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('i18nextLng', 'zh-CN');
      localStorage.setItem('user', JSON.stringify(account));
      localStorage.setItem('enable-tag-mode', 'false');
      localStorage.setItem('default_collapse_sidebar', 'false');
      localStorage.setItem('quota_per_unit', '500000');
    },
    { account, theme },
  );
  // No request is forwarded to a real service; all routes share local data.
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const endpoint = url.pathname;
    let data = [];
    if (endpoint === '/api/user/auth/refresh') {
      data = {
        access_token: 'local-layout-fixture',
        access_expires_at: now + 7200,
        user: account,
        session: { sid: 'layout-fixture', current: true },
      };
    } else if (endpoint === '/api/status') {
      data = {
        setup: true,
        system_name: '科研与教学服务平台',
        chats: [],
        quota_per_unit: 500000,
        footer_html: '',
        default_collapse_sidebar: false,
        data_export_default_time: 'hour',
        enable_data_export: true,
        price: 7,
        usd_exchange_rate: 7,
        custom_oauth_providers: [],
        api_info: [],
        faq: [],
        announcements: [],
        content_audit_enabled: true,
      };
    } else if (endpoint === '/api/user/self') {
      data = account;
    } else if (endpoint === '/api/user/self/workspace') {
      data = { subscriptions: { total: 0, items: [] }, ticket: null };
    } else if (endpoint === '/api/user/self/workspace/activity') {
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const startTimestamp = Math.floor(start.getTime() / 3600000) * 3600;
      const endTimestamp = Math.floor(now / 3600) * 3600;
      const hourly = Array.from(
        { length: (endTimestamp - startTimestamp) / 3600 + 1 },
        (_, index) => ({
          created_at: startTimestamp + index * 3600,
          quota: [12000, 18000, 15000, 24000][index % 4],
          count: [12, 18, 15, 24][index % 4],
          token_used: [2600, 3600, 3000, 4800][index % 4],
        }),
      );
      data = {
        logs: {
          start_timestamp: now - 86400,
          end_timestamp: now,
          items: [log],
        },
        usage: {
          enabled: true,
          start_timestamp: startTimestamp,
          end_timestamp: endTimestamp,
          bucket_seconds: 3600,
          quota: hourly.reduce((sum, row) => sum + row.quota, 0),
          count: hourly.reduce((sum, row) => sum + row.count, 0),
          token_used: hourly.reduce((sum, row) => sum + row.token_used, 0),
          hourly,
        },
      };
    } else if (endpoint.startsWith('/api/token/')) {
      data = {
        items: Array.from({ length: rows }, (_, index) => ({
          ...token,
          id: index + 1,
          name: `${token.name} ${index + 1}`,
        })),
        total: rows,
        page: 1,
        page_size: 20,
      };
    } else if (endpoint === '/api/user/models') {
      data = ['gpt-4.1'];
    } else if (endpoint === '/api/user/self/groups') {
      data = { default: { desc: '标准服务', ratio: 1 } };
    } else if (endpoint.endsWith('/stat')) {
      data = { quota: 785000, count: 27, token: 1245800, rpm: 28, tpm: 45280 };
    } else if (['/api/log/self/', '/api/log/'].includes(endpoint)) {
      data = { items: [log], total: 1, page: 1, page_size: 10 };
    } else if (endpoint === '/api/user/topup/info') {
      data = {
        enable_online_topup: true,
        enable_redemption: true,
        payment_compliance_confirmed: true,
        min_topup: 10,
        pay_methods: [{ name: '支付宝', type: 'alipay', min_topup: 10 }],
        amount_options: [10, 50, 100, 200],
      };
    } else if (endpoint === '/api/user/amount') {
      await route.fulfill({ json: { message: 'success', data: '70.00' } });
      return;
    } else if (endpoint === '/api/subscription/self') {
      data = {
        subscriptions: [],
        all_subscriptions: [],
        billing_preference: 'wallet_only',
      };
    } else if (['/api/user/topup', '/api/user/topup/self'].includes(endpoint)) {
      data = { items: [], total: 0 };
    } else if (endpoint === '/api/user/invoice') {
      data = {
        subscriptions: [],
        applications: [],
        applications_total: 0,
        page: 1,
        size: 10,
        application_effective_day: 25,
        application_open: true,
        identity_eligible: true,
        monthly_limit: 1,
        remaining_applications: 1,
      };
    } else if (endpoint === '/api/ticket/self') {
      data = {
        items: tickets,
        total: tickets.length,
        page: 1,
        page_size: 10,
        active_ticket_id: tickets.find((ticket) => ticket.status !== 'closed')
          ?.id,
      };
    } else if (/^\/api\/ticket\/\d+$/.test(endpoint)) {
      data = tickets.find((ticket) => endpoint === `/api/ticket/${ticket.id}`);
    } else if (endpoint === '/api/group/') {
      data = ['default'];
    } else if (endpoint === '/api/channel/models') {
      data = [{ id: 'gpt-4.1', object: 'model', owned_by: 'fixture' }];
    } else if (['/api/channel/', '/api/channel/search'].includes(endpoint)) {
      data = {
        items: Array.from({ length: rows }, (_, index) => ({
          id: index + 1,
          name: `科研渠道 ${index + 1}`,
          type: 1,
          status: 1,
          group: 'default',
          models: 'gpt-4.1',
          priority: 10,
          weight: 10,
          balance: 100,
          used_quota: 500000,
          response_time: 150,
          base_url: 'https://example.invalid',
          setting: '{}',
          channel_info: {},
        })),
        total: rows,
        type_counts: { 1: rows },
      };
    } else if (endpoint === '/api/option/') {
      data = [
        {
          key: 'global.pass_through_request_enabled',
          value: String(passthrough),
        },
      ];
    } else if (endpoint === '/api/content-audit/policy') {
      data = {
        policy: { enabled: true, rules: [] },
        retention_days: 7,
        max_rules: 20,
      };
    } else if (endpoint === '/api/upstream-risk') {
      data = { items: [], total: 0, recording_enabled: true };
    } else if (['/api/data/', '/api/data/self/'].includes(endpoint)) {
      data = [
        {
          created_at: now - 3600,
          model_name: 'gpt-4.1',
          quota: 12000,
          count: 1,
          token_used: 2600,
        },
      ];
    } else if (['/api/notice', '/api/home_page_content'].includes(endpoint)) {
      data = '';
    }
    await route.fulfill({ json: { success: true, data } });
  });
  return { context, page, errors };
}

for (const width of [1920, 1440, 1024, 768, 390]) {
  for (const theme of ['light', 'dark']) {
    test(`${width}px ${theme}: console pages share full width, no outer frame and responsive gutters`, async () => {
      const { context, page, errors } = await fixture(width, theme);
      const failures = [];
      try {
        for (const route of routes) {
          await page.goto(baseURL + route.url);
          await page.locator(route.root).waitFor({ state: 'visible' });
          if (route.name === 'workspace')
            await page
              .locator('.classic-usage-trend svg')
              .waitFor({ state: 'visible' });
          await page.waitForFunction(
            () =>
              !document.querySelector('.semi-skeleton, .semi-spin-spinning'),
          );
          const layout = await page
            .locator(route.root)
            .evaluate((element, route) => {
              const content = element.closest('.semi-layout-content');
              const bounds = element.getBoundingClientRect();
              const container = content.getBoundingClientRect();
              const style = getComputedStyle(element);
              const panel = route.panel
                ? document.querySelector(route.panel)
                : null;
              const panelStyle = panel && getComputedStyle(panel);
              const panelBounds = panel?.getBoundingClientRect();
              const header = panel?.querySelector('.semi-card-header');
              const body = panel?.querySelector('.semi-card-body');
              const headerBounds = header?.getBoundingClientRect();
              return {
                left: bounds.left - container.left,
                right: container.right - bounds.right,
                top: bounds.top,
                pageWidth: document.documentElement.scrollWidth,
                viewport: innerWidth,
                border: [
                  style.borderTopWidth,
                  style.borderRightWidth,
                  style.borderBottomWidth,
                  style.borderLeftWidth,
                ],
                panelBorder: panelStyle && [
                  panelStyle.borderTopWidth,
                  panelStyle.borderRightWidth,
                  panelStyle.borderBottomWidth,
                  panelStyle.borderLeftWidth,
                ],
                panelHeaderInset:
                  panelBounds &&
                  headerBounds &&
                  headerBounds.left -
                    panelBounds.left +
                    parseFloat(getComputedStyle(header).paddingLeft),
                panelBodyInset:
                  body && parseFloat(getComputedStyle(body).paddingLeft),
              };
            }, route);
          const gutter = width < 768 ? 12 : width < 1280 ? 20 : 24;
          if (
            Math.abs(layout.left - gutter) > 2 ||
            Math.abs(layout.right - gutter) > 2
          )
            failures.push(
              `${route.name}: inconsistent content gutters ${JSON.stringify(layout)}`,
            );
          if (layout.top < 64 || layout.pageWidth > layout.viewport + 2)
            failures.push(
              `${route.name}: content is clipped by navigation or overflows horizontally ${JSON.stringify(layout)}`,
            );
          if (
            !route.headerOnly &&
            layout.border.some((value) => parseFloat(value) > 0)
          )
            failures.push(`${route.name}: page has an enclosing border`);
          if (layout.panelBorder?.some((value) => parseFloat(value) > 0))
            failures.push(`${route.name}: list has an enclosing page frame`);
          if (
            layout.panelHeaderInset !== null &&
            layout.panelHeaderInset !== undefined &&
            layout.panelHeaderInset < 12
          )
            failures.push(
              `${route.name}: list controls are flush against the content edge`,
            );
          if (
            layout.panelBodyInset !== null &&
            layout.panelBodyInset !== undefined &&
            layout.panelBodyInset < 12
          )
            failures.push(
              `${route.name}: table content is flush against the content edge`,
            );
          if (output && [390, 768, 1440, 1920].includes(width)) {
            await page.screenshot({
              path: path.join(output, `${route.name}-${width}-${theme}.png`),
              fullPage: true,
            });
          }
        }
        assert.deepEqual(
          errors,
          [],
          'local fixture pages must remain functional',
        );
        assert.deepEqual(failures, [], failures.join('\n'));
      } finally {
        await context.close();
      }
    });
  }
}

for (const [width, theme] of [
  [1440, 'light'],
  [390, 'dark'],
]) {
  test(`${width}px ${theme}: risk, audit and ticket surfaces retain full width without an enclosing border`, async () => {
    const { context, page, errors } = await fixture(width, theme);
    const pages = [
      {
        name: 'risk',
        url: '/console/upstream-risk',
        root: '.classic-console-page',
        panel: '.classic-table-panel',
      },
      {
        name: 'audit',
        url: '/console/content-audit',
        root: '.classic-audit-page',
        panel: '.classic-audit-panel',
      },
      {
        name: 'tickets',
        url: '/console/ticket',
        root: '.classic-ticket-page',
        panel: '.classic-ticket-inbox',
      },
    ];
    try {
      for (const route of pages) {
        await page.goto(baseURL + route.url);
        await page.locator(route.panel).waitFor({ state: 'visible' });
        const layout = await page
          .locator(route.root)
          .evaluate((element, panelSelector) => {
            const bounds = element.getBoundingClientRect();
            const container = element
              .closest('.semi-layout-content')
              .getBoundingClientRect();
            const panel = getComputedStyle(
              document.querySelector(panelSelector),
            );
            return {
              left: bounds.left - container.left,
              right: container.right - bounds.right,
              border: [
                panel.borderTopWidth,
                panel.borderRightWidth,
                panel.borderBottomWidth,
                panel.borderLeftWidth,
              ],
              pageWidth: document.documentElement.scrollWidth,
              viewport: innerWidth,
            };
          }, route.panel);
        const gutter = width < 768 ? 12 : 24;
        assert(
          Math.abs(layout.left - gutter) < 2 &&
            Math.abs(layout.right - gutter) < 2,
          JSON.stringify(layout),
        );
        assert(
          layout.border.every((value) => parseFloat(value) === 0),
          `${route.name}: no whole-page border`,
        );
        assert(
          layout.pageWidth <= layout.viewport + 2,
          `${route.name}: no horizontal page overflow`,
        );
        if (output)
          await page.screenshot({
            path: path.join(output, `${route.name}-${width}-${theme}.png`),
            fullPage: true,
          });
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const [width, height] of [
  [1280, 720],
  [1200, 720],
  [1024, 600],
]) {
  test(`${width}x${height}: warning and multi-row tables preserve scrollable records and reachable pagination`, async () => {
    const { context, page, errors } = await fixture(width, 'light', {
      height,
      rows: 20,
      passthrough: true,
    });
    try {
      for (const route of [
        routes.find((route) => route.name === 'wallet'),
        routes.find((route) => route.name === 'tokens'),
        routes.find((route) => route.name === 'channels'),
      ]) {
        await page.goto(baseURL + route.url);
        await page.locator(route.root).waitFor({ state: 'visible' });
        if (route.name === 'channels')
          await page
            .locator('.classic-channel-page > .semi-banner')
            .waitFor({ state: 'visible' });
        if (route.name === 'tokens')
          await page
            .getByText(`${token.name} 20`, { exact: true })
            .first()
            .waitFor();
        if (route.name === 'channels')
          await page
            .getByText('科研渠道 20', { exact: true })
            .first()
            .waitFor();
        const layout = await page.locator(route.root).evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const content = element
            .closest('.semi-layout-content')
            .getBoundingClientRect();
          return {
            left: bounds.left - content.left,
            right: content.right - bounds.right,
            scrollWidth: document.documentElement.scrollWidth,
            viewport: innerWidth,
          };
        });
        const gutter = width < 1280 ? 20 : 24;
        assert(
          Math.abs(layout.left - gutter) < 2 &&
            Math.abs(layout.right - gutter) < 2,
          JSON.stringify(layout),
        );
        assert(
          layout.scrollWidth <= layout.viewport + 2,
          JSON.stringify(layout),
        );
        if (route.panel) {
          const body = page.locator(`${route.panel} > .semi-card-body`);
          const scrolling = await body.evaluate((element) => {
            element.scrollTop = element.scrollHeight;
            return {
              height: element.clientHeight,
              scrollHeight: element.scrollHeight,
              scrollTop: element.scrollTop,
            };
          });
          assert(
            scrolling.height >= 64 && scrolling.scrollTop > 0,
            `${route.name}: records must retain usable vertical scrolling ${JSON.stringify(scrolling)}`,
          );
          const footer = page.locator(`${route.panel} > .semi-card-footer`);
          await footer.scrollIntoViewIfNeeded();
          const positions = await footer.evaluate((element) => {
            const footer = element.getBoundingClientRect();
            const body = element.parentElement
              .querySelector('.semi-card-body')
              .getBoundingClientRect();
            return {
              footerTop: footer.top,
              footerBottom: footer.bottom,
              bodyBottom: body.bottom,
              height: innerHeight,
            };
          });
          assert(
            positions.footerBottom <= height + 2 &&
              positions.footerTop >= positions.bodyBottom - 2,
            `${route.name}: pagination must stay reachable and separate from records ${JSON.stringify(positions)}`,
          );
        }
        if (output)
          await page.screenshot({
            path: path.join(
              output,
              `${route.name}-short-${width}x${height}-light.png`,
            ),
            fullPage: true,
          });
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const [width, theme] of [
  [1440, 'light'],
  [1024, 'dark'],
  [390, 'light'],
  [390, 'dark'],
]) {
  test(
    'token actions at ' +
      width +
      'px ' +
      theme +
      ': header surface and mobile actions stay intact',
    async () => {
      const { context, page, errors } = await fixture(width, theme);
      try {
        await page.goto(baseURL + '/console/token');
        const panel = page.locator('.classic-token-panel');
        await panel.waitFor({ state: 'visible' });
        await page
          .getByText(token.name + ' 1', { exact: true })
          .first()
          .waitFor();
        if (width >= 768) {
          const header = panel.getByRole('columnheader', {
            name: '操作',
            exact: true,
          });
          await header.waitFor({ state: 'visible' });
          const surface = await header.evaluate((element) => {
            const firstHeader = element.parentElement.querySelector('th');
            const style = getComputedStyle(element);
            const bounds = element.getBoundingClientRect();
            return {
              background: style.backgroundColor,
              tableBackground: getComputedStyle(firstHeader).backgroundColor,
              position: style.position,
              right: bounds.right,
            };
          });
          assert.equal(surface.position, 'sticky');
          assert.equal(surface.background, surface.tableBackground);
          assert(surface.right <= width, 'fixed action header stays in view');
        } else {
          const card = panel.locator('.classic-record-card').first();
          await card.getByText('操作', { exact: true }).waitFor();
          for (const name of ['聊天', '禁用', '编辑', '删除']) {
            const action = card.getByRole('button', { name, exact: true });
            const bounds = await action.boundingBox();
            assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
          }
        }
        assert.deepEqual(errors, []);
        if (output)
          await page.screenshot({
            path: path.join(
              output,
              'tokens-actions-' + width + '-' + theme + '.png',
            ),
            fullPage: true,
          });
      } finally {
        await context.close();
      }
    },
  );
}

const supportTicket = {
  id: 12,
  title: '模型服务接入与用量核对',
  status: 'waiting_user',
  created_at: now - 86400,
  updated_at: now - 600,
  last_message_at: now - 600,
  message_count: 2,
  messages: [
    {
      id: 1,
      sender_role: 'user',
      created_at: now - 86400,
      content: '课题组已完成服务接入，请协助核对本月模型调用的用量记录。',
    },
    {
      id: 2,
      sender_role: 'admin',
      created_at: now - 600,
      content:
        '已核对令牌和用量记录。请补充需要确认的模型名称及调用时间，我们将继续为您处理。',
    },
  ],
};

for (const [width, theme] of [
  [1440, 'light'],
  [1440, 'dark'],
  [768, 'light'],
  [390, 'light'],
  [390, 'dark'],
]) {
  test(`ticket inbox at ${width}px ${theme}: empty and populated states preserve actions and usable space`, async () => {
    for (const populated of [false, true]) {
      const { context, page, errors } = await fixture(width, theme, {
        tickets: populated ? [supportTicket] : [],
      });
      try {
        await page.goto(baseURL + '/console/ticket');
        const inbox = page.locator('.classic-ticket-inbox');
        await inbox.waitFor({ state: 'visible' });
        const create = page.getByRole('button', {
          name: '创建工单',
          exact: true,
        });
        const thread = page.locator('.classic-ticket-thread-pane');
        if (!populated) {
          await page.getByText('暂无工单记录', { exact: true }).waitFor();
          assert.equal(await thread.isVisible(), false);
          assert.equal(await create.count(), 1);
          assert.equal(await create.isEnabled(), true);
          const sizes = await inbox.evaluate((element) => ({
            width: element.getBoundingClientRect().width,
            list: element
              .querySelector('.classic-ticket-list-pane')
              .getBoundingClientRect().width,
          }));
          assert(
            Math.abs(sizes.width - sizes.list) < 2,
            'empty inbox uses available width',
          );
          await create.click();
          const dialog = page.getByRole('dialog');
          await dialog.waitFor({ state: 'visible' });
          await dialog
            .getByRole('button', { name: '取消', exact: true })
            .click();
          await dialog.waitFor({ state: 'hidden' });
        } else {
          const item = page.getByRole('button', {
            name: new RegExp(supportTicket.title),
          });
          await item.waitFor({ state: 'visible' });
          assert.equal(
            await create.isEnabled(),
            false,
            'active ticket prevents duplicate creation',
          );
          if (width < 768) await item.click();
          await thread.waitFor({ state: 'visible' });
          await thread
            .getByRole('heading', { name: supportTicket.title })
            .waitFor();
          const reply = thread.getByRole('textbox', { name: '回复工单' });
          await reply.fill('待补充的模型及调用时间');
          assert.equal(
            await thread
              .getByRole('button', { name: '发送回复', exact: true })
              .isEnabled(),
            true,
          );
          assert.equal(
            await thread
              .getByRole('button', { name: '添加图片', exact: true })
              .isEnabled(),
            true,
          );
          if (width < 768) {
            await thread.locator('.classic-ticket-back').click();
            await item.waitFor({ state: 'visible' });
            await item.click();
            assert.equal(
              await reply.inputValue(),
              '待补充的模型及调用时间',
              'mobile navigation preserves draft',
            );
          }
        }
        const layout = await inbox.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          return {
            left: bounds.left,
            right: bounds.right,
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
          };
        });
        assert(
          layout.left >= 0 && layout.right <= width + 2,
          JSON.stringify(layout),
        );
        assert(
          layout.width <= layout.viewport + 2,
          'ticket page has no horizontal overflow',
        );
        assert.deepEqual(errors, []);
        if (output)
          await page.screenshot({
            path: path.join(
              output,
              `tickets-${populated ? 'conversation' : 'empty'}-${width}-${theme}.png`,
            ),
            fullPage: true,
          });
      } finally {
        await context.close();
      }
    }
  });
}
