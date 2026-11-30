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
  id: 1,
  username: 'research-office',
  display_name: '科研管理处',
  role: 100,
  status: 1,
  identity: 'university',
  group: 'default',
  email: 'research@example.invalid',
  quota: 50000000,
  used_quota: 12600000,
  setting: JSON.stringify({ language: 'zh-CN' }),
  permissions: { sidebar_settings: false },
};
const users = Array.from({ length: 9 }, (_, index) => ({
  id: index + 2,
  username: ['researcher-01', 'lab-assistant', 'faculty-office'][index % 3],
  display_name: ['研究员 林', '实验室助理', '学院科研办公室'][index % 3],
  email: `member-${index + 1}@example.invalid`,
  role: index === 0 ? 10 : 1,
  status: index === 7 ? 2 : 1,
  identity: ['university', 'student', 'enterprise'][index % 3],
  group: index % 2 ? 'default' : 'research',
  quota: 40000000,
  used_quota: 8400000 + index * 710000,
  request_count: 238 + index * 47,
  aff_count: index % 3,
  aff_history_quota: 0,
  inviter_id: 0,
  created_at: now - (index + 2) * 86400,
  last_login_at: now - (index + 1) * 3600,
  DeletedAt: null,
  remark: index === 0 ? '项目负责人' : '',
}));
const channels = Array.from({ length: 8 }, (_, index) => ({
  id: 41 + index,
  name: ['校级科研主通道', '课程服务备份', '文献分析专用'][index % 3],
  type: 1,
  status: index === 6 ? 2 : 1,
  group: index % 2 ? 'default' : 'research',
  key: 'fixture-key',
  models: 'gpt-4.1, gpt-4.1-mini',
  model_mapping: '{}',
  base_url: 'https://api.example.invalid/v1',
  used_quota: 2300000 + index * 84000,
  balance: 92800000 - index * 870000,
  response_time: 1.2 + index / 10,
  priority: 10 - index,
  weight: 1,
  created_time: now - (index + 5) * 86400,
  expired_time: 0,
  setting: '{}',
  other_info: '{}',
}));
const redemptions = Array.from({ length: 9 }, (_, index) => ({
  id: 101 + index,
  name: index % 2 ? '课题组额度补充' : '研究生课程额度',
  key: `fixture-code-${String(index + 1).padStart(3, '0')}`,
  status: index === 6 ? 3 : index === 7 ? 2 : 1,
  redeem_type: index === 8 ? 'subscription' : 'quota',
  quota: 25000000 + index * 5000000,
  subscription_plan_id: index === 8 ? 4 : 0,
  subscription_plan_title: index === 8 ? '科研基础版' : '',
  created_time: now - (index + 1) * 86400,
  expired_time: index === 5 ? now - 3600 : 0,
  used_user_id: index === 6 ? 9 : 0,
}));

