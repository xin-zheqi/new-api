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
assert(
  ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname),
  'UI regression tests must use a local frontend',
);
const screenshotDirectory = process.env.NEWAPI_SCREENSHOT_DIR;
let browser;

before(async () => {
  browser = await chromium.launch({ headless: true });
  if (screenshotDirectory)
    await mkdir(screenshotDirectory, { recursive: true });
});
after(async () => browser?.close());

const user = {
  id: 1,
  username: 'enterprise-admin',
  display_name: '平台管理员',
  identity: 'personal',
  role: 100,
  status: 1,
  group: 'default',
  quota: 10000000,
  used_quota: 500000,
  request_count: 20,
  setting: '{"language":"zh"}',
};
const channel = {
  id: 1,
  name: '科研渠道',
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
  param_override: '',
  header_override: '',
  status_code_mapping: '',
  model_mapping: '',
  channel_info: {},
};
const pricingModels = [
  {
    model_name: 'gpt-4.1',
    quota_type: 0,
    model_ratio: 1,
    completion_ratio: 2,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai'],
    vendor_id: 1,
  },
  {
    model_name: 'research-embed',
    quota_type: 0,
    model_ratio: 0.5,
    completion_ratio: 1,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai'],
    vendor_id: 1,
  },
  ...[
    {
      model_name: 'claude-sonnet-4.5',
      vendor_id: 2,
      description: '长文本分析与科研写作',
    },
    {
      model_name: 'gemini-2.5-pro',
      vendor_id: 3,
      description: '多模态研究与数据解读',
    },
    {
      model_name: 'deepseek-v3.2',
      vendor_id: 4,
      description: '通用语言理解与代码分析',
    },
    {
      model_name: 'qwen3-235b',
      vendor_id: 5,
      description: '中文学术任务与教学应用',
    },
  ].map((model) => ({
    ...model,
    quota_type: 0,
    model_ratio: 1.5,
    completion_ratio: 3,
    enable_groups: ['default'],
    supported_endpoint_types: ['openai'],
  })),
];
const researchBranding = {
  system_name: '科研与教学服务平台',
  logo: '/__layout-test/research-logo.svg',
};
const researchUser = {
  ...user,
  role: 1,
  username: 'research-office',
  display_name: '示例用户',
  email: 'research@example.invalid',
  quota: 425000000,
  used_quota: 75000000,
  request_count: 2846,
};
const tokens = [
  {
    name: '科研课题 · 文献分析',
    status: 1,
    remain_quota: 120000000,
    used_quota: 30000000,
  },
  {
    name: '研究生课程 · 智能助教',
    status: 1,
    remain_quota: 75000000,
    used_quota: 25000000,
    quota_period: 'day',
    quota_period_limit: 5000000,
    quota_period_used: 1250000,
    period_remaining: 3750000,
  },
  {
    name: '联合实验室 · 数据处理',
    status: 1,
    remain_quota: 230000000,
    used_quota: 20000000,
  },
  {
    name: '教学示范 · 临时接入',
    status: 2,
    remain_quota: 18000000,
    used_quota: 2000000,
  },
  {
    name: '暑期研修 · 项目归档',
    status: 3,
    remain_quota: 8000000,
    used_quota: 12000000,
  },
  {
    name: '科研验证 · 试用额度',
    status: 4,
    remain_quota: 0,
    used_quota: 10000000,
  },
].map((token, index) => ({
  ...token,
  id: index + 1,
  key: `local-fixture-token-${index + 1}`,
  group: 'default',
  created_time: Math.floor(Date.now() / 1000) - 86400 * (12 + index),
  accessed_time: Math.floor(Date.now() / 1000) - 3600 * (index + 1),
  expired_time: token.status === 3 ? Math.floor(Date.now() / 1000) - 86400 : -1,
  unlimited_quota: false,
  model_limits_enabled: index === 1,
  model_limits: index === 1 ? 'gpt-4.1' : '',
  allow_ips: '',
}));

const workspaceSummary = {
  subscriptions: {
    total: 2,
    items: [
      {
        id: 21,
        plan_id: 4,
        title: '科研协作 · 标准套餐',
        amount_total: 100000000,
        amount_used: 35000000,
        end_time: Math.floor(Date.now() / 1000) + 86400 * 18,
        next_reset_time: Math.floor(Date.now() / 1000) + 86400 * 3,
      },
      {
        id: 22,
        plan_id: 5,
        title: '教学实践 · 学期套餐',
        amount_total: 250000000,
        amount_used: 72500000,
        end_time: Math.floor(Date.now() / 1000) + 86400 * 65,
        next_reset_time: 0,
      },
    ],
  },
  ticket: {
    id: 31,
    title: '研究课题批量调用额度咨询',
    status: 'waiting_user',
    last_message_at: Math.floor(Date.now() / 1000) - 3600,
  },
};
const activityNow = Math.floor(Date.now() / 1000);
const activityStart = new Date();
activityStart.setHours(0, 0, 0, 0);
const hourly = Array.from(
  {
    length: Math.max(
      1,
      Math.ceil((activityNow - activityStart.getTime() / 1000) / 3600),
    ),
  },
  (_, index) => ({
    created_at:
      Math.floor(activityStart.getTime() / 3600000) * 3600 + index * 3600,
    quota: [
      1800000, 2100000, 1400000, 2900000, 1900000, 3600000, 2600000, 1400000,
    ][index % 8],
    count: [18, 32, 25, 40, 29, 53, 38, 21][index % 8],
    token_used: [18000, 27000, 19000, 36000, 26000, 48000, 33000, 19000][
      index % 8
    ],
  }),
);
const workspaceActivity = {
  logs: {
    start_timestamp: activityNow - 604800,
    end_timestamp: activityNow,
    items: [
      'gpt-4.1',
      'claude-sonnet-4.5',
      'deepseek-v3.2',
      'gemini-2.5-pro',
      'gpt-4.1',
    ].map((model, index) => ({
      created_at: activityNow - 70 - index * 237,
      model_name: model,
      token_name: tokens[index % 3].name,
      type: index === 3 ? 5 : 2,
      quota: 12000 + index * 7000,
      prompt_tokens: 1800 + index * 300,
      completion_tokens: 800 + index * 120,
      use_time: 4 + index,
      request_id: `fixture-${index}`,
      is_stream: true,
    })),
  },
  usage: {
    enabled: true,
    start_timestamp: Math.floor(activityStart.getTime() / 3600000) * 3600,
    end_timestamp: Math.floor(activityNow / 3600) * 3600,
    bucket_seconds: 3600,
    quota: hourly.reduce((sum, row) => sum + row.quota, 0),
    count: hourly.reduce((sum, row) => sum + row.count, 0),
    token_used: hourly.reduce((sum, row) => sum + row.token_used, 0),
    hourly,
  },
};
const announcements = [
  {
    content: '科研模型服务目录更新',
    type: 'info',
    publishDate: '2026-11-28',
    extra: '已更新模型价格与调用说明。',
  },
  {
    content: '教学服务保障与资源使用安排',
    type: 'success',
    publishDate: '2026-11-25',
    extra: '课程高峰期服务保障已启用。',
  },
];

async function createFixturePage({
  width,
  theme,
  authenticated = true,
  siteBranding,
  account = user,
  statusOverrides,
  apiOverrides = {},
}) {
  const context = await browser.newContext({
    viewport: { width, height: 1050 },
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const mutations = [];
  const apiRequests = [];
  const requestURLs = [];
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      message.text().startsWith('[ErrorBoundary]')
    ) {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    errors.push(error.message);
    console.error(`Browser error: ${error.message}`);
  });
  await page.addInitScript(
    ({ mode, account, staleBranding }) => {
      if (!localStorage.getItem('theme-mode')) {
        localStorage.setItem('theme-mode', mode);
      }
      localStorage.setItem('i18nextLng', 'zh');
      localStorage.setItem('enable-tag-mode', 'false');
      localStorage.setItem('default_collapse_sidebar', 'false');
      localStorage.setItem('data_export_default_time', 'hour');
      if (account) localStorage.setItem('user', JSON.stringify(account));
      if (staleBranding) {
        localStorage.setItem('system_name', '旧的缓存名称');
        localStorage.setItem('logo', '/__layout-test/stale-logo.svg');
      }
    },
    {
      mode: theme,
      account: authenticated ? account : null,
      staleBranding: Boolean(siteBranding),
    },
  );
  await page.route('**/__layout-test/*.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="8" fill="#174b8c"/><path d="M10 17 24 10 38 17 24 24Z M14 22V33H34V22 M9 37H39" fill="none" stroke="white" stroke-width="3"/></svg>',
    }),
  );
  // Every API request is answered locally, including unexpected requests.
  // No data from a real service or authentication session is used.
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname;
    apiRequests.push(endpoint);
    requestURLs.push(url);
    if (Object.hasOwn(apiOverrides, endpoint)) {
      const override = apiOverrides[endpoint];
      await route.fulfill(
        typeof override === 'function' ? override(url) : override,
      );
      return;
    }
    let data = [];
    if (endpoint === '/api/user/auth/refresh') {
      if (!authenticated) {
        await route.fulfill({
          status: 401,
          json: { success: false, message: 'Not authenticated' },
        });
        return;
      }
      data = {
        access_token: 'local-layout-fixture',
        access_expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: account,
        session: { sid: 'local-layout-session', current: true },
      };
    } else if (endpoint === '/api/status') {
      data = {
        setup: true,
        system_name: 'New API',
        chats: [],
        quota_per_unit: 500000,
        footer_html: '',
        default_collapse_sidebar: false,
        data_export_default_time: 'hour',
        enable_data_export: true,
        api_info: [],
        announcements_enabled: true,
        announcements,
        faq: [],
        price: 7,
        usd_exchange_rate: 7,
        ...siteBranding,
        ...statusOverrides,
      };
    } else if (endpoint === '/api/user/self') {
      data = account;
    } else if (endpoint === '/api/user/self/workspace') {
      data = workspaceSummary;
    } else if (endpoint === '/api/user/self/workspace/activity') {
      data = {
        ...(url.searchParams.get('logs') === 'true' && {
          logs: workspaceActivity.logs,
        }),
        ...(url.searchParams.get('usage') === 'true' && {
          usage: workspaceActivity.usage,
        }),
      };
    } else if (endpoint === '/api/token/' || endpoint === '/api/token/search') {
      const keyword = url.searchParams.get('keyword') || '';
      const items = tokens.filter((token) => token.name.includes(keyword));
      const page = Number(url.searchParams.get('p') || 1);
      const pageSize = Number(url.searchParams.get('size') || 20);
      data = {
        items: items.slice((page - 1) * pageSize, page * pageSize),
        total: items.length,
        page,
        page_size: pageSize,
      };
    } else if (/^\/api\/token\/\d+$/.test(endpoint)) {
      data = tokens.find(
        (token) => token.id === Number(endpoint.split('/').pop()),
      );
    } else if (endpoint === '/api/user/models') {
      data = ['gpt-4.1', 'research-embed'];
    } else if (endpoint === '/api/user/self/groups') {
      data = { default: { desc: '标准服务', ratio: 1 } };
    } else if (endpoint === '/api/pricing') {
      await route.fulfill({
        json: {
          success: true,
          data: pricingModels,
          vendors: ['OpenAI', 'Anthropic', 'Google', 'DeepSeek', 'Qwen'].map(
            (name, index) => ({
              id: index + 1,
              name,
              icon: [
                'OpenAI',
                'Claude.Color',
                'Gemini.Color',
                'DeepSeek.Color',
                'Qwen.Color',
              ][index],
              description: '科研与教学模型',
            }),
          ),
          group_ratio: { default: 1 },
          usable_group: { default: 'default' },
          supported_endpoint: {
            openai: { path: '/v1/chat/completions', method: 'POST' },
          },
          auto_groups: [],
        },
      });
      return;
    } else if (endpoint === '/api/user/topup/info') {
      data = { enable_redemption: true, pay_methods: [], amount_options: [] };
    } else if (endpoint === '/api/subscription/self') {
      data = {
        subscriptions: [],
        all_subscriptions: [],
        billing_preference: 'wallet_only',
      };
    } else if (
      endpoint === '/api/user/topup' ||
      endpoint === '/api/user/topup/self'
    ) {
      data = { items: [], total: 0 };
    } else if (endpoint === '/api/group/') {
      data = ['default'];
    } else if (endpoint === '/api/channel/models') {
      data = [{ id: 'gpt-4.1', object: 'model', owned_by: 'test' }];
    } else if (
      endpoint === '/api/channel/' ||
      endpoint === '/api/channel/search'
    ) {
      const keyword = url.searchParams.get('keyword') || '';
      const items = channel.name.includes(keyword) ? [channel] : [];
      data = { items, total: items.length, type_counts: { 1: items.length } };
    } else if (endpoint === '/api/channel/1') {
      data = channel;
    } else if (endpoint === '/api/data/' || endpoint === '/api/data/self/') {
      const currentHour = Math.floor(Date.now() / 3600000) * 3600;
      data = [
        {
          created_at: currentHour - 7200,
          model_name: 'gpt-4.1',
          quota: 45000,
          count: 12,
          token_used: 18000,
        },
        {
          created_at: currentHour - 3600,
          model_name: 'gpt-4.1',
          quota: 75000,
          count: 18,
          token_used: 30000,
        },
        {
          created_at: currentHour,
          model_name: 'gpt-4.1',
          quota: 60000,
          count: 15,
          token_used: 24000,
        },
      ];
    } else if (
      endpoint === '/api/notice' ||
      endpoint === '/api/home_page_content'
    ) {
      data = '';
    }
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      endpoint !== '/api/user/auth/refresh' &&
      endpoint !== '/api/user/amount'
    ) {
      mutations.push(`${request.method()} ${endpoint}`);
    }
    await route.fulfill({ json: { success: true, data } });
  });
  return { page, context, errors, mutations, apiRequests, requestURLs };
}

