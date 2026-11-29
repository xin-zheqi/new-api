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
import { before, after, test } from 'node:test';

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

const account = {
  id: 7,
  username: 'research-office',
  display_name: '示例用户',
  role: 1,
  status: 1,
  identity: 'personal',
  group: 'default',
  email: 'research@example.invalid',
  quota: 425000000,
  used_quota: 75000000,
  request_count: 2846,
  setting: JSON.stringify({
    language: 'zh-CN',
    quota_warning_threshold: 1000000,
  }),
  permissions: { sidebar_settings: false },
};
const now = Math.floor(Date.now() / 1000);
const models = ['gpt-4.1', 'claude-sonnet-4.5', 'deepseek-v3.2'];
const records = Array.from({ length: 10 }, (_, index) => ({
  id: index + 1,
  created_at: now - 130 - index * 250,
  type: 2,
  user_id: 7,
  username: 'research-office',
  channel: 42,
  channel_id: 42,
  channel_name: '科研渠道',
  model_name: models[index % 3],
  token_name: '科研课题 · 文献分析',
  prompt_tokens: 1800 + index * 120,
  completion_tokens: 800,
  quota: 12000 + index * 7000,
  use_time: 4,
  is_stream: true,
  group: 'default',
  request_id: 'fixture-' + index,
  content: '',
  other: JSON.stringify({
    model_ratio: 1,
    completion_ratio: 2,
    group_ratio: 1,
    frt: 450,
  }),
  ip: '192.0.2.10',
}));

async function fixture({ width, theme, admin = false }) {
  const current = { ...account, role: admin ? 100 : 1 };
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
    ) {
      errors.push(message.text());
      console.error(message.text());
    }
  });
  await page.addInitScript(
    ({ current, theme }) => {
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('i18nextLng', 'zh-CN');
      localStorage.setItem('user', JSON.stringify(current));
      localStorage.setItem('enable-tag-mode', 'false');
      localStorage.setItem('default_collapse_sidebar', 'false');
      localStorage.setItem('quota_per_unit', '500000');
    },
    { current, theme },
  );
  // All service calls stay in this fixture, including writes and export files.
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname;
    requests.push({
      url,
      method: request.method(),
      body: request.postDataJSON(),
    });
    let data = [];
    if (endpoint === '/api/user/auth/refresh') {
      data = {
        access_token: 'local-fixture',
        access_expires_at: now + 7200,
        user: current,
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
        quota_remind_enabled: true,
        checkin_enabled: false,
        custom_oauth_providers: [],
        api_info: [],
        faq: [],
      };
    } else if (endpoint === '/api/user/self') {
      data = current;
    } else if (endpoint === '/api/user/passkey') {
      data = { enabled: false };
    } else if (endpoint === '/api/user/2fa/status') {
      data = { enabled: false, locked: false, backup_codes_remaining: 0 };
    } else if (endpoint.endsWith('/stat')) {
      data = { quota: 785000, count: 27, token: 1245800, rpm: 28, tpm: 45280 };
    } else if (['/api/log/self/', '/api/log/'].includes(endpoint)) {
      const keyword = url.searchParams.get('model_name');
      const items = keyword
        ? records.filter((record) => record.model_name.includes(keyword))
        : records;
      data = {
        items,
        total: keyword ? items.length : 27,
        page: Number(url.searchParams.get('p') || 1),
        page_size: 10,
      };
    } else if (['/api/task/self', '/api/task/'].includes(endpoint)) {
      data = {
        items: records.slice(0, 5).map((record, index) => ({
          id: record.id,
          submit_time: now - 3600 - index * 400,
          finish_time: now - 3500 - index * 400,
          task_id: 'research-task-' + index,
          platform: 'suno',
          action: 'MUSIC',
          status: index === 3 ? 'IN_PROGRESS' : 'SUCCESS',
          progress: index === 3 ? '50%' : '100%',
          fail_reason: '',
          data: '{}',
          properties: {},
        })),
        total: 25,
        page: Number(url.searchParams.get('p') || 1),
        page_size: 10,
      };
    } else if (endpoint === '/api/token/usage/models') {
      data = {
        page: {
          total: 2,
          items: [0, 1].map((index) => ({
            token_id: index + 1,
            token_name: ['科研课题 · 文献分析', '研究生课程 · 智能助教'][index],
            key: 'fixture-masked',
            status: 1,
            quota: 1500000,
            total_tokens: 1250000000,
            model_count: 2,
            requests: 384,
            models: [],
          })),
        },
        summary: {
          quota: 3000000,
          requests: 768,
          total_tokens: 2500000000,
          active_key_count: 2,
          total_key_count: 2,
        },
      };
    } else if (endpoint.endsWith('/export')) {
      await route.fulfill({
        contentType:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: 'fixture',
      });
      return;
    }
    await route.fulfill({ json: { success: true, data } });
  });
  return { context, page, requests, errors };
}