async function createFixture({ width, theme }) {
  const context = await browser.newContext({
    viewport: { width, height: 1000 },
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      message.text().startsWith('[ErrorBoundary]')
    )
      errors.push(message.text());
  });
  await page.addInitScript(
    ({ theme, account }) => {
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('i18nextLng', 'zh-CN');
      localStorage.setItem('user', JSON.stringify(account));
      localStorage.setItem('enable-tag-mode', 'false');
      localStorage.setItem('default_collapse_sidebar', 'false');
      localStorage.setItem('quota_per_unit', '500000');
      localStorage.setItem('page-size', '10');
      localStorage.setItem('table_compact_modes', '{}');
    },
    { theme, account },
  );
  // This route intercepts every service request, including writes from modal flows.
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname;
    let body = null;
    try {
      body = request.postDataJSON();
    } catch {
      /* no JSON body */
    }
    requests.push({ url, method: request.method(), body });
    let data = [];
    if (endpoint === '/api/user/auth/refresh') {
      data = {
        access_token: 'local-fixture',
        access_expires_at: now + 7200,
        user: account,
        session: { sid: 'fixture', current: true },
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
      };
    } else if (endpoint === '/api/user/self') {
      data = account;
    } else if (endpoint === '/api/group/') {
      data = ['default', 'research'];
    } else if (endpoint === '/api/models') {
      data = { 1: ['gpt-4.1', 'gpt-4.1-mini'] };
    } else if (endpoint === '/api/channel/models') {
      data = [{ id: 'gpt-4.1' }, { id: 'gpt-4.1-mini' }];
    } else if (endpoint === '/api/option/') {
      data = [{ key: 'global.pass_through_request_enabled', value: 'false' }];
    } else if (endpoint === '/api/prefill_group') {
      data = [];
    } else if (endpoint === '/api/channel/priority/order') {
      data = {
        revision: 1,
        items: channels.map(({ id, priority }) => ({ id, priority })),
      };
    } else if (
      endpoint.startsWith('/api/channel/search') ||
      endpoint === '/api/channel/'
    ) {
      const keyword = url.searchParams.get('keyword') || '';
      const items = keyword
        ? channels.filter((item) => item.name.includes(keyword))
        : channels;
      data = { items, total: items.length, type_counts: { 1: items.length } };
    } else if (
      endpoint.startsWith('/api/user/search') ||
      endpoint === '/api/user/'
    ) {
      const keyword = url.searchParams.get('keyword') || '';
      const group = url.searchParams.get('group') || '';
      const items = users.filter(
        (item) =>
          (!keyword ||
            `${item.username} ${item.display_name} ${item.email} ${item.id}`.includes(
              keyword,
            )) &&
          (!group || item.group === group),
      );
      data = {
        items,
        total: items.length,
        page: Number(url.searchParams.get('p') || 1),
      };
    } else if (
      endpoint.startsWith('/api/redemption/search') ||
      endpoint === '/api/redemption/'
    ) {
      const keyword = url.searchParams.get('keyword') || '';
      const items = keyword
        ? redemptions.filter((item) =>
            `${item.name} ${item.id}`.includes(keyword),
          )
        : redemptions;
      data = {
        items,
        total: items.length,
        page: Number(url.searchParams.get('p') || 1),
      };
    } else if (endpoint === '/api/subscription/admin/plans') {
      data = [
        {
          plan: {
            id: 4,
            title: '科研基础版',
            enabled: true,
            price_amount: 0,
            total_amount: 50000000,
            duration_days: 30,
          },
        },
      ];
    } else if (endpoint.startsWith('/api/subscription/admin/plans/')) {
      data = {
        plan: {
          id: 4,
          title: '科研基础版',
          enabled: true,
          price_amount: 0,
          total_amount: 50000000,
          duration_days: 30,
        },
      };
    } else if (endpoint.startsWith('/api/redemption/')) {
      const id = Number(endpoint.split('/').filter(Boolean).at(-1));
      data = redemptions.find((item) => item.id === id) || redemptions[0];
    } else if (endpoint.startsWith('/api/user/')) {
      const id = Number(endpoint.split('/').filter(Boolean)[2]);
      data = users.find((item) => item.id === id) || users[0];
    } else if (endpoint.startsWith('/api/channel/')) {
      const id = Number(endpoint.split('/').filter(Boolean)[2]);
      data = channels.find((item) => item.id === id) || channels[0];
    }
    await route.fulfill({ json: { success: true, data } });
  });
  return { context, page, errors, requests };
}

async function saveScreenshot(page, name) {
  await page.waitForFunction(
    () =>
      document.querySelector('.classic-header') &&
      !document.querySelector('.semi-skeleton'),
  );
  if (!output) return;
  await page.screenshot({
    path: path.join(output, `${name}.png`),
    fullPage: true,
  });
  if (page.viewportSize().width < 768)
    await page.screenshot({ path: path.join(output, `${name}-viewport.png`) });
}