async function capture(page, filename) {
  if (screenshotDirectory) {
    for (const menu of await page.locator('.semi-portal [role="menu"]').all()) {
      await menu.waitFor({ state: 'hidden' });
    }
    await page
      .locator('.semi-toast-content')
      .last()
      .waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        document.querySelector('.classic-header') &&
        !document.querySelector(
          '.semi-skeleton, .classic-dashboard-header .semi-button-loading',
        ),
    );
    const viewport = page.viewportSize();
    const expandedPreview = /^enterprise-(workspace|wallet-page)-/.test(
      filename,
    );
    if (expandedPreview) {
      // The console scrolls inside the layout. Expand the preview viewport to
      // capture its actual full content rather than clipping the lower panels.
      const content = await page
        .locator('.classic-workspace, .classic-wallet')
        .boundingBox();
      await page.setViewportSize({
        ...viewport,
        height: Math.max(
          viewport.height,
          Math.ceil(content.y + content.height + 32),
        ),
      });
    }
    try {
      await page.screenshot({
        path: path.join(screenshotDirectory, filename),
        fullPage: true,
      });
    } finally {
      if (expandedPreview) await page.setViewportSize(viewport);
    }
  }
}

// Real log components with bounded local responses: this exercises the filter,
// table and scrolling contract without contacting a running backend.
for (const logPage of ['log', 'task']) {
  for (const theme of ['light', 'dark']) {
    for (const width of [1440, 390]) {
      test(`enterprise ${logPage} page at ${width}px in ${theme} keeps queries and records accessible`, async () => {
        const isUsage = logPage === 'log';
        const endpoint = isUsage ? '/api/log/self/' : '/api/task/self';
        const keyword = isUsage ? 'token_name' : 'task_id';
        const rows = Array.from({ length: 10 }, (_, index) => ({
          id: 91 + index,
          created_at: activityNow - index * 120,
          type: 2,
          username: 'research-office',
          token_name: '文献分析服务',
          model_name: ['gpt-4.1', 'claude-sonnet-4.5'][index % 2],
          channel: 1,
          group: 'default',
          prompt_tokens: 18420 + index * 130,
          completion_tokens: 1390 + index * 60,
          quota: 23500 + index * 1500,
          use_time: 8 + index,
          is_stream: true,
          content: '',
          request_id: `local-request-${index + 1}`,
          other: JSON.stringify({
            frt: 820,
            model_ratio: 1,
            completion_ratio: 2,
            group_ratio: 1,
          }),
          task_id: `local-task-${index + 1}`,
          submit_time: activityNow - 120 - index * 120,
          finish_time: activityNow - 60 - index * 120,
          platform: 'suno',
          action: 'MUSIC',
          status: 'SUCCESS',
          progress: '100%',
          data: [],
        }));
        const fixture = await createFixturePage({
          width,
          theme,
          account: researchUser,
          siteBranding: researchBranding,
          apiOverrides: {
            [endpoint]: (url) => ({
              json: {
                success: true,
                data: {
                  items: url.searchParams.get(keyword) === 'absent' ? [] : rows,
                  total: url.searchParams.get(keyword) === 'absent' ? 0 : 30,
                  page: Number(url.searchParams.get('p') || 1),
                  page_size: Number(url.searchParams.get('page_size') || 10),
                },
              },
            }),
            '/api/log/self/stat': {
              json: {
                success: true,
                data: {
                  quota: 1625000,
                  count: 30,
                  token: 850000,
                  rpm: 18,
                  tpm: 42150,
                },
              },
            },
          },
        });
        const { page, context, errors, mutations, requestURLs } = fixture;
        try {
          await page.goto(`${baseURL}/console/${logPage}`);
          const panel = page.locator('.classic-log-page');
          await panel
            .getByRole('heading', {
              name: isUsage ? '使用日志' : '任务记录',
              exact: true,
            })
            .waitFor();
          await page.waitForFunction(
            () => !document.querySelector('.classic-log-page .semi-skeleton'),
          );
          await panel
            .getByText(isUsage ? '文献分析服务' : 'local-task-1', {
              exact: true,
            })
            .first()
            .waitFor();
          assert.equal(await panel.getByPlaceholder('渠道 ID').count(), 0);
          assert.equal(await panel.getByPlaceholder('用户名称').count(), 0);
          assert(
            await panel
              .getByRole('button', { name: '查询', exact: true })
              .isVisible(),
          );
          const layout = await panel.evaluate((element) => {
            const card = element.querySelector('.classic-log-panel');
            const body = card.querySelector(':scope > .semi-card-body');
            const footer = card.querySelector(':scope > .semi-card-footer');
            const rect = element.getBoundingClientRect();
            return {
              left: rect.left,
              right: rect.right,
              width: innerWidth,
              bodyHeight: body.clientHeight,
              footerHeight: footer.getBoundingClientRect().height,
              horizontalOverflow:
                document.documentElement.scrollWidth > innerWidth + 1,
            };
          });
          assert(layout.left >= 0 && layout.right <= layout.width + 1);
          assert.equal(layout.horizontalOverflow, false);
          assert(
            layout.bodyHeight >= 200,
            `record viewport too short: ${JSON.stringify(layout)}`,
          );
          assert(layout.footerHeight > 0, 'pagination must remain present');
          await capture(page, `enterprise-${logPage}-${theme}-${width}.png`);
          if (screenshotDirectory && width < 768) {
            await page.screenshot({
              path: path.join(
                screenshotDirectory,
                `enterprise-${logPage}-${theme}-${width}-viewport.png`,
              ),
            });
          }
          await panel.getByRole('button', { name: /更多筛选/ }).click();
          const input = panel.getByPlaceholder(
            isUsage ? '令牌名称' : '任务 ID',
          );
          await input.fill('research');
          await panel.getByRole('button', { name: /收起/ }).click();
          assert.equal(await input.isVisible(), false);
          assert.equal(
            await panel.locator('.classic-log-filter-count').textContent(),
            '1',
          );
          await Promise.all([
            page.waitForResponse(
              (response) =>
                new URL(response.url()).pathname === endpoint &&
                new URL(response.url()).searchParams.get(keyword) ===
                  'research',
            ),
            panel.getByRole('button', { name: '查询', exact: true }).click(),
          ]);
          assert.equal(
            requestURLs
              .filter((url) => url.pathname === endpoint)
              .at(-1)
              .searchParams.get(keyword),
            'research',
          );
          await panel.getByRole('button', { name: /更多筛选/ }).click();
          assert.equal(await input.inputValue(), 'research');
          await panel
            .getByRole('button', { name: '列设置', exact: true })
            .click();
          const dialog = page.getByRole('dialog');
          await dialog
            .getByRole('checkbox', {
              name: isUsage ? '令牌' : '任务ID',
              exact: true,
            })
            .waitFor();
          assert.equal(
            await dialog
              .getByRole('checkbox', { name: '渠道', exact: true })
              .count(),
            0,
          );
          await dialog
            .getByRole('button', { name: '确定', exact: true })
            .click();
          await input.fill('absent');
          await panel
            .getByRole('button', { name: '查询', exact: true })
            .click();
          await panel.getByText('搜索无结果', { exact: true }).waitFor();
          await panel
            .getByRole('button', { name: '重置', exact: true })
            .click();
          await panel
            .getByText(isUsage ? '文献分析服务' : 'local-task-1', {
              exact: true,
            })
            .first()
            .waitFor();
          assert.equal(await input.inputValue(), '');
          await Promise.all([
            page.waitForResponse((response) => {
              const url = new URL(response.url());
              return (
                url.pathname === endpoint && url.searchParams.get('p') === '2'
              );
            }),
            panel.getByRole('button', { name: 'Next', exact: true }).click(),
          ]);
          assert.deepEqual(errors, []);
          assert.deepEqual(mutations, []);
        } finally {
          await context.close();
        }
      });
    }
  }
}

