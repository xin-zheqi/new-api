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
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';

const { chromium } = createRequire(import.meta.url)('playwright');
const baseURL = process.env.NEWAPI_TEST_URL || 'http://127.0.0.1:5175';
assert(['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname));
const output = process.env.NEWAPI_SCREENSHOT_DIR;
const translations = JSON.parse(
  await readFile(new URL('../../../i18n/locales/zh-CN.json', import.meta.url)),
).translation;
const copy = (key) => translations[key] || key;
let browser;

before(async () => {
  browser = await chromium.launch({ headless: true });
  if (output) await mkdir(output, { recursive: true });
});
after(async () => browser?.close());

const rule = {
  id: 'privacy-email',
  name: '科研资料 · 联系方式',
  enabled: true,
  pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
  flags: 'i',
  action: 'replace',
  mode: 'all',
  replacement: '[EMAIL]',
};
const now = Math.floor(Date.now() / 1000);
const record = {
  id: 'record-1',
  created_at: now - 120,
  token_name: '科研项目 · 文献分析',
  model: 'gpt-4.1',
  action: 'replace',
  match_count: 1,
  request_id: 'audit-fixture-request-001',
};
const details = {
  count: 1,
  matches: [
    {
      rule_name: rule.name,
      action: 'replace',
      applied: true,
      path: 'messages[0].content',
      original: 'research@example.invalid',
      replacement: '[EMAIL]',
    },
  ],
};

async function fixture({
  width = 1440,
  theme = 'light',
  empty = false,
  unavailable = false,
} = {}) {
  const account = {
    id: 7,
    username: 'research-office',
    display_name: '科研管理处',
    role: 1,
    status: 1,
    identity: 'personal',
    group: 'default',
    quota: 50000000,
    used_quota: 12600000,
    setting: JSON.stringify({ language: 'zh-CN' }),
    permissions: { sidebar_settings: false },
  };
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
  await page.addInitScript(
    ({ account, theme }) => {
      localStorage.setItem('user', JSON.stringify(account));
      localStorage.setItem('theme-mode', theme);
      localStorage.setItem('i18nextLng', 'zh-CN');
      localStorage.setItem('default_collapse_sidebar', 'false');
    },
    { account, theme },
  );
  // No test requests, credentials or audit payloads leave this local fixture.
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname;
    const method = request.method();
    requests.push({ url, method, body: request.postDataJSON() });
    let data = [];
    if (endpoint === '/api/user/auth/refresh') {
      data = {
        access_token: 'local-fixture',
        access_expires_at: now + 7200,
        user: account,
        session: { sid: 'local-fixture', current: true },
      };
    } else if (endpoint === '/api/status') {
      data = {
        setup: true,
        system_name: '科研与教学服务平台',
        content_audit_enabled: true,
        HeaderNavModules: JSON.stringify({
          pricing: { enabled: true, requireAuth: true },
        }),
        quota_per_unit: 500000,
        chats: [],
        custom_oauth_providers: [],
      };
    } else if (endpoint === '/api/user/self') {
      data = account;
    } else if (endpoint === '/api/content-audit/policy') {
      if (unavailable) {
        await route.fulfill({
          json: { success: false, message: 'Disabled by administrator' },
        });
        return;
      }
      data = {
        policy: { enabled: true, rules: empty ? [] : [rule] },
        retention_days: 7,
        max_rules: 20,
      };
    } else if (endpoint === '/api/content-audit/test') {
      data = { result: details, text: 'Contact [EMAIL]' };
    } else if (endpoint === '/api/content-audit/records') {
      data = { items: empty ? [] : [record], total: empty ? 0 : 21 };
    } else if (endpoint === '/api/content-audit/records/record-1') {
      data = details;
    } else if (
      endpoint === '/api/notice' ||
      endpoint === '/api/home_page_content'
    ) {
      data = '';
    }
    await route.fulfill({ json: { success: true, data } });
  });
  return { page, context, requests, errors };
}