async function assertResponsive(page, contentSelector) {
  const bounds = await page.locator(contentSelector).evaluate((element) => {
    const box = element.getBoundingClientRect();
    return {
      left: box.left,
      right: box.right,
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  assert(bounds.left >= 0, JSON.stringify(bounds));
  assert(bounds.right <= bounds.width + 2, JSON.stringify(bounds));
  assert(bounds.scrollWidth <= bounds.width + 2, JSON.stringify(bounds));
}

const pages = [
  {
    route: '/console/channel',
    name: 'channels',
    selector: '.classic-channel-page',
    firstRow: '校级科研主通道',
    keyword: '渠道ID，名称，密钥，API地址',
    expectedEndpoint: '/api/channel/search',
    search: '科研',
    addAction: '添加渠道',
    drawerTitle: '创建新的渠道',
  },
  {
    route: '/console/user',
    name: 'users',
    selector: '.classic-users-page',
    firstRow: 'researcher-01',
    keyword: '支持搜索用户的 ID、用户名、显示名称和邮箱地址',
    expectedEndpoint: '/api/user/search',
    search: 'researcher',
    addAction: '添加用户',
    drawerTitle: '添加用户',
  },
  {
    route: '/console/redemption',
    name: 'redemptions',
    selector: '.classic-redemption-page',
    firstRow: '研究生课程额度',
    keyword: '关键字(id或者名称)',
    expectedEndpoint: '/api/redemption/search',
    search: '研究生',
    addAction: '添加兑换码',
    drawerTitle: '创建新的兑换码',
  },
];

for (const pageConfig of pages) {
  for (const theme of ['light', 'dark']) {
    for (const width of [1440, 390]) {
      test(`${pageConfig.name} ${theme} ${width}`, async () => {
        const { context, page, errors, requests } = await createFixture({
          width,
          theme,
        });
        try {
          await page.goto(baseURL + pageConfig.route);
          await page
            .getByText(pageConfig.firstRow, { exact: false })
            .first()
            .waitFor();
          await assertResponsive(page, pageConfig.selector);
          assert(
            await page
              .getByRole('button', { name: pageConfig.addAction, exact: true })
              .isVisible(),
          );
          await saveScreenshot(page, `${pageConfig.name}-${theme}-${width}`);
          if (theme === 'light' && width === 1440) {
            await page
              .getByPlaceholder(pageConfig.keyword, { exact: true })
              .fill(pageConfig.search);
            await Promise.all([
              page.waitForResponse(
                (response) =>
                  new URL(response.url()).pathname ===
                  pageConfig.expectedEndpoint,
              ),
              page.getByRole('button', { name: '查询', exact: true }).click(),
            ]);
            assert(
              requests.some(
                (request) =>
                  request.url.pathname === pageConfig.expectedEndpoint &&
                  request.url.searchParams.get('keyword') === pageConfig.search,
              ),
            );
            await saveScreenshot(page, `${pageConfig.name}-filtered-${width}`);
          }
          {
            await page
              .getByRole('button', { name: pageConfig.addAction, exact: true })
              .click();
            const drawer = page
              .locator('.semi-sidesheet')
              .filter({ hasText: pageConfig.drawerTitle });
            await drawer.waitFor();
            await drawer.evaluate(async (element) => {
              await Promise.all(
                element
                  .getAnimations({ subtree: true })
                  .map((animation) => animation.finished),
              );
            });
            await assertResponsive(page, '.semi-sidesheet');
            const drawerColors = await drawer.evaluate((element) => {
              const style = getComputedStyle(element);
              const content = element.querySelector('.semi-sidesheet-body');
              return {
                surface: style.getPropertyValue('--semi-color-bg-1').trim(),
                text: style.getPropertyValue('--semi-color-text-0').trim(),
                background: getComputedStyle(content).backgroundColor,
              };
            });
            assert.notEqual(drawerColors.surface, drawerColors.text);
            await saveScreenshot(
              page,
              `${pageConfig.name}-create-${theme}-${width}`,
            );
            // Semi's SideSheet renders the footer in a sibling portal, so it
            // is outside the `.semi-sidesheet` body locator. Pick the visible
            // footer action after the drawer animation has settled.
            await page
              .locator('.semi-sidesheet-footer button')
              .filter({ hasText: '取消' })
              .last()
              .click();
            await drawer.waitFor({ state: 'hidden' });
          }
          if (
            pageConfig.name === 'channels' &&
            theme === 'light' &&
            width === 1440
          ) {
            await page
              .getByRole('button', { name: '列设置', exact: true })
              .click();
            const dialog = page.getByRole('dialog', {
              name: '列设置',
              exact: true,
            });
            await dialog
              .getByRole('checkbox', { name: '全选', exact: true })
              .waitFor();
            assert(
              (await dialog.getByRole('checkbox').count()) > 3,
              'Column settings retain the existing configurable fields',
            );
            await dialog.getByRole('button', { name: /取消/ }).click();
            await dialog.waitFor({ state: 'hidden' });
          }
          assert(
            requests.every(
              (request) =>
                request.method === 'GET' ||
                request.url.pathname === '/api/user/auth/refresh',
            ),
            'Opening and cancelling the form performs no mutation',
          );
          assert.deepEqual(errors, []);
        } catch (error) {
          if (output)
            await page.screenshot({
              path: path.join(
                output,
                `${pageConfig.name}-${theme}-${width}-failure.png`,
              ),
              fullPage: true,
            });
          console.error({
            url: page.url(),
            errors,
            requests: requests.map((request) => request.url.pathname),
            body: (await page.locator('body').innerText()).slice(0, 2500),
          });
          throw error;
        } finally {
          await context.close();
        }
      });
    }
  }
}