for (const logPage of ['log', 'task']) {
  for (const width of [1440, 390]) {
    test(`enterprise ${logPage} administrator at ${width}px keeps privileged filters scoped`, async () => {
      const isUsage = logPage === 'log';
      const endpoint = isUsage ? '/api/log/' : '/api/task/';
      const { page, context, requestURLs, errors } = await createFixturePage({
        width,
        theme: 'light',
        siteBranding: researchBranding,
        apiOverrides: {
          [endpoint]: {
            json: {
              success: true,
              data: { items: [], total: 0, page: 1, page_size: 10 },
            },
          },
          '/api/log/stat': {
            json: {
              success: true,
              data: { quota: 0, count: 0, token: 0, rpm: 0, tpm: 0 },
            },
          },
        },
      });
      try {
        await page.goto(`${baseURL}/console/${logPage}`);
        const panel = page.locator('.classic-log-page');
        await panel.getByText('搜索无结果', { exact: true }).waitFor();
        await panel.getByRole('button', { name: /更多筛选/ }).click();
        await panel.getByPlaceholder('渠道 ID').fill('28');
        if (isUsage)
          await panel.getByPlaceholder('用户名称').fill('research-office');
        await panel.getByRole('button', { name: /收起/ }).click();
        assert.equal(
          await panel.getByPlaceholder('渠道 ID').isVisible(),
          false,
        );
        assert.equal(
          await panel.locator('.classic-log-filter-count').textContent(),
          isUsage ? '2' : '1',
        );
        await Promise.all([
          page.waitForResponse((response) => {
            const url = new URL(response.url());
            return (
              url.pathname === endpoint &&
              url.searchParams.get(isUsage ? 'channel' : 'channel_id') === '28'
            );
          }),
          panel.getByRole('button', { name: '查询', exact: true }).click(),
        ]);
        const applied = requestURLs
          .filter((url) => url.pathname === endpoint)
          .at(-1);
        if (isUsage)
          assert.equal(applied.searchParams.get('username'), 'research-office');
        await panel
          .getByRole('button', { name: '列设置', exact: true })
          .click();
        const dialog = page.getByRole('dialog');
        await dialog
          .getByRole('checkbox', { name: '渠道', exact: true })
          .waitFor();
        await dialog.getByRole('button', { name: '确定', exact: true }).click();
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`workbench at ${width}px in ${theme} shows bounded account resources and searches existing services`, async () => {
      const { page, context, errors, mutations, apiRequests, requestURLs } =
        await createFixturePage({
          width,
          theme,
          account: researchUser,
          siteBranding: researchBranding,
        });
      try {
        await page.goto(`${baseURL}/console`);
        const workspace = page.locator('.classic-workspace');
        await workspace
          .getByRole('heading', { name: '控制台', exact: true })
          .waitFor();
        const results = workspace.locator('.classic-workspace-results');
        await page
          .getByTestId('workspace-account')
          .getByText(researchUser.display_name, { exact: true })
          .waitFor();
        await page
          .getByTestId('workspace-subscriptions')
          .getByText(workspaceSummary.subscriptions.items[0].title, {
            exact: true,
          })
          .waitFor();
        const recentTokens = page.getByTestId('workspace-tokens');
        await recentTokens.getByText(tokens[0].name, { exact: true }).waitFor();
        assert.equal(
          await recentTokens.locator('.classic-token-summary tbody tr').count(),
          5,
          'the token preview uses the available panel height for five records',
        );
        const tokenCount = recentTokens.locator('.classic-resource-count');
        assert.equal(await tokenCount.textContent(), String(tokens.length));
        assert.equal(
          await tokenCount.evaluate((element) => {
            const style = getComputedStyle(element);
            const bounds = element.getBoundingClientRect();
            return (
              style.borderRadius === '50%' &&
              Math.abs(bounds.width - bounds.height) < 0.5 &&
              style.backgroundColor !== 'rgba(0, 0, 0, 0)'
            );
          }),
          true,
          'the token total has a distinct circular count badge',
        );
        const firstToken = recentTokens.getByRole('row', {
          name: new RegExp(tokens[0].name),
        });
        assert.match(
          await firstToken.getByRole('cell').nth(2).innerText(),
          /\$60\.00$/,
        );
        assert.match(
          await firstToken.getByRole('cell').nth(3).innerText(),
          /\$240\.00$/,
        );
        const dailyToken = recentTokens.getByRole('row', {
          name: new RegExp(tokens[1].name),
        });
        await dailyToken
          .getByText('每天 · 周期额度', { exact: true })
          .waitFor();
        assert.match(
          await dailyToken.getByRole('cell').nth(2).innerText(),
          /\$2\.50$/,
        );
        assert.match(
          await dailyToken.getByRole('cell').nth(3).innerText(),
          /\$7\.50$/,
        );
        await recentTokens.getByText(tokens[3].name, { exact: true }).waitFor();
        await recentTokens.getByText(tokens[4].name, { exact: true }).waitFor();
        await page
          .getByTestId('workspace-ticket')
          .getByText(workspaceSummary.ticket.title, { exact: true })
          .waitFor();
        await page
          .getByTestId('workspace-announcements')
          .getByText(announcements[0].content, { exact: true })
          .waitFor();
        await page
          .getByTestId('workspace-activity')
          .locator('tbody tr')
          .nth(4)
          .waitFor();
        await page
          .getByTestId('workspace-usage')
          .getByRole('slider', { name: '用量趋势' })
          .waitFor();
        assert.equal(
          await page
            .getByTestId('workspace-activity')
            .locator('tbody tr')
            .count(),
          5,
        );
        const panelOrder = await workspace
          .locator('.classic-workspace-grid [data-testid]')
          .evaluateAll((panels) => panels.map((panel) => panel.dataset.testid));
        assert(
          panelOrder.indexOf('workspace-usage') <
            panelOrder.indexOf('workspace-tokens'),
        );
        assert(
          panelOrder.indexOf('workspace-activity') <
            panelOrder.indexOf('workspace-tokens'),
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          'the workbench fits the viewport without horizontal overflow',
        );
        if (width < 768) {
          assert(
            await page
              .locator('.classic-activity-table-wrap')
              .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            'mobile recent records show every column without horizontal scrolling',
          );
          assert(
            await page
              .locator('.classic-workspace-row')
              .evaluateAll((rows) =>
                rows.every((row) =>
                  [...row.children].every(
                    (child) => child.clientWidth >= row.clientWidth - 2,
                  ),
                ),
              ),
            'mobile resource panels fill the available row',
          );
          for (const cell of await page
            .getByTestId('workspace-activity')
            .locator('tbody tr:first-child td')
            .all()) {
            const bounds = await cell.boundingBox();
            assert(
              bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
              'all recent-record fields remain inside the viewport',
            );
          }
          for (const cell of await recentTokens
            .locator('tbody tr:first-child td')
            .all()) {
            const bounds = await cell.boundingBox();
            assert(
              bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
              'token quota and expiration remain inside the mobile viewport',
            );
          }
        } else {
          const geometry = await page
            .locator('.classic-workspace-row')
            .evaluateAll((rows) =>
              rows
                .filter((row) => row.children.length === 2)
                .map((row) =>
                  [...row.children].map((child) => {
                    const rect = child.getBoundingClientRect();
                    return {
                      x: rect.x,
                      y: rect.y,
                      right: rect.right,
                      bottom: rect.bottom,
                    };
                  }),
                ),
            );
          assert.equal(geometry.length, 3);
          for (const [left, right] of geometry) {
            assert(
              Math.abs(left.y - right.y) < 1 &&
                Math.abs(left.bottom - right.bottom) < 1,
              'each row aligns both panel tops and bottoms',
            );
            assert(
              Math.abs(left.x - geometry[0][0].x) < 1 &&
                Math.abs(right.x - geometry[0][1].x) < 1,
              'all rows share column edges',
            );
          }
        }
        await capture(page, `enterprise-workspace-${theme}-${width}.png`);
        await page
          .getByTestId('workspace-announcements')
          .getByRole('button')
          .click();
        const notice = page.getByRole('dialog');
        await notice
          .getByText(announcements[0].content, { exact: true })
          .waitFor();
        await notice.getByRole('button', { name: /关闭公告$/ }).click();
        await notice.waitFor({ state: 'hidden' });
        const services = results.getByRole('link');
        const search = workspace.getByRole('textbox', {
          name: '查找服务',
          exact: true,
        });
        await search.fill('令牌管理');
        await results
          .getByRole('link', { name: '令牌管理', exact: true })
          .waitFor();
        assert.equal(await services.count(), 1);
        await search.fill('nonexistent-service-fixture');
        await workspace.getByText('没有匹配的服务', { exact: true }).waitFor();
        assert.equal(await services.count(), 0);
        await search.clear();
        await results.waitFor({ state: 'detached' });
        await recentTokens.getByText(tokens[0].name, { exact: true }).waitFor();
        assert.deepEqual(
          apiRequests.filter(
            (endpoint) =>
              endpoint.startsWith('/api/data/') ||
              [
                '/api/subscription/self',
                '/api/user/invoice',
                '/api/user/models',
              ].includes(endpoint),
          ),
          [],
          'the overview does not load analytics, subscription history, invoices or model lists',
        );
        const tokenRequests = requestURLs.filter(
          (url) => url.pathname === '/api/token/',
        );
        assert.equal(tokenRequests.length, 1);
        assert.equal(tokenRequests[0].searchParams.get('p'), '1');
        assert.equal(tokenRequests[0].searchParams.get('size'), '5');
        assert.equal(
          apiRequests.filter(
            (endpoint) => endpoint === '/api/user/self/workspace',
          ).length,
          1,
        );
        const activityRequests = requestURLs.filter(
          (url) => url.pathname === '/api/user/self/workspace/activity',
        );
        assert.equal(activityRequests.length, 1);
        assert.equal(activityRequests[0].searchParams.get('logs'), 'true');
        assert.equal(activityRequests[0].searchParams.get('usage'), 'true');
        assert.equal(activityRequests[0].searchParams.has('user_id'), false);
        const refreshedSummary = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === '/api/user/self/workspace',
        );
        const refreshedTokens = page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/token/',
        );
        const refreshedActivity = page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname ===
            '/api/user/self/workspace/activity',
        );
        await page.locator('.classic-workspace-refresh').click();
        await Promise.all([
          refreshedSummary,
          refreshedTokens,
          refreshedActivity,
        ]);
        assert.equal(
          apiRequests.filter((endpoint) => endpoint === '/api/token/').length,
          2,
        );
        assert.equal(
          apiRequests.filter(
            (endpoint) => endpoint === '/api/user/self/workspace',
          ).length,
          2,
        );
        assert.equal(
          requestURLs.filter(
            (url) => url.pathname === '/api/user/self/workspace/activity',
          ).length,
          2,
        );
        await search.fill('令牌管理');
        await results
          .getByRole('link', { name: '令牌管理', exact: true })
          .click();
        await page.waitForURL(`${baseURL}/console/token`);
        await page
          .locator('.classic-token-panel')
          .getByText(tokens[0].name, { exact: true })
          .waitFor();
        await page.goBack();
        await workspace
          .getByRole('link', { name: '模型广场', exact: true })
          .click();
        await page.waitForURL(`${baseURL}/pricing`);
        await page
          .getByPlaceholder('模糊搜索模型名称', { exact: true })
          .waitFor();
        assert.deepEqual(errors, []);
        assert.deepEqual(mutations, []);
      } finally {
        await context.close();
      }
    });

    test(`${theme} at ${width}px preserves navigation, channel filtering and dashboard controls`, async () => {
      const { page, context, errors, mutations } = await createFixturePage({
        width,
        theme,
      });
      try {
        await page.goto(`${baseURL}/console/channel`);
        await page.getByText(channel.name, { exact: true }).waitFor();
        await page.locator('.classic-account-button').waitFor();
        const header = await page.locator('.classic-header').boundingBox();
        assert.equal(
          header.height,
          64,
          'the header keeps its existing content offset',
        );
        const sidebar = page.locator('.sidebar-container');
        if (width < 768) {
          assert.equal(
            await sidebar.count(),
            0,
            'mobile navigation starts closed',
          );
          await page
            .getByRole('button', { name: '打开侧边栏', exact: true })
            .click();
          await sidebar
            .getByRole('link', { name: '渠道管理', exact: true })
            .click();
          await sidebar.waitFor({ state: 'detached' });
        } else {
          const expandedWidth = await sidebar.evaluate(
            (element) => element.getBoundingClientRect().width,
          );
          await sidebar
            .getByRole('button', { name: '收起侧边栏', exact: true })
            .click();
          await page.waitForFunction(() =>
            document.body.classList.contains('sidebar-collapsed'),
          );
          assert(
            (await sidebar.evaluate(
              (element) => element.getBoundingClientRect().width,
            )) < expandedWidth,
            'collapsing navigation returns space to the work area',
          );
          await sidebar.locator('.sidebar-collapse-button button').click();
          await page.waitForFunction(
            () => !document.body.classList.contains('sidebar-collapsed'),
          );
          assert.equal(
            await sidebar.evaluate(
              (element) => element.getBoundingClientRect().width,
            ),
            expandedWidth,
            'expanded navigation restores the original width',
          );
          await sidebar
            .getByRole('link', { name: '渠道管理', exact: true })
            .waitFor();
        }

        const search = page.getByPlaceholder('渠道ID，名称，密钥，API地址', {
          exact: true,
        });
        const keywordField = page.locator('.classic-channel-keyword-field');
        const keywordBounds = await keywordField.boundingBox();
        assert(keywordBounds, 'the channel keyword field is visible');
        if (width >= 768) {
          assert(
            keywordBounds.width <= 281,
            'the desktop keyword filter keeps a compact, bounded width',
          );
        } else {
          assert(
            keywordBounds.width >= width - 100,
            'the mobile keyword filter uses the available content width',
          );
        }
        const countBadge = page.locator('.classic-channel-tab-count').first();
        const badgeStyle = await countBadge.evaluate((element) => {
          const style = getComputedStyle(element);
          return {
            backgroundColor: style.backgroundColor,
            borderRadius: style.borderRadius,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
          };
        });
        assert.notEqual(
          badgeStyle.backgroundColor,
          'rgba(0, 0, 0, 0)',
          'channel tab counts retain their filled badge background',
        );
        assert(
          badgeStyle.width >= 22 && badgeStyle.height >= 22,
          'channel tab counts retain a circular hit area',
        );
        assert.match(badgeStyle.borderRadius, /999px|50%/);
        await search.fill('科研');
        const filtered = page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname === '/api/channel/search' &&
            url.searchParams.get('keyword') === '科研'
          );
        });
        await page.getByRole('button', { name: '查询', exact: true }).click();
        await filtered;
        await capture(page, `enterprise-channels-${theme}-${width}.png`);
        await page.getByRole('button', { name: '编辑', exact: true }).click();
        const editor = page.getByRole('dialog');
        await editor.getByText('更新渠道信息', { exact: true }).waitFor();
        const name = editor.getByPlaceholder('请为渠道命名', { exact: true });
        await name.waitFor();
        assert.equal(await name.inputValue(), channel.name);
        await editor.evaluate(async (element) => {
          await Promise.all(
            element
              .closest('.semi-sidesheet')
              .getAnimations({ subtree: true })
              .map((animation) => animation.finished),
          );
        });
        const editorBounds = await editor.boundingBox();
        assert(
          editorBounds.x >= 0 &&
            editorBounds.x + editorBounds.width <= width + 1,
          'the editor fits the viewport',
        );
        await editor.getByRole('button', { name: /取消$/ }).click();
        await editor.waitFor({ state: 'hidden' });

        if (width < 768) {
          await page
            .getByRole('button', { name: '打开侧边栏', exact: true })
            .click();
        }
        await page
          .locator('.sidebar-container')
          .getByRole('link', { name: '数据看板', exact: true })
          .click();
        await page.waitForURL(`${baseURL}/console/dashboard`);
        await page
          .getByRole('button', { name: '搜索条件', exact: true })
          .click();
        const searchDialog = page.getByRole('dialog');
        await searchDialog.getByText('搜索条件', { exact: true }).waitFor();
        await searchDialog.getByText('起始时间', { exact: true }).waitFor();
        await searchDialog.getByText('结束时间', { exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await searchDialog.waitFor({ state: 'hidden' });
        const refreshed = page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/data/',
        );
        await page.getByRole('button', { name: '刷新', exact: true }).click();
        await refreshed;
        await page.waitForFunction(() => {
          const button = document.querySelector(
            '.classic-dashboard-header [aria-label="刷新"]',
          );
          return (
            button &&
            button.getAttribute('aria-disabled') !== 'true' &&
            !button.classList.contains('semi-button-loading') &&
            !document.querySelector('.classic-stat-card .semi-skeleton')
          );
        });
        await capture(page, `enterprise-dashboard-${theme}-${width}.png`);
        assert.deepEqual(
          errors,
          [],
          'the user journey produces no uncaught browser errors',
        );
        assert.deepEqual(
          mutations,
          [],
          'viewing and cancelling never submits channel changes',
        );
      } finally {
        await context.close();
      }
    });
  }
}