async function capture(page, name) {
  if (!output) return;
  await page.screenshot({ path: path.join(output, name), fullPage: true });
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(`audit ${theme} ${width} keeps rule editing, records and details inside the viewport`, async () => {
      const { page, context, requests, errors } = await fixture({
        theme,
        width,
      });
      try {
        await page.goto(`${baseURL}/console/content-audit`);
        await page
          .getByRole('textbox', { name: copy('Rule name'), exact: true })
          .waitFor();
        assert.equal(
          await page
            .getByRole('textbox', { name: copy('Rule name'), exact: true })
            .inputValue(),
          rule.name,
        );
        const nameBounds = await page
          .getByRole('textbox', { name: copy('Rule name'), exact: true })
          .boundingBox();
        assert(
          nameBounds.width >= 180 &&
            nameBounds.x >= 0 &&
            nameBounds.x + nameBounds.width <= width,
          'rule fields remain usable at the available width',
        );
        assert.equal(
          await page.locator('.classic-navigation a[href="/pricing"]').count(),
          0,
          'the catalog is not duplicated in the header',
        );
        const surface = await page
          .locator('.classic-audit-panel')
          .evaluate((element) => getComputedStyle(element).backgroundColor);
        assert.notEqual(
          surface,
          'rgba(0, 0, 0, 0)',
          'the editor has a defined theme surface',
        );
        const editorInsets = await page
          .locator('.classic-audit-tabs > .semi-tabs-content')
          .evaluate((element) => {
            const style = getComputedStyle(element);
            return [
              parseFloat(style.paddingLeft),
              parseFloat(style.paddingRight),
            ];
          });
        assert(
          editorInsets.every((padding) => padding >= 16),
          'the audit controls retain space inside the panel despite global tab rules',
        );
        await capture(page, `content-audit-rules-${theme}-${width}.png`);

        await page
          .getByRole('tab', { name: copy('Hit records'), exact: true })
          .click();
        await page.getByText(record.token_name, { exact: true }).waitFor();
        const keyword = page.getByRole('textbox', {
          name: copy('Request ID, key name or model'),
          exact: true,
        });
        await keyword.fill('gpt-4.1');
        // React StrictMode can mount the records tab twice in the local build,
        // so the number of initial unfiltered reads is not a stable contract.
        // The behavior we need to protect is that typing does not issue a
        // keyword query until the explicit Search action is submitted.
        assert.equal(
          requests.filter(
            (request) =>
              request.url.pathname === '/api/content-audit/records' &&
              request.url.searchParams.get('keyword') === 'gpt-4.1',
          ).length,
          0,
          'editing a filter does not run an unbounded live search',
        );
        const filtered = page.waitForResponse((response) => {
          const url = new URL(response.url());
          return (
            url.pathname === '/api/content-audit/records' &&
            url.searchParams.get('keyword') === 'gpt-4.1' &&
            url.searchParams.get('page') === '1'
          );
        });
        await page
          .getByRole('button', { name: copy('Search'), exact: true })
          .click();
        await filtered;
        await capture(page, `content-audit-records-${theme}-${width}.png`);
        await page
          .getByRole('button', { name: copy('Details'), exact: true })
          .click();
        const sheet = page.getByRole('dialog');
        await sheet
          .getByText(details.matches[0].original, { exact: true })
          .waitFor();
        await sheet.evaluate(async (element) => {
          await Promise.all(
            element
              .closest('.semi-sidesheet')
              .getAnimations({ subtree: true })
              .map((animation) => animation.finished),
          );
        });
        const bounds = await sheet.boundingBox();
        assert(
          bounds.x >= 0 && bounds.x + bounds.width <= width + 1,
          'record details fit the viewport',
        );
        assert(await sheet.getByText('[EMAIL]', { exact: true }).isVisible());
        await capture(page, `content-audit-details-${theme}-${width}.png`);
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
          true,
          'tables and long details scroll within their own surface',
        );
        assert.deepEqual(
          requests.filter(
            (request) =>
              ['PUT', 'POST', 'DELETE'].includes(request.method) &&
              request.url.pathname.startsWith('/api/content-audit'),
          ),
          [],
          'reading and searching never mutates audit rules or records',
        );
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    });
  }
}

test('audit rule edits and synthetic tests preserve the saved policy contract', async () => {
  const { page, context, requests, errors } = await fixture();
  try {
    await page.goto(`${baseURL}/console/content-audit`);
    const name = page.getByRole('textbox', {
      name: copy('Rule name'),
      exact: true,
    });
    await name.fill('隐私保护 · 邮件脱敏');
    await page
      .getByRole('textbox', { name: copy('Test text'), exact: true })
      .fill('Contact research@example.invalid');
    const tested = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/content-audit/test',
    );
    await page
      .getByRole('button', { name: copy('Test rules'), exact: true })
      .click();
    await tested;
    await page.getByText('Contact [EMAIL]', { exact: true }).waitFor();
    const previewRequest = requests.find(
      (request) => request.url.pathname === '/api/content-audit/test',
    );
    assert.deepEqual(previewRequest.body, {
      policy: {
        enabled: true,
        rules: [{ ...rule, name: '隐私保护 · 邮件脱敏' }],
      },
      text: 'Contact research@example.invalid',
    });
    assert.equal(
      requests.filter((request) => request.method === 'PUT').length,
      0,
      'preview does not save the policy',
    );
    const saved = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/content-audit/policy' &&
        response.request().method() === 'PUT',
    );
    await page
      .getByRole('button', { name: copy('Save rules'), exact: true })
      .click();
    await saved;
    assert.deepEqual(
      requests.find((request) => request.method === 'PUT').body,
      { enabled: true, rules: [{ ...rule, name: '隐私保护 · 邮件脱敏' }] },
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('empty audit records retain search and rule creation controls', async () => {
  const { page, context, errors } = await fixture({
    empty: true,
    width: 390,
    theme: 'dark',
  });
  try {
    await page.goto(`${baseURL}/console/content-audit`);
    await page
      .getByRole('button', { name: copy('Add rule'), exact: true })
      .click();
    await page
      .getByRole('textbox', { name: copy('Rule name'), exact: true })
      .waitFor();
    await page
      .getByRole('tab', { name: copy('Hit records'), exact: true })
      .click();
    await page.getByText(copy('No audit records'), { exact: true }).waitFor();
    assert(
      await page
        .getByRole('button', { name: copy('Search'), exact: true })
        .isVisible(),
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('unavailable audit policy keeps the page title and explains the unavailable state', async () => {
  const { page, context, errors } = await fixture({ unavailable: true });
  try {
    await page.goto(`${baseURL}/console/content-audit`);
    await page
      .getByRole('heading', { name: copy('Content audit'), exact: true })
      .waitFor();
    await page
      .getByRole('status')
      .filter({
        hasText: copy(
          'Content audit is unavailable or disabled by the administrator.',
        ),
      })
      .waitFor();
    assert.equal(
      await page
        .getByRole('button', { name: copy('Save rules'), exact: true })
        .count(),
      0,
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