async function screenshot(page, name) {
  await page.waitForFunction(
    () =>
      document.querySelector('.classic-header') &&
      !document.querySelector('.semi-skeleton'),
  );
  if (output) {
    await page.screenshot({
      path: path.join(output, name + '.png'),
      fullPage: true,
    });
    if (page.viewportSize().width < 768)
      await page.screenshot({
        path: path.join(output, name + '-viewport.png'),
      });
  }
}
async function assertLayout(page, selector) {
  const layout = await page.locator(selector).evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const footer = element.querySelector('.semi-card-footer');
    return {
      top: bounds.top,
      right: bounds.right,
      width: innerWidth,
      footerBottom: footer?.getBoundingClientRect().bottom,
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  assert(layout.top >= 60, JSON.stringify(layout));
  assert(layout.right <= layout.width + 2, JSON.stringify(layout));
  assert(layout.pageWidth <= layout.width + 2, JSON.stringify(layout));
  if (layout.footerBottom && layout.width >= 768)
    assert(layout.footerBottom <= 1000, JSON.stringify(layout));
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test('log and personal pages ' + theme + ' ' + width, async () => {
      const { context, page, requests, errors } = await fixture({
        width,
        theme,
      });
      try {
        await page.goto(baseURL + '/console/log');
        await page.locator('.classic-log-stat dd').first().waitFor();
        await page.getByText('gpt-4.1', { exact: true }).first().waitFor();
        await assertLayout(page, '.classic-log-page');
        await screenshot(page, 'usage-logs-' + theme + '-' + width);
        await page.getByRole('button', { name: /更多筛选/ }).click();
        await page
          .getByPlaceholder('模型名称', { exact: true })
          .fill('gpt-4.1');
        await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).searchParams.get('model_name') ===
              'gpt-4.1',
          ),
          page.getByRole('button', { name: '查询', exact: true }).click(),
        ]);
        assert(
          requests.some(
            (request) =>
              request.url.searchParams.get('model_name') === 'gpt-4.1',
          ),
        );
        await page.getByRole('button', { name: '列设置', exact: true }).click();
        await page.locator('.semi-modal-content').waitFor();
        await page.keyboard.press('Escape');
        await page.goto(baseURL + '/console/task');
        await page
          .getByText('research-task-0', { exact: true })
          .first()
          .waitFor();
        await assertLayout(page, '.classic-log-page');
        await screenshot(page, 'task-logs-' + theme + '-' + width);
        await page.goto(baseURL + '/console/personal');
        await page.locator('.classic-personal-profile-name').waitFor();
        await page.waitForFunction(
          () => !document.querySelector('.semi-skeleton'),
        );
        await assertLayout(page, '.classic-personal-page');
        await screenshot(page, 'personal-' + theme + '-' + width);
        await page.getByRole('tab', { name: '安全设置', exact: true }).click();
        await page.waitForFunction(() =>
          Array.from(
            document.querySelectorAll(
              '.classic-personal-account .semi-tabs-pane-active .semi-tabs-pane-motion-overlay',
            ),
          ).every((element) => getComputedStyle(element).opacity === '1'),
        );
        await screenshot(page, 'personal-security-' + theme + '-' + width);
        await page.getByRole('button', { name: /修改密码$/ }).click();
        await page.locator('.semi-modal-content').waitFor();
        await page.keyboard.press('Escape');
        await page
          .locator('.classic-personal-notifications')
          .scrollIntoViewIfNeeded();
        await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === '/api/user/setting' &&
              response.request().method() === 'PUT',
          ),
          page.getByRole('button', { name: '保存设置', exact: true }).click(),
        ]);
        assert(
          requests.some(
            (request) =>
              request.url.pathname === '/api/user/setting' &&
              request.method === 'PUT',
          ),
        );
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(
      'admin filters and pagination retain their scope ' + theme + ' ' + width,
      async () => {
        const { context, page, requests, errors } = await fixture({
          width,
          theme,
          admin: true,
        });
        try {
          await page.goto(baseURL + '/console/log');
          await page.getByRole('button', { name: /更多筛选/ }).click();
          await page.getByPlaceholder('用户名称', { exact: true }).waitFor();
          await page.getByPlaceholder('渠道 ID', { exact: true }).fill('42');
          await Promise.all([
            page.waitForResponse(
              (response) =>
                new URL(response.url()).searchParams.get('channel') === '42',
            ),
            page.getByRole('button', { name: '查询', exact: true }).click(),
          ]);
          assert(
            requests.some(
              (request) =>
                request.url.pathname === '/api/log/' &&
                request.url.searchParams.get('channel') === '42',
            ),
          );
          await assertLayout(page, '.classic-log-page');
          await screenshot(page, 'usage-logs-admin-' + theme + '-' + width);
          const body = page.locator('.classic-log-panel > .semi-card-body');
          const expandedHeight = (await body.boundingBox()).height;
          await page
            .locator('.classic-log-filters')
            .getByRole('button', { name: /收起/ })
            .click();
          await screenshot(
            page,
            'usage-logs-admin-collapsed-' + theme + '-' + width,
          );
          if (width >= 768) {
            const collapsedHeight = (await body.boundingBox()).height;
            assert(
              collapsedHeight > expandedHeight + 100,
              JSON.stringify({ expandedHeight, collapsedHeight }),
            );
            const footer = await page
              .locator('.classic-log-panel > .semi-card-footer')
              .boundingBox();
            assert(
              footer.y + footer.height <= page.viewportSize().height,
              JSON.stringify(footer),
            );
          }
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      },
    );
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test('token usage filters ' + theme + ' ' + width, async () => {
      const { context, page, requests, errors } = await fixture({
        width,
        theme,
      });
      try {
        await page.goto(baseURL + '/console/token-usage');
        await page
          .locator('.classic-usage-summary')
          .getByText('2.50B', { exact: true })
          .waitFor();
        await assertLayout(page, '.classic-token-usage-page');
        await screenshot(page, 'token-usage-' + theme + '-' + width);
        await page
          .getByPlaceholder('按令牌名称筛选', { exact: true })
          .fill('科研课题');
        await Promise.all([
          page.waitForResponse(
            (response) =>
              new URL(response.url()).searchParams.get('keyword') ===
              '科研课题',
          ),
          page.getByRole('button', { name: '查询', exact: true }).click(),
        ]);
        assert(
          requests.some(
            (request) =>
              request.url.pathname === '/api/token/usage/models' &&
              request.url.searchParams.get('keyword') === '科研课题',
          ),
        );
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
}