for (const visible of ['none', 'tokens', 'subscriptions', 'ticket']) {
  test(`workbench visibility ${visible} loads only its required bounded resources`, async () => {
    const { page, context, errors, apiRequests } = await createFixturePage({
      width: 1440,
      theme: 'light',
      account: researchUser,
      statusOverrides: {
        invoice_enabled: false,
        announcements_enabled: false,
        SidebarModulesAdmin: JSON.stringify({
          console: { token: visible === 'tokens', log: false, detail: false },
          personal: {
            topup: visible === 'subscriptions',
            ticket: visible === 'ticket',
          },
        }),
      },
    });
    try {
      await page.goto(`${baseURL}/console`);
      await page.getByTestId('workspace-account').waitFor();
      for (const resource of ['tokens', 'subscriptions', 'ticket']) {
        const panel = page.getByTestId(`workspace-${resource}`);
        if (resource === visible) {
          await panel.waitFor();
          await page.waitForFunction(
            (testId) =>
              document
                .querySelector(`[data-testid="${testId}"]`)
                ?.getAttribute('aria-busy') === 'false',
            `workspace-${resource}`,
          );
        } else {
          assert.equal(await panel.count(), 0);
        }
      }
      assert.equal(
        await page.getByTestId('workspace-announcements').count(),
        0,
      );
      assert.equal(await page.getByTestId('workspace-usage').count(), 0);
      assert.equal(await page.getByTestId('workspace-activity').count(), 0);
      assert.equal(
        apiRequests.filter(
          (endpoint) => endpoint === '/api/user/self/workspace/activity',
        ).length,
        0,
      );
      const workspace = page.locator('.classic-workspace');
      await workspace.getByRole('textbox', { name: '查找服务' }).fill('发票');
      await workspace.getByText('没有匹配的服务', { exact: true }).waitFor();
      assert.equal(
        await page.getByRole('link', { name: '发票中心', exact: true }).count(),
        0,
      );
      assert.equal(
        apiRequests.filter((endpoint) => endpoint === '/api/token/').length,
        visible === 'tokens' ? 1 : 0,
      );
      assert.equal(
        apiRequests.filter(
          (endpoint) => endpoint === '/api/user/self/workspace',
        ).length,
        ['subscriptions', 'ticket'].includes(visible) ? 1 : 0,
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const width of [1440, 390]) {
  test(`workbench announcements at ${width}px sanitize HTML and contain long URLs`, async () => {
    const longURL = `https://example.invalid/research/${'resource'.repeat(28)}`;
    const { page, context, errors } = await createFixturePage({
      width,
      theme: 'light',
      account: researchUser,
      statusOverrides: {
        announcements: [
          {
            content:
              '<script>window.__workspaceUnsafe = 1</script><img src="data:," onerror="window.__workspaceUnsafe = 1"><a href="javascript:window.__workspaceUnsafe=1">科研通知</a>',
            publishDate: '2026-11-28',
          },
          { content: longURL, publishDate: '2026-11-28' },
        ],
      },
    });
    try {
      await page.goto(`${baseURL}/console`);
      const announcementsPanel = page.getByTestId('workspace-announcements');
      await announcementsPanel.getByText('科研通知', { exact: true }).waitFor();
      assert.equal(
        await announcementsPanel
          .locator('script, [onerror], a[href^="javascript:"]')
          .count(),
        0,
      );
      assert.equal(
        await page.evaluate(() => window.__workspaceUnsafe),
        undefined,
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        'long announcement links do not expand the overview beyond the viewport',
      );
      const linkBounds = await announcementsPanel
        .getByText(longURL, { exact: true })
        .boundingBox();
      assert(linkBounds.x >= 0 && linkBounds.x + linkBounds.width <= width + 1);
      await announcementsPanel.getByRole('button').click();
      const notice = page.getByRole('dialog');
      await notice.getByText('科研通知', { exact: true }).waitFor();
      assert.equal(
        await notice
          .locator('script, [onerror], a[href^="javascript:"]')
          .count(),
        0,
      );
      assert.equal(
        await page.evaluate(() => window.__workspaceUnsafe),
        undefined,
      );
      assert(
        await notice.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
        'the full announcement dialog contains the long URL',
      );
      await notice.getByRole('button', { name: /关闭公告$/ }).click();
      await notice.waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test('workbench failures remain unknown and explicit refresh recovers without discarding existing resources', async () => {
  let unavailable = true;
  const { page, context, errors, mutations } = await createFixturePage({
    width: 1440,
    theme: 'light',
    account: researchUser,
    apiOverrides: {
      '/api/token/': () =>
        unavailable
          ? { status: 503, json: { success: false, message: 'Unavailable' } }
          : {
              json: {
                success: true,
                data: { total: tokens.length, items: tokens.slice(0, 5) },
              },
            },
      '/api/user/self/workspace': () =>
        unavailable
          ? { status: 503, json: { success: false, message: 'Unavailable' } }
          : { json: { success: true, data: workspaceSummary } },
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    for (const resource of ['tokens', 'subscriptions', 'ticket']) {
      const panel = page.getByTestId(`workspace-${resource}`);
      await panel.getByRole('alert').waitFor();
      assert.equal(await panel.locator('.classic-resource-total').count(), 0);
      assert.equal(await panel.locator('.classic-resource-empty').count(), 0);
    }
    assert.equal(
      await page
        .getByTestId('workspace-ticket')
        .locator('.classic-ticket-content > p')
        .count(),
      0,
    );
    await capture(page, 'enterprise-workspace-unavailable-light-1440.png');
    unavailable = false;
    await page.locator('.classic-workspace-refresh').click();
    await page
      .getByTestId('workspace-tokens')
      .getByText(tokens[0].name, { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-subscriptions')
      .getByText(workspaceSummary.subscriptions.items[0].title, { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-ticket')
      .getByText(workspaceSummary.ticket.title, { exact: true })
      .waitFor();
    unavailable = true;
    await page.locator('.classic-workspace-refresh').click();
    for (const resource of ['tokens', 'subscriptions', 'ticket']) {
      await page
        .getByTestId(`workspace-${resource}`)
        .getByRole('alert')
        .waitFor();
    }
    assert.equal(
      await page
        .getByTestId('workspace-tokens')
        .getByText(tokens[0].name, { exact: true })
        .count(),
      1,
    );
    assert.equal(
      await page
        .getByTestId('workspace-subscriptions')
        .getByText(workspaceSummary.subscriptions.items[0].title, {
          exact: true,
        })
        .count(),
      1,
    );
    assert.equal(
      await page
        .getByTestId('workspace-ticket')
        .getByText(workspaceSummary.ticket.title, { exact: true })
        .count(),
      1,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(mutations, []);
  } finally {
    await context.close();
  }
});

test('no-subscription workbench keeps usage and tokens without an empty plan panel', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 1440,
    theme: 'light',
    account: researchUser,
    siteBranding: researchBranding,
    apiOverrides: {
      '/api/user/self/workspace': {
        json: {
          success: true,
          data: { ...workspaceSummary, subscriptions: { total: 0, items: [] } },
        },
      },
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    await page
      .getByTestId('workspace-account')
      .getByText('暂无生效套餐', { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-tokens')
      .getByText(tokens[0].name, { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-activity')
      .locator('tbody tr')
      .nth(4)
      .waitFor();
    assert.equal(await page.getByTestId('workspace-subscriptions').count(), 0);
    await capture(page, 'enterprise-workspace-no-subscription-light-1440.png');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const section of ['logs', 'usage', 'collection-disabled']) {
  test(`workbench activity ${section} only queries enabled information`, async () => {
    const { page, context, errors, requestURLs } = await createFixturePage({
      width: 1440,
      theme: 'light',
      account: researchUser,
      statusOverrides: {
        enable_data_export: section !== 'collection-disabled',
        SidebarModulesAdmin: JSON.stringify({
          console: { log: section === 'logs', detail: section !== 'logs' },
        }),
      },
    });
    try {
      await page.goto(`${baseURL}/console`);
      await page.getByTestId('workspace-account').waitFor();
      if (section === 'collection-disabled') {
        assert.equal(await page.getByTestId('workspace-usage').count(), 0);
        assert.equal(await page.getByTestId('workspace-activity').count(), 0);
      } else {
        const panel = page.getByTestId(
          section === 'logs' ? 'workspace-activity' : 'workspace-usage',
        );
        await panel
          .locator(section === 'logs' ? 'tbody tr' : 'svg')
          .first()
          .waitFor();
        assert.equal(
          await page
            .getByTestId(
              section === 'logs' ? 'workspace-usage' : 'workspace-activity',
            )
            .count(),
          0,
        );
      }
      const requests = requestURLs.filter(
        (url) => url.pathname === '/api/user/self/workspace/activity',
      );
      assert.equal(requests.length, section === 'collection-disabled' ? 0 : 1);
      if (requests.length) {
        assert.equal(
          requests[0].searchParams.get('logs'),
          String(section === 'logs'),
        );
        assert.equal(
          requests[0].searchParams.get('usage'),
          String(section === 'usage'),
        );
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test('workbench activity failure shows retry and retains last loaded records on a later failure', async () => {
  let unavailable = true;
  const { page, context, errors } = await createFixturePage({
    width: 390,
    theme: 'light',
    account: researchUser,
    apiOverrides: {
      '/api/user/self/workspace/activity': () =>
        unavailable
          ? { json: { success: false, message: 'Unavailable' } }
          : { json: { success: true, data: workspaceActivity } },
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    const usage = page.getByTestId('workspace-usage');
    const activity = page.getByTestId('workspace-activity');
    await activity.getByRole('alert').waitFor();
    await usage.getByRole('alert').waitFor();
    assert.equal(
      await usage.getByRole('group', { name: '用量指标' }).count(),
      0,
      'a failed query is not zero consumption',
    );
    assert.equal(await activity.locator('tbody tr').count(), 0);
    unavailable = false;
    await activity.getByRole('button', { name: '重试', exact: true }).click();
    await activity.locator('tbody tr').nth(4).waitFor();
    await usage.getByRole('group', { name: '用量指标' }).waitFor();
    assert.equal(await activity.getByRole('alert').count(), 0);
    unavailable = true;
    await page.locator('.classic-workspace-refresh').click();
    await activity.getByRole('alert').waitFor();
    assert.equal(await activity.locator('tbody tr').count(), 5);
    await usage.getByRole('group', { name: '用量指标' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const [theme, width] of [
  ['light', 1440],
  ['dark', 1440],
  ['light', 390],
  ['dark', 390],
]) {
  test(`usage presets and metric legends work in ${theme} at ${width}px`, async () => {
    const { page, context, errors, requestURLs } = await createFixturePage({
      width,
      theme,
      account: researchUser,
      apiOverrides: {
        '/api/user/self/workspace/activity': (url) => {
          const duration = Number(url.searchParams.get('range_seconds'));
          const bucketSeconds =
            duration === 3600
              ? 300
              : [10800, 18000].includes(duration)
                ? 900
                : 3600;
          const end = Math.floor(activityNow / bucketSeconds) * bucketSeconds;
          const start = url.searchParams.has('range_seconds')
            ? end - duration
            : workspaceActivity.usage.start_timestamp;
          const hours = Array.from(
            { length: (end - start) / bucketSeconds + 1 },
            (_, index) => ({
              created_at: start + index * bucketSeconds,
              count: [18, 32, 25, 40, 29, 53, 38, 21][index % 8],
              quota: [1800000, 2100000, 1400000, 2900000, 1900000, 3600000][
                index % 6
              ],
              token_used: [18000, 27000, 19000, 36000, 26000, 48000, 33000][
                index % 7
              ],
            }),
          );
          return {
            json: {
              success: true,
              data: {
                ...(url.searchParams.get('logs') === 'true' && {
                  logs: workspaceActivity.logs,
                }),
                usage: {
                  enabled: true,
                  start_timestamp: start,
                  end_timestamp: end,
                  bucket_seconds: bucketSeconds,
                  count: hours.reduce((sum, row) => sum + row.count, 0),
                  quota: hours.reduce((sum, row) => sum + row.quota, 0),
                  token_used: hours.reduce(
                    (sum, row) => sum + row.token_used,
                    0,
                  ),
                  hourly: hours,
                },
              },
            },
          };
        },
      },
    });
    try {
      await page.goto(`${baseURL}/console`);
      const usage = page.getByTestId('workspace-usage');
      const chart = usage.getByRole('slider', { name: '用量趋势' });
      const selector = usage.getByRole('combobox', { name: '统计时段' });
      await chart.waitFor();
      const typeScale = await usage.evaluate((panel) => {
        const size = (selector) =>
          parseFloat(getComputedStyle(panel.querySelector(selector)).fontSize);
        return {
          summary: size('.classic-usage-series strong'),
          label: size('.classic-usage-series > span'),
          selected: size('.classic-trend-value'),
          axis: size('.classic-trend-axis-label'),
        };
      });
      assert(
        typeScale.summary >= typeScale.label * 1.5,
        'range totals remain the primary numeric information',
      );
      assert(
        typeScale.selected > typeScale.axis,
        'selected values are more prominent than axis labels',
      );
      assert.deepEqual(
        await selector
          .locator('option')
          .evaluateAll((items) => items.map((item) => item.value)),
        [
          'today',
          '3600',
          '10800',
          '18000',
          '43200',
          '86400',
          '259200',
          '604800',
          '1296000',
          '2592000',
        ],
      );
      for (const range of [
        '3600',
        '10800',
        '18000',
        '43200',
        '86400',
        '259200',
        '604800',
        '1296000',
        '2592000',
        'today',
      ]) {
        const response = page.waitForResponse((reply) => {
          const url = new URL(reply.url());
          return (
            url.pathname === '/api/user/self/workspace/activity' &&
            (range === 'today'
              ? url.searchParams.has('start_timestamp')
              : url.searchParams.get('range_seconds') === range)
          );
        });
        await selector.selectOption(range);
        await response;
        await chart.waitFor();
        await page.waitForFunction(
          () =>
            document
              .querySelector('[data-testid=workspace-usage]')
              ?.getAttribute('aria-busy') === 'false',
        );
        const axis = await chart.evaluate((svg) => {
          const plot = svg.querySelector('polyline').points;
          const transform = svg.getScreenCTM();
          const projectX = (x) =>
            new DOMPoint(x, 0).matrixTransform(transform).x;
          const bounds = svg.getBoundingClientRect();
          return {
            pointCount: plot.numberOfItems,
            bounds: {
              left: bounds.left,
              right: bounds.right,
              bottom: bounds.bottom,
            },
            ticks: Array.from(
              svg.querySelectorAll('.classic-trend-axis-label'),
              (tick) => {
                const rect = tick.getBoundingClientRect();
                return {
                  x: projectX(tick.x.baseVal.getItem(0).value),
                  plottedX: projectX(
                    plot.getItem(Number(tick.dataset.bucketIndex)).x,
                  ),
                  text: tick.textContent,
                  left: rect.left,
                  right: rect.right,
                  bottom: rect.bottom,
                };
              },
            ),
          };
        });
        assert(
          axis.ticks.length >= Math.min(2, axis.pointCount) &&
            axis.ticks.length <= axis.pointCount,
          `${range}: axis labels represent real data points`,
        );
        if (['3600', '10800', '18000'].includes(range)) {
          assert.equal(
            axis.pointCount,
            range === '18000' ? 21 : 13,
            `${range}: chart retains fine-grained source buckets`,
          );
          if (width >= 768)
            assert(
              axis.ticks.length > 3,
              `${range}: desktop uses the available width for more time labels`,
            );
          await chart.focus();
          await page.keyboard.press('Home');
          await page.keyboard.press('ArrowRight');
          assert.equal(
            await chart.getAttribute('aria-valuenow'),
            '1',
            `${range}: keyboard selects adjacent minute buckets`,
          );
          await chart.evaluate((svg) => svg.blur());
        }
        assert.equal(
          new Set(axis.ticks.map((tick) => tick.text)).size,
          axis.ticks.length,
          `${range}: distinct time labels`,
        );
        axis.ticks.forEach((tick, index) => {
          assert(
            Math.abs(tick.x - tick.plottedX) < 1,
            `${range}: tick aligns with plotted time`,
          );
          assert(
            tick.left >= axis.bounds.left - 1 &&
              tick.right <= axis.bounds.right + 1 &&
              tick.bottom <= axis.bounds.bottom,
            `${range}: labels fit inside the SVG`,
          );
          if (index)
            assert(
              axis.ticks[index - 1].right + 4 < tick.left,
              `${range}: labels do not overlap`,
            );
        });
        if (screenshotDirectory && ['3600', '10800'].includes(range))
          await usage.screenshot({
            path: path.join(
              screenshotDirectory,
              `usage-${Number(range) / 3600}-hours-${theme}-${width}.png`,
            ),
          });
      }
      const requests = requestURLs.filter(
        (url) => url.pathname === '/api/user/self/workspace/activity',
      );
      assert.equal(
        requests.filter((url) => url.searchParams.get('logs') === 'true')
          .length,
        1,
        'range changes must reuse the recent-log preview',
      );
      for (const name of ['次数', '消费', 'Token']) {
        const legend = usage.getByRole('button', { name, exact: true });
        assert.equal(await legend.getAttribute('aria-pressed'), 'true');
        await legend.click();
        assert.equal(await legend.getAttribute('aria-pressed'), 'false');
      }
      assert.equal(await chart.count(), 0);
      await usage.getByText('选择指标以显示趋势', { exact: true }).waitFor();
      await usage.getByRole('button', { name: 'Token', exact: true }).click();
      await chart.focus();
      await page.keyboard.press('Home');
      assert.equal(await chart.getAttribute('aria-valuenow'), '0');
      assert.match(await chart.getAttribute('aria-valuetext'), /Token:/);
      assert.doesNotMatch(
        await chart.getAttribute('aria-valuetext'),
        /次数:|消费:/,
      );
      await usage.scrollIntoViewIfNeeded();
      if (screenshotDirectory)
        await usage.screenshot({
          path: path.join(
            screenshotDirectory,
            `usage-token-only-${theme}-${width}.png`,
          ),
        });
      for (const name of ['次数', '消费'])
        await usage.getByRole('button', { name, exact: true }).click();
      await selector.selectOption('2592000');
      await chart.waitFor();
      await page.waitForFunction(
        () =>
          Number(
            document
              .querySelector('[data-testid=workspace-usage] [role=slider]')
              ?.getAttribute('aria-valuemax'),
          ) >= 29,
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      if (screenshotDirectory)
        await usage.screenshot({
          path: path.join(
            screenshotDirectory,
            `usage-30-days-${theme}-${width}.png`,
          ),
        });
      await capture(page, `enterprise-workspace-range-${theme}-${width}.png`);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test('operation settings show the persisted invitation switch beside reward amounts', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 1440,
    theme: 'light',
    apiOverrides: {
      '/api/option/': {
        json: {
          success: true,
          data: [
            { key: 'InvitationRewardEnabled', value: 'false' },
            { key: 'QuotaForInviter', value: '2000' },
            { key: 'QuotaForInvitee', value: '1000' },
            { key: 'QuotaForNewUser', value: '0' },
            { key: 'PreConsumedQuota', value: '500' },
            { key: 'payment_setting.compliance_confirmed', value: 'true' },
            {
              key: 'quota_setting.enable_free_model_pre_consume',
              value: 'true',
            },
            { key: 'QuotaPerUnit', value: '500000' },
            { key: 'USDExchangeRate', value: '7' },
            { key: 'HeaderNavModules', value: '{}' },
            { key: 'SidebarModulesAdmin', value: '{}' },
          ],
        },
      },
    },
  });
  try {
    await page.goto(`${baseURL}/console/setting?tab=operation`);
    const toggle = page.getByRole('switch', { name: '邀请奖励', exact: true });
    await toggle.waitFor();
    assert.equal(await toggle.getAttribute('aria-checked'), 'false');
    const card = page.locator('.semi-card').filter({ has: toggle });
    await card.getByText('新用户使用邀请码奖励额度', { exact: true }).waitFor();
    await card.scrollIntoViewIfNeeded();
    if (screenshotDirectory)
      await card.screenshot({
        path: path.join(
          screenshotDirectory,
          'invitation-settings-light-1440.png',
        ),
      });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const theme of ['light', 'dark']) {
  test(`catalog settings in ${theme} move to service access without duplicating the header group`, async () => {
    const { page, context, errors } = await createFixturePage({
      width: 1440,
      theme,
      apiOverrides: {
        '/api/option/': {
          json: {
            success: true,
            data: [
              {
                key: 'HeaderNavModules',
                value: JSON.stringify({
                  pricing: { enabled: true, requireAuth: true },
                }),
              },
              { key: 'SidebarModulesAdmin', value: '{}' },
            ],
          },
        },
      },
    });
    try {
      await page.goto(`${baseURL}/console/setting?tab=operation`);
      const catalog = page.getByRole('switch', {
        name: '模型广场',
        exact: true,
      });
      await catalog.waitFor();
      assert.equal(await catalog.count(), 1);
      const serviceAccess = page.getByRole('region', { name: '服务接入' });
      assert.equal(await serviceAccess.getByRole('switch').count(), 2);
      const login = serviceAccess.getByRole('switch', {
        name: '需要登录访问',
      });
      assert.equal(await login.getAttribute('aria-checked'), 'true');
      await catalog.click();
      assert.equal(await login.isDisabled(), true);
      await catalog.click();
      assert.equal(await login.isEnabled(), true);
      assert.equal(await login.getAttribute('aria-checked'), 'true');
      assert.equal(
        await page
          .locator('header')
          .getByRole('link', { name: '模型广场' })
          .count(),
        0,
      );
      await serviceAccess.scrollIntoViewIfNeeded();
      if (screenshotDirectory)
        await serviceAccess.screenshot({
          path: path.join(
            screenshotDirectory,
            `sidebar-catalog-settings-${theme}-1440.png`,
          ),
        });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

test('disabled invitation rewards hide the wallet module and do not request a code', async () => {
  const { page, context, errors, apiRequests } = await createFixturePage({
    width: 1440,
    theme: 'light',
    account: researchUser,
    apiOverrides: {
      '/api/user/topup/info': {
        json: {
          success: true,
          data: {
            invitation_reward_enabled: false,
            enable_redemption: true,
            pay_methods: [],
            amount_options: [],
          },
        },
      },
    },
  });
  try {
    await page.goto(`${baseURL}/console/topup`);
    await page
      .getByRole('heading', { name: '钱包管理', exact: true })
      .waitFor();
    await page.locator('.classic-wallet-content-without-invitation').waitFor();
    await page.getByText('当前余额', { exact: true }).first().waitFor();
    assert.equal(
      await page
        .getByRole('heading', { name: '邀请奖励', exact: true })
        .count(),
      0,
    );
    assert.equal(
      apiRequests.filter((url) => url === '/api/user/aff').length,
      0,
    );
    assert.deepEqual(errors, []);
    await capture(
      page,
      'enterprise-wallet-page-invitation-disabled-light-1440.png',
    );
  } finally {
    await context.close();
  }
});

test('mobile subscription balances remain prominent and contained while reset status stays secondary', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 390,
    theme: 'dark',
    account: researchUser,
    apiOverrides: {
      '/api/user/self/workspace': {
        json: {
          success: true,
          data: {
            ...workspaceSummary,
            subscriptions: {
              total: 2,
              items: [
                {
                  ...workspaceSummary.subscriptions.items[0],
                  next_reset_time: activityNow - 60,
                },
                {
                  ...workspaceSummary.subscriptions.items[1],
                  amount_total: 123456789000000,
                  amount_used: 0,
                },
              ],
            },
          },
        },
      },
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    const panel = page.getByTestId('workspace-subscriptions');
    await panel.locator('li').nth(1).waitFor();
    const layout = await panel.evaluate((element) => {
      const status = element.querySelector(
        '.classic-subscription-reset-status',
      );
      const balance = element.querySelectorAll(
        '.classic-subscription-title > span',
      )[1];
      return {
        statusSize: parseFloat(getComputedStyle(status).fontSize),
        balanceSize: parseFloat(getComputedStyle(balance).fontSize),
        contained: Array.from(element.querySelectorAll('li')).every(
          (item) => item.scrollWidth <= item.clientWidth + 1,
        ),
        pageContained:
          document.documentElement.scrollWidth <= window.innerWidth,
      };
    });
    assert(
      layout.statusSize < layout.balanceSize,
      'pending reset text does not compete with real balances',
    );
    assert(
      layout.contained && layout.pageContained,
      'long balances do not push subscriptions outside the mobile page',
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('successful empty workspace resources show real empty states and keep management links', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 390,
    theme: 'dark',
    account: researchUser,
    statusOverrides: { announcements: [] },
    apiOverrides: {
      '/api/token/': { json: { success: true, data: { total: 0, items: [] } } },
      '/api/user/self/workspace/activity': {
        json: {
          success: true,
          data: {
            logs: { ...workspaceActivity.logs, items: [] },
            usage: {
              ...workspaceActivity.usage,
              quota: 0,
              count: 0,
              token_used: 0,
              hourly: [],
            },
          },
        },
      },
      '/api/user/self/workspace': {
        json: {
          success: true,
          data: { subscriptions: { total: 0, items: [] }, ticket: null },
        },
      },
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    for (const resource of ['tokens']) {
      const panel = page.getByTestId(`workspace-${resource}`);
      await panel.locator('.classic-resource-empty').waitFor();
      assert.equal(
        await panel.locator('.classic-resource-count').textContent(),
        '0',
      );
      assert.equal(await panel.getByRole('alert').count(), 0);
      assert((await panel.getByRole('link').count()) > 0);
    }
    assert.equal(await page.getByTestId('workspace-subscriptions').count(), 0);
    await page
      .getByTestId('workspace-account')
      .getByText('暂无生效套餐', { exact: true })
      .waitFor();
    const ticket = page.getByTestId('workspace-ticket');
    await ticket.locator('.classic-ticket-content > p').waitFor();
    assert.equal(await ticket.getByRole('alert').count(), 0);
    await page
      .getByTestId('workspace-announcements')
      .getByText('暂无系统公告', { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-activity')
      .getByText('近 7 天暂无使用记录', { exact: true })
      .waitFor();
    await page
      .getByTestId('workspace-usage')
      .getByText('该时段暂无用量记录', { exact: true })
      .waitFor();
    await capture(page, 'enterprise-workspace-empty-dark-390.png');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('workbench chat search preserves configured browser-chat indexes', async () => {
  const { page, context, errors, mutations } = await createFixturePage({
    width: 1440,
    theme: 'light',
    account: researchUser,
    statusOverrides: {
      chats: [
        { 'Desktop client': 'fluent://local-fixture' },
        { 'Research chat': 'https://example.invalid/research' },
        { 'Lab assistant': 'https://example.invalid/lab' },
      ],
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    const workspace = page.locator('.classic-workspace');
    const results = workspace.locator('.classic-workspace-results');
    await workspace
      .getByRole('textbox', { name: '查找服务', exact: true })
      .fill('聊天');
    await results
      .getByRole('link', { name: 'Research chat', exact: true })
      .waitFor();
    assert.deepEqual(
      await results.getByRole('link').evaluateAll((links) =>
        links.map((link) => ({
          text: link.textContent.trim(),
          href: link.getAttribute('href'),
        })),
      ),
      [
        { text: 'Research chat', href: '/console/chat/1' },
        { text: 'Lab assistant', href: '/console/chat/2' },
      ],
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(mutations, []);
  } finally {
    await context.close();
  }
});

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`guest header at ${width}px in ${theme} keeps auth buttons stable during hover and press`, async () => {
      const { page, context, errors, mutations } = await createFixturePage({
        width,
        theme,
        authenticated: false,
      });
      try {
        await page.goto(`${baseURL}/login`);
        await page.locator('.classic-header-login').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const actions = page.locator('.classic-auth-actions button:visible');
        const measure = () =>
          actions.evaluateAll((buttons) =>
            buttons.map((button) => {
              const { x, y, width, height } = button.getBoundingClientRect();
              return { x, y, width, height };
            }),
          );
        await page.mouse.move(0, 900);
        const initial = await measure();
        assert.equal(initial.length, width < 768 ? 1 : 2);
        for (let index = 0; index < initial.length; index++) {
          const button = actions.nth(index);
          await button.hover();
          assert.deepEqual(await measure(), initial, 'hover preserves layout');
          await page.mouse.down();
          try {
            assert.deepEqual(
              await measure(),
              initial,
              'press preserves layout',
            );
          } finally {
            await page.mouse.move(0, 900);
            await page.mouse.up();
          }
        }
        await capture(page, `enterprise-login-header-${theme}-${width}.png`);
        if (width >= 768) {
          await page.locator('.classic-header-register').click();
          await page.waitForURL(`${baseURL}/register`);
        } else {
          await page.goto(`${baseURL}/register`);
        }
        await page.locator('.classic-header-login').click();
        await page.waitForURL(`${baseURL}/login`);
        assert.deepEqual(errors, []);
        assert.deepEqual(mutations, [], 'navigation never submits credentials');
      } finally {
        await context.close();
      }
    });
  }
}

test('login branding follows live configuration in both login modes and after reload', async () => {
  const siteBranding = {
    system_name: '某高校科研服务平台',
    logo: '/__layout-test/research-logo.svg',
    github_oauth: true,
  };
  const { page, context, errors, mutations } = await createFixturePage({
    width: 390,
    theme: 'dark',
    authenticated: false,
    siteBranding,
  });
  try {
    for (const reload of [false, true]) {
      if (reload) await page.reload();
      else await page.goto(`${baseURL}/login`);
      const authPage = page.locator('.classic-auth-page');
      await authPage
        .getByRole('heading', { name: siteBranding.system_name, exact: true })
        .waitFor();
      assert.equal(
        await authPage
          .getByAltText(siteBranding.system_name, { exact: true })
          .getAttribute('src'),
        siteBranding.logo,
      );
      await page.getByRole('button', { name: /使用 GitHub 继续$/ }).waitFor();
      await page
        .getByRole('button', { name: /使用 邮箱或用户名 登录$/ })
        .click();
      await page
        .getByPlaceholder('请输入您的用户名或邮箱地址', { exact: true })
        .waitFor();
      await authPage
        .getByRole('heading', { name: siteBranding.system_name, exact: true })
        .waitFor();
      assert.equal(
        await authPage
          .getByAltText(siteBranding.system_name, { exact: true })
          .getAttribute('src'),
        siteBranding.logo,
      );
      await page
        .getByRole('button', { name: '其他登录选项', exact: true })
        .click();
      await page.getByRole('button', { name: /使用 GitHub 继续$/ }).waitFor();
      assert.equal(await page.title(), siteBranding.system_name);
      assert.equal(
        await page.locator('link[rel="icon"]').getAttribute('href'),
        new URL(siteBranding.logo, baseURL).href,
      );
    }
    await capture(page, 'enterprise-login-custom-brand-dark-390.png');
    assert.deepEqual(errors, []);
    assert.deepEqual(
      mutations,
      [],
      'switching login methods never submits credentials',
    );
  } finally {
    await context.close();
  }
});

test('theme menu preserves light, dark and automatic system appearance', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 1440,
    theme: 'light',
  });
  try {
    await page.goto(`${baseURL}/console`);
    await page.locator('.classic-account-button').waitFor();
    const themeButton = page.getByRole('button', {
      name: '切换主题',
      exact: true,
    });
    await themeButton.hover();
    await page.getByRole('menuitem', { name: /深色模式/ }).click();
    await page.waitForFunction(
      () => document.body.getAttribute('theme-mode') === 'dark',
    );
    await page.reload();
    await page.locator('.classic-account-button').waitFor();
    await page.waitForFunction(
      () => document.body.getAttribute('theme-mode') === 'dark',
    );
    const darkBackground = await page
      .locator('body')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.mouse.move(0, 1040);
    await themeButton.hover();
    await page.getByRole('menuitem', { name: /浅色模式/ }).click();
    await page.waitForFunction(
      () => document.body.getAttribute('theme-mode') !== 'dark',
    );
    const lightBackground = await page
      .locator('body')
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    assert.notEqual(
      lightBackground,
      darkBackground,
      'theme selection changes the rendered surface',
    );
    await page.mouse.move(0, 1040);
    await themeButton.hover();
    await page.getByRole('menuitem', { name: /自动模式/ }).click();
    assert.equal(
      await page.evaluate(() => localStorage.getItem('theme-mode')),
      'auto',
    );
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(
      () => document.body.getAttribute('theme-mode') === 'dark',
    );
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(
      () => document.body.getAttribute('theme-mode') !== 'dark',
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const width of [1440, 390]) {
  test(`model catalog at ${width}px preserves shared price settings, filtering and copying`, async () => {
    const { page, context, errors, mutations } = await createFixturePage({
      width,
      theme: 'light',
      account: researchUser,
      siteBranding: researchBranding,
    });
    try {
      await page.goto(`${baseURL}/pricing`);
      const search = page.getByPlaceholder('模糊搜索模型名称', { exact: true });
      await search.waitFor();
      await page.locator('.classic-account-button').waitFor();
      await search.fill('gpt-4.1');
      const catalog = page.locator(
        '.pricing-view-container, .pricing-view-container-mobile',
      );
      await catalog.getByText('gpt-4.1', { exact: true }).waitFor();
      await catalog
        .getByText('research-embed', { exact: true })
        .waitFor({ state: 'detached' });
      assert.equal(
        await catalog.getByText('research-embed', { exact: true }).count(),
        0,
      );
      const tableView = page.getByRole('button', {
        name: '表格视图',
        exact: true,
      });
      assert.equal(await tableView.getAttribute('aria-pressed'), 'true');
      const table = catalog.locator('.semi-table');
      await table.waitFor();
      await table.locator('.semi-checkbox').nth(1).click();
      assert.equal(await table.getByRole('checkbox').nth(1).isChecked(), true);
      await page.evaluate(() => {
        navigator.clipboard.writeText = async (text) => {
          window.fixtureClipboard = String(text);
        };
      });
      await page.getByRole('button', { name: /复制 \(1\)$/ }).click();
      assert.equal(
        await page.evaluate(() => window.fixtureClipboard),
        'gpt-4.1',
      );
      await page.getByRole('button', { name: /显示设置$/ }).click();
      const settings = page.getByRole('dialog', {
        name: '显示设置',
        exact: true,
      });
      await settings
        .getByRole('switch', { name: '充值价格显示', exact: true })
        .check();
      await settings
        .getByRole('combobox', { name: '货币单位', exact: true })
        .click();
      await page.getByRole('option', { name: /CNY \(¥\)$/ }).click();
      await table.getByText(/输入价格 ¥/).waitFor();
      assert.match(await table.innerText(), /¥/);
      await settings
        .getByRole('switch', { name: '按K显示单位', exact: true })
        .check();
      assert.equal(
        await settings
          .getByRole('switch', { name: '按K显示单位', exact: true })
          .getAttribute('aria-checked'),
        'true',
      );
      await settings
        .getByRole('switch', { name: '显示倍率', exact: true })
        .check();
      await table.getByText('模型倍率：1', { exact: true }).waitFor();
      await settings
        .getByRole('switch', { name: '显示倍率', exact: true })
        .uncheck();
      await capture(page, `enterprise-pricing-settings-light-${width}.png`);
      await page.getByRole('button', { name: /显示设置$/ }).click();
      await settings.waitFor({ state: 'hidden' });
      if (width < 768) {
        await page.getByRole('button', { name: /筛选$/ }).click();
        const filter = page.getByRole('dialog');
        assert.equal(
          await filter
            .getByRole('switch', { name: '按K显示单位', exact: true })
            .getAttribute('aria-checked'),
          'true',
        );
        await page.keyboard.press('Escape');
        await filter.waitFor({ state: 'hidden' });
      }
      await tableView.click();
      assert.equal(await tableView.getAttribute('aria-pressed'), 'false');
      await catalog.getByText('gpt-4.1', { exact: true }).waitFor();
      await search.clear();
      await search.blur();
      await catalog.getByText('research-embed', { exact: true }).waitFor();
      await capture(page, `enterprise-pricing-light-${width}.png`);
      await page.getByRole('button', { name: '切换主题', exact: true }).hover();
      await page.getByRole('menuitem', { name: /深色模式/ }).click();
      await page.waitForFunction(
        () => document.body.getAttribute('theme-mode') === 'dark',
      );
      await page.mouse.move(0, 1040);
      await capture(page, `enterprise-pricing-dark-${width}.png`);
      assert.deepEqual(errors, []);
      assert.deepEqual(mutations, []);
    } finally {
      await context.close();
    }
  });
}

test('token-priced sites hide currency controls in the desktop catalog', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 1440,
    theme: 'dark',
    statusOverrides: { quota_display_type: 'TOKENS' },
  });
  try {
    await page.goto(`${baseURL}/pricing`);
    await page.getByRole('button', { name: /显示设置$/ }).click();
    const settings = page.getByRole('dialog', {
      name: '显示设置',
      exact: true,
    });
    await settings
      .getByRole('switch', { name: '显示倍率', exact: true })
      .waitFor();
    assert.equal(
      await settings
        .getByRole('switch', { name: '充值价格显示', exact: true })
        .count(),
      0,
    );
    assert.equal(await settings.getByRole('combobox').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`user tokens at ${width}px in ${theme} retain filters, editors and safe selection actions`, async () => {
      const { page, context, errors, mutations } = await createFixturePage({
        width,
        theme,
        account: researchUser,
        siteBranding: researchBranding,
      });
      try {
        await page.goto(`${baseURL}/console/token`);
        await page.getByText(tokens[0].name, { exact: true }).waitFor();
        await page.locator('.classic-account-button').waitFor();
        assert.equal(
          await page
            .getByRole('button', { name: '复制所选令牌', exact: true })
            .count(),
          0,
        );
        assert.equal(
          await page
            .getByRole('button', { name: '删除所选令牌', exact: true })
            .count(),
          0,
        );
        if (width >= 768) {
          const sidebar = page.locator('.sidebar-container');
          await sidebar
            .getByRole('link', { name: '模型广场', exact: true })
            .waitFor();
          assert.equal(
            await sidebar
              .getByRole('link', { name: '渠道管理', exact: true })
              .count(),
            0,
          );
          assert.equal(
            await sidebar
              .getByRole('link', { name: '用户管理', exact: true })
              .count(),
            0,
          );
        }
        await capture(page, `enterprise-tokens-${theme}-${width}.png`);
        await page
          .getByRole('button', { name: '添加令牌', exact: true })
          .click();
        let editor = page.getByRole('dialog');
        await editor.getByText('创建新的令牌', { exact: true }).waitFor();
        await editor
          .getByPlaceholder('请输入名称', { exact: true })
          .fill('待确认科研项目');
        await editor.getByRole('button', { name: /取消$/ }).click();
        await editor.waitFor({ state: 'hidden' });
        await page
          .getByRole('button', { name: '编辑', exact: true })
          .first()
          .click();
        editor = page.getByRole('dialog');
        await editor.getByText('更新令牌信息', { exact: true }).waitFor();
        await page.waitForFunction(
          (name) =>
            document.querySelector('input[placeholder="请输入名称"]')?.value ===
            name,
          tokens[0].name,
        );
        await editor.getByRole('button', { name: /取消$/ }).click();
        await editor.waitFor({ state: 'hidden' });
        const moreFilters = page.getByRole('button', {
          name: /更多筛选$|More filters$/,
        });
        await moreFilters.click();
        const tokenFilter = page.getByPlaceholder('密钥', { exact: true });
        await tokenFilter.fill('local-fixture');
        await moreFilters.click();
        assert.equal(await tokenFilter.isVisible(), false);
        await moreFilters.click();
        assert.equal(await tokenFilter.inputValue(), 'local-fixture');
        await tokenFilter.clear();
        await moreFilters.click();
        if (width >= 768) {
          await page
            .locator('.semi-table')
            .locator('.semi-checkbox')
            .nth(1)
            .click();
          await page
            .getByRole('button', { name: '复制所选令牌', exact: true })
            .waitFor();
          await page
            .getByRole('button', { name: '删除所选令牌', exact: true })
            .click();
          const deletion = page.getByRole('dialog');
          await deletion.getByText('批量删除令牌', { exact: true }).waitFor();
          await deletion
            .getByRole('button', { name: 'cancel', exact: true })
            .click();
          await deletion.waitFor({ state: 'hidden' });
          await page
            .locator('.semi-table')
            .locator('.semi-checkbox')
            .nth(1)
            .click();
          assert.equal(
            await page
              .getByRole('button', { name: '删除所选令牌', exact: true })
              .count(),
            0,
          );
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(
          mutations,
          [],
          'cancelling token editors and deletion never changes credentials',
        );
      } finally {
        await context.close();
      }
    });
  }
}

test('ordinary and admin navigation share user sections while admin routes stay protected', async () => {
  let ordinarySections;
  for (const role of [1, 10]) {
    const { page, context, errors, mutations, apiRequests } =
      await createFixturePage({
        width: 1440,
        theme: 'light',
        account: { ...researchUser, role },
        siteBranding: researchBranding,
      });
    try {
      await page.goto(`${baseURL}/console/token`);
      await page.getByText(tokens[0].name, { exact: true }).waitFor();
      await page.locator('.classic-account-button').waitFor();
      const sidebar = page.locator('.sidebar-container');
      await sidebar
        .getByRole('link', { name: '令牌管理', exact: true })
        .waitFor();
      const userSections = await sidebar
        .locator('.sidebar-section')
        .evaluateAll((sections) =>
          sections.map((section) => ({
            title: section.querySelector('.sidebar-group-label')?.textContent,
            links: [...section.querySelectorAll('a')].map((link) => ({
              href: link.getAttribute('href'),
              text: link.textContent.trim(),
            })),
          })),
        );
      assert(userSections.length > 0);
      if (role === 10) {
        assert.deepEqual(
          userSections,
          ordinarySections,
          'administrators use the same user navigation in the same order',
        );
        await sidebar
          .getByRole('link', { name: '渠道管理', exact: true })
          .waitFor();
        await capture(page, 'enterprise-tokens-admin-light-1440.png');
      } else {
        ordinarySections = userSections;
        assert.equal(
          await sidebar.getByText('管理员', { exact: true }).count(),
          0,
        );
        apiRequests.length = 0;
        for (const pathname of [
          '/console/channel',
          '/console/setting',
          '/console/upstream-risk',
          '/console/invoice/admin',
          '/console/ticket/admin',
        ]) {
          await page.goto(`${baseURL}${pathname}`);
          await page.waitForURL(`${baseURL}/forbidden`);
        }
        assert.deepEqual(
          apiRequests.filter((endpoint) =>
            /^\/api\/(channel|option|upstream-risk|invoice|ticket)(\/|$)/.test(
              endpoint,
            ),
          ),
          [],
          'rejected admin routes never load administrator data',
        );
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(mutations, []);
    } finally {
      await context.close();
    }
  }
});

test('hidden catalog module stays absent from header and ordinary-user navigation', async () => {
  const { page, context, errors } = await createFixturePage({
    width: 1440,
    theme: 'light',
    account: researchUser,
    statusOverrides: {
      HeaderNavModules: JSON.stringify({ pricing: { enabled: false } }),
    },
  });
  try {
    await page.goto(`${baseURL}/console`);
    await page
      .getByTestId('workspace-tokens')
      .getByText(tokens[0].name, { exact: true })
      .waitFor();
    assert.equal(
      await page
        .locator('.classic-workspace')
        .getByRole('link', { name: '模型广场', exact: true })
        .count(),
      0,
    );
    await page.goto(`${baseURL}/console/token`);
    await page.locator('.classic-account-button').waitFor();
    await page
      .locator('.sidebar-container')
      .getByRole('link', { name: '令牌管理', exact: true })
      .waitFor();
    assert.equal(
      await page.getByRole('link', { name: '模型广场', exact: true }).count(),
      0,
    );
    assert.equal(
      await page
        .locator('.sidebar-container')
        .getByRole('link', { name: '渠道管理', exact: true })
        .count(),
      0,
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('wallet bill entry opens the existing history without submitting a payment', async () => {
  const { page, context, errors, mutations } = await createFixturePage({
    width: 390,
    theme: 'light',
    account: { ...user, role: 1 },
  });
  try {
    await page.goto(`${baseURL}/console/topup`);
    const history = page.waitForResponse(
      (response) => new URL(response.url()).pathname === '/api/user/topup/self',
    );
    await page.getByRole('button', { name: /充值账单$/ }).click();
    await history;
    const dialog = page.getByRole('dialog');
    await dialog.getByText('充值账单', { exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page
      .getByPlaceholder('请输入兑换码', { exact: true })
      .fill('local-display-only');
    await capture(page, 'enterprise-wallet-light-390.png');
    assert.deepEqual(errors, []);
    assert.deepEqual(
      mutations,
      [],
      'opening bills and editing a redemption field never initiates payment',
    );
  } finally {
    await context.close();
  }
});

for (const theme of ['light', 'dark']) {
  test(`anonymous ${theme} login retains editable credentials and recovery controls`, async () => {
    const { page, context, errors, mutations } = await createFixturePage({
      width: 390,
      theme,
      authenticated: false,
    });
    try {
      await page.goto(`${baseURL}/login`);
      const username = page.getByPlaceholder('请输入您的用户名或邮箱地址', {
        exact: true,
      });
      const password = page.getByPlaceholder('请输入您的密码', { exact: true });
      await username.fill('research-user');
      await password.fill('local-layout-only');
      assert.equal(await username.inputValue(), 'research-user');
      assert.equal(await password.getAttribute('type'), 'password');
      assert(
        await page
          .getByRole('button', { name: '继续', exact: true })
          .isEnabled(),
      );
      await page
        .getByRole('button', { name: '忘记密码？', exact: true })
        .waitFor();
      await capture(page, `enterprise-login-${theme}-390.png`);
      assert.deepEqual(errors, []);
      assert.deepEqual(
        mutations,
        [],
        'typing credentials alone never sends them',
      );
    } finally {
      await context.close();
    }
  });
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`wallet ${theme} ${width} keeps payment drafts, account figures and keyboard controls`, async () => {
      const subscription = {
        subscription: {
          id: 12,
          plan_id: 1,
          status: 'active',
          amount_total: 50000000,
          amount_used: 12000000,
          end_time: Math.floor(Date.now() / 1000) + 20 * 86400,
          next_reset_time: Math.floor(Date.now() / 1000) + 86400,
        },
      };
      const { page, context, errors, apiRequests } = await createFixturePage({
        width,
        theme,
        account: {
          ...researchUser,
          aff_quota: 15000000,
          aff_history_quota: 45000000,
          aff_count: 8,
        },
        siteBranding: researchBranding,
        apiOverrides: {
          '/api/user/topup/info': {
            json: {
              success: true,
              data: {
                enable_online_topup: true,
                enable_redemption: true,
                payment_compliance_confirmed: true,
                min_topup: 10,
                pay_methods: [
                  { name: '支付宝', type: 'alipay', min_topup: 10 },
                ],
                amount_options: [10, 50, 100, 200],
                discount: { 100: 0.95 },
                enable_balance_subscription: true,
              },
            },
          },
          '/api/user/amount': { json: { message: 'success', data: '70.00' } },
          '/api/user/aff': { json: { success: true, data: 'local-preview' } },
          '/api/subscription/self': {
            json: {
              success: true,
              data: {
                subscriptions: [subscription],
                all_subscriptions: [subscription],
                billing_preference: 'subscription_first',
              },
            },
          },
          '/api/subscription/plans': {
            json: {
              success: true,
              data: [
                {
                  plan: {
                    id: 1,
                    title: '科研基础套餐',
                    price_amount: 100,
                    duration_unit: 'month',
                    duration_value: 1,
                    total_amount: 50000000,
                    quota_reset_period: 'month',
                  },
                },
              ],
            },
          },
        },
      });
      try {
        await page.goto(`${baseURL}/console/topup`);
        const paymentGrid = page.locator('.classic-wallet-preset-grid');
        await paymentGrid.locator('.classic-wallet-preset').first().waitFor();
        const paymentLayout = await paymentGrid.evaluate((grid) => {
          const bounds = grid.getBoundingClientRect();
          const card = grid.querySelector('.classic-wallet-preset');
          const cardBounds = card.getBoundingClientRect();
          return {
            gridWidth: bounds.width,
            cardWidth: cardBounds.width,
            columns:
              getComputedStyle(grid).gridTemplateColumns.split(' ').length,
            fundingWidth: grid
              .closest('.classic-wallet-funding-column')
              .getBoundingClientRect().width,
          };
        });
        assert(paymentLayout.fundingWidth > 0, JSON.stringify(paymentLayout));
        assert(
          paymentLayout.gridWidth >= paymentLayout.fundingWidth - 48,
          `payment choices span the funding section: ${JSON.stringify(paymentLayout)}`,
        );
        assert(
          paymentLayout.cardWidth >= 210,
          `payment amount cards remain readable at ${width}px: ${JSON.stringify(paymentLayout)}`,
        );
        await page
          .locator('.classic-wallet-summary')
          .getByText('2,846', { exact: true })
          .waitFor();
        await page
          .getByPlaceholder('请输入兑换码', { exact: true })
          .fill('draft-not-submitted');
        await page.locator('.classic-wallet-preset').nth(1).focus();
        await page.keyboard.press('Enter');
        assert.equal(
          await page.getByPlaceholder(/^充值数量，最低/).inputValue(),
          '50',
        );
        await page
          .getByRole('button', { name: '充值账单', exact: true })
          .click();
        await page.getByRole('dialog').waitFor();
        await page.keyboard.press('Escape');
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        assert.equal(
          await page
            .getByPlaceholder('请输入兑换码', { exact: true })
            .inputValue(),
          'draft-not-submitted',
        );
        await page
          .getByRole('button', { name: '划转到余额', exact: true })
          .click();
        await page
          .getByRole('dialog')
          .getByText('划转邀请额度', { exact: true })
          .waitFor();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: /^(取\s*消|Cancel)$/i })
          .click();
        await page.getByRole('dialog').waitFor({ state: 'hidden' });
        await page.locator('.classic-account-button').focus();
        assert.ok(
          await page
            .locator('.classic-account-button')
            .evaluate((element) => document.activeElement === element),
          'account control remains keyboard focusable without a visible border',
        );
        await page.locator('.classic-account-button').hover();
        await page
          .locator('.classic-account-menu')
          .getByText('个人设置', { exact: true })
          .waitFor();
        await page.mouse.move(0, 900);
        await page
          .locator('.classic-account-menu')
          .waitFor({ state: 'hidden' });
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          'wallet stays inside viewport',
        );
        await page.locator('.classic-wallet').evaluate((wallet) => {
          for (
            let parent = wallet.parentElement;
            parent;
            parent = parent.parentElement
          )
            parent.scrollTop = 0;
        });
        await capture(page, `enterprise-wallet-page-${theme}-${width}.png`);
        assert.deepEqual(errors, []);
        assert.equal(
          apiRequests.some((endpoint) =>
            /\/(pay|aff_transfer)$/.test(endpoint),
          ),
          false,
          'viewing and cancelling never pays or transfers money',
        );
      } finally {
        await context.close();
      }
    });
  }
}

for (const width of [1440, 1024, 768, 390]) {
  const hasSubscription = width === 1024;
  test(`wallet ${width} keeps recharge full width when no plans are available${hasSubscription ? ' with an existing subscription' : ''}`, async () => {
    const { page, context, errors } = await createFixturePage({
      width,
      theme: 'light',
      account: { ...researchUser },
      apiOverrides: {
        '/api/user/topup/info': {
          json: {
            success: true,
            data: {
              enable_online_topup: true,
              enable_redemption: true,
              payment_compliance_confirmed: true,
              min_topup: 10,
              pay_methods: [{ name: '支付宝', type: 'alipay', min_topup: 10 }],
              amount_options: [10, 50, 100, 200],
              discount: {},
            },
          },
        },
        '/api/subscription/plans': { json: { success: true, data: [] } },
        ...(hasSubscription
          ? {
              '/api/subscription/self': {
                json: {
                  success: true,
                  data: {
                    subscriptions: [
                      {
                        subscription: {
                          id: 12,
                          plan_id: 1,
                          status: 'active',
                          amount_total: 50000000,
                          amount_used: 12000000,
                          end_time: Math.floor(Date.now() / 1000) + 20 * 86400,
                          next_reset_time:
                            Math.floor(Date.now() / 1000) + 86400,
                        },
                      },
                    ],
                    billing_preference: 'subscription_first',
                  },
                },
              },
            }
          : {}),
      },
    });
    try {
      await page.goto(`${baseURL}/console/topup`);
      const paymentGrid = page.locator('.classic-wallet-preset-grid');
      await paymentGrid.locator('.classic-wallet-preset').first().waitFor();
      const widths = await paymentGrid.evaluate((grid) => ({
        funding: grid
          .closest('.classic-wallet-funding-column')
          .getBoundingClientRect().width,
        section: grid
          .closest('.classic-wallet-services')
          .getBoundingClientRect().width,
        card: grid
          .querySelector('.classic-wallet-preset')
          .getBoundingClientRect().width,
      }));
      assert(widths.funding >= widths.section * 0.9, JSON.stringify(widths));
      assert(widths.card >= 210, JSON.stringify(widths));
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        'recharge remains inside the viewport without sellable plans',
      );
      await capture(
        page,
        `enterprise-wallet-no-plans-${width}${hasSubscription ? '-subscription' : ''}.png`,
      );
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  });
}

for (const width of [1024, 390]) {
  test(`wallet Creem products at ${width}px keep names, quota and prices readable`, async () => {
    const { page, context, errors, mutations } = await createFixturePage({
      width,
      theme: 'light',
      account: { ...researchUser },
      apiOverrides: {
        '/api/user/topup/info': {
          json: {
            success: true,
            data: {
              enable_creem_topup: true,
              payment_compliance_confirmed: true,
              creem_products: JSON.stringify([
                {
                  id: 'local-basic',
                  name: '基础额度',
                  quota: 100,
                  currency: 'USD',
                  price: 100,
                },
                {
                  id: 'local-team',
                  name: '团队额度',
                  quota: 500,
                  currency: 'USD',
                  price: 500,
                },
              ]),
            },
          },
        },
      },
    });
    try {
      await page.goto(`${baseURL}/console/topup`);
      const products = page.locator('.classic-wallet-creem-grid');
      await products.getByText('基础额度', { exact: true }).waitFor();
      await products.getByText('团队额度', { exact: true }).waitFor();
      const widths = await products.evaluate((grid) => ({
        grid: grid.getBoundingClientRect().width,
        card: grid
          .querySelector('.classic-wallet-preset')
          .getBoundingClientRect().width,
      }));
      assert(widths.card >= 230, JSON.stringify(widths));
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await capture(page, `enterprise-wallet-creem-${width}.png`);
      assert.deepEqual(errors, []);
      assert.deepEqual(mutations, []);
    } finally {
      await context.close();
    }
  });
}
