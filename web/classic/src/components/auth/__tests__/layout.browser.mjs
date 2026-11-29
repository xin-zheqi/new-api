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

const { chromium } = createRequire(import.meta.url)(
  process.env.NEWAPI_PLAYWRIGHT_MODULE || 'playwright',
);
const baseURL = process.env.NEWAPI_TEST_URL || 'http://127.0.0.1:35127';
assert(
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseURL).hostname),
  'Authentication UI tests must use a local frontend',
);
const screenshots = process.env.NEWAPI_SCREENSHOT_DIR;
let browser;

before(async () => {
  browser = await chromium.launch({ headless: true });
  if (screenshots) await mkdir(screenshots, { recursive: true });
});
after(async () => browser?.close());

async function createFixture({
  width = 1440,
  theme = 'light',
  status = {},
  requireTwoFA = false,
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  const requests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((theme) => {
    localStorage.setItem('theme-mode', theme);
    localStorage.setItem('i18nextLng', 'zh');
  }, theme);
  // Unexpected APIs are mocked too; no credentials or test traffic reach a real service.
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/__auth-test/logo.svg') {
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="6" fill="#174a7e"/><path d="M9 27V13L20 20 31 13V27" fill="none" stroke="white" stroke-width="3"/></svg>',
      });
    }
    if (!url.pathname.startsWith('/api/')) {
      return url.origin === new URL(baseURL).origin
        ? route.continue()
        : route.abort();
    }
    requests.push({
      endpoint: url.pathname,
      method: request.method(),
      body: request.postData() ? request.postDataJSON() : null,
    });
    if (url.pathname === '/api/user/auth/refresh') {
      return route.fulfill({
        status: 401,
        json: { success: false, message: 'Not authenticated' },
      });
    }
    if (url.pathname === '/api/status') {
      return route.fulfill({
        json: {
          success: true,
          data: {
            setup: true,
            system_name: '科研服务平台',
            logo: '/__auth-test/logo.svg',
            chats: [],
            footer_html: '',
            api_info: [],
            announcements: [],
            faq: [],
            quota_per_unit: 500000,
            ...status,
          },
        },
      });
    }
    if (url.pathname === '/api/user/login') {
      return route.fulfill({
        json: requireTwoFA
          ? {
              success: true,
              data: { require_2fa: true, flow_token: 'local-auth-flow' },
            }
          : { success: false, message: '测试账号或密码不正确' },
      });
    }
    if (url.pathname === '/api/user/login/2fa')
      return route.fulfill({
        json: { success: false, message: '测试验证码不正确' },
      });
    if (url.pathname === '/api/user/register')
      return route.fulfill({
        json: { success: false, message: '测试注册验证完成' },
      });
    return route.fulfill({ json: { success: true, data: '' } });
  });
  return { page, context, errors, requests };
}

async function capture(page, filename) {
  if (!screenshots) return;
  await page.waitForFunction(() => {
    const header = document.querySelector('.classic-header');
    const images = document.querySelectorAll(
      '.classic-header img, .classic-auth-card img',
    );
    return (
      header &&
      !header.querySelector('.semi-skeleton') &&
      Array.from(images).every(
        (image) => image.complete && image.naturalWidth > 0,
      )
    );
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    document.activeElement?.blur();
  });
  await page.screenshot({
    path: path.join(screenshots, filename),
    fullPage: true,
  });
}

for (const theme of ['light', 'dark']) {
  for (const width of [1440, 390]) {
    test(
      'authentication forms in ' +
        theme +
        ' at ' +
        width +
        'px align controls and remain usable',
      async () => {
        const { page, context, errors } = await createFixture({ width, theme });
        try {
          for (const [route, title] of [
            ['/login', /登\s*录/],
            ['/register', /注\s*册/],
          ]) {
            await page.goto(baseURL + route);
            const card = page.locator('.classic-auth-card');
            await card
              .getByRole('heading', { level: 1, name: title })
              .waitFor();
            await card
              .getByRole('heading', { level: 2, name: '科研服务平台' })
              .waitFor();
            await page.evaluate(() => document.fonts.ready);
            const layout = await card.evaluate((element) => {
              const rect = element.getBoundingClientRect();
              const controls = Array.from(
                element.querySelectorAll('.semi-input-wrapper'),
              ).map((control) => {
                const { left, width } = control.getBoundingClientRect();
                return { left, width };
              });
              return {
                left: rect.left,
                right: rect.right,
                top: rect.top,
                controls,
                overflowing: document.documentElement.scrollWidth > innerWidth,
              };
            });
            assert(layout.left >= 12 && layout.right <= width - 12);
            assert(layout.top >= 64, 'form clears fixed navigation');
            assert.equal(layout.overflowing, false);
            assert(layout.controls.length >= 2);
            assert(
              layout.controls.every(
                (control) =>
                  control.left === layout.controls[0].left &&
                  control.width === layout.controls[0].width,
              ),
              'credential fields share their left and right edges',
            );
            const submit = card.locator('button[type="submit"]');
            await submit.scrollIntoViewIfNeeded();
            const initial = await submit.boundingBox();
            await submit.hover();
            assert.deepEqual(await submit.boundingBox(), initial);
            await submit.focus();
            assert.deepEqual(await submit.boundingBox(), initial);
            assert(await submit.isVisible());
            await page.evaluate(() => window.scrollTo(0, 0));
            await capture(
              page,
              'auth-' + route.slice(1) + '-' + theme + '-' + width + '.png',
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

test('password login submits entered credentials and retains recovery after rejection', async () => {
  const { page, context, errors, requests } = await createFixture();
  try {
    await page.goto(baseURL + '/login');
    await page
      .getByPlaceholder('请输入您的用户名或邮箱地址')
      .fill('local-user');
    const password = page.getByPlaceholder('请输入您的密码');
    await password.fill('local-password');
    assert.equal(await password.getAttribute('type'), 'password');
    await page.locator('.classic-auth-card button[type="submit"]').click();
    await page
      .getByText('错误：测试账号或密码不正确', { exact: true })
      .waitFor();
    const login = requests.filter(
      (request) => request.endpoint === '/api/user/login',
    );
    assert.equal(login.length, 1);
    assert.deepEqual(login[0].body, {
      username: 'local-user',
      password: 'local-password',
    });
    await page.getByRole('button', { name: '忘记密码？', exact: true }).click();
    await page.waitForURL(baseURL + '/reset');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('two factor login preserves its flow token and returns to editable login', async () => {
  const { page, context, errors, requests } = await createFixture({
    requireTwoFA: true,
  });
  try {
    await page.goto(baseURL + '/login');
    await page
      .getByPlaceholder('请输入您的用户名或邮箱地址')
      .fill('local-user');
    await page.getByPlaceholder('请输入您的密码').fill('local-password');
    await page.locator('.classic-auth-card button[type="submit"]').click();
    await page.getByPlaceholder('请输入6位验证码').fill('123456');
    await page.getByRole('button', { name: '验证并登录', exact: true }).click();
    await page.getByText('错误：测试验证码不正确', { exact: true }).waitFor();
    const verification = requests.filter(
      (request) => request.endpoint === '/api/user/login/2fa',
    );
    assert.equal(verification.length, 1);
    assert.deepEqual(verification[0].body, {
      code: '123456',
      flow_token: 'local-auth-flow',
    });
    await page.getByRole('button', { name: '返回登录', exact: true }).click();
    await page.getByPlaceholder('请输入6位验证码').waitFor({ state: 'hidden' });
    await page.getByPlaceholder('请输入您的密码').fill('replacement-password');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('registration retains agreement gating, password confirmation and email verification', async () => {
  const { page, context, errors, requests } = await createFixture({
    width: 390,
    status: {
      email_verification: true,
      user_agreement_enabled: true,
      privacy_policy_enabled: true,
    },
  });
  try {
    await page.goto(baseURL + '/register');
    const card = page.locator('.classic-auth-card');
    const submit = card.locator('button[type="submit"]');
    await page.getByPlaceholder('输入邮箱地址').waitFor();
    assert(await submit.isDisabled());
    await card.getByRole('checkbox').focus();
    await page.keyboard.press('Space');
    assert(await submit.isEnabled());
    await page
      .getByPlaceholder('请输入用户名', { exact: true })
      .fill('local-user');
    await page
      .getByPlaceholder('输入密码，最短 8 位，最长 20 位')
      .fill('local-password');
    await page
      .getByPlaceholder('确认密码', { exact: true })
      .fill('different-password');
    await submit.click();
    await page.getByText(/两次输入的密码不一致/).waitFor();
    assert.equal(
      requests.filter((request) => request.endpoint === '/api/user/register')
        .length,
      0,
    );
    await page.getByPlaceholder('输入邮箱地址').fill('user@example.invalid');
    await page.getByRole('button', { name: '获取验证码', exact: true }).click();
    await page.getByRole('button', { name: /重新发送/ }).waitFor();
    assert(await page.getByRole('button', { name: /重新发送/ }).isDisabled());
    await page.getByPlaceholder('输入验证码', { exact: true }).fill('654321');
    await page
      .getByPlaceholder('确认密码', { exact: true })
      .fill('local-password');
    await submit.click();
    await page.getByText('错误：测试注册验证完成', { exact: true }).waitFor();
    const registration = requests.filter(
      (request) => request.endpoint === '/api/user/register',
    );
    assert.equal(registration.length, 1);
    assert.equal(registration[0].body.email, 'user@example.invalid');
    assert.equal(registration[0].body.verification_code, '654321');
    await capture(page, 'auth-register-email-verification-390.png');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('OAuth switches retain long configured branding without horizontal overflow', async () => {
  const systemName = '某某大学先进计算与交叉学科研究公共服务平台';
  const { page, context, errors, requests } = await createFixture({
    width: 390,
    theme: 'dark',
    status: { system_name: systemName, github_oauth: true },
  });
  try {
    await page.goto(baseURL + '/login');
    const card = page.locator('.classic-auth-card');
    await card.getByRole('heading', { level: 2, name: systemName }).waitFor();
    await card.getByRole('button', { name: /使用 GitHub 继续/ }).waitFor();
    await card.getByRole('button', { name: /使用 邮箱或用户名 登录/ }).click();
    await page.getByPlaceholder('请输入您的密码').waitFor();
    await card
      .getByRole('button', { name: '其他登录选项', exact: true })
      .click();
    await card.getByRole('button', { name: /使用 GitHub 继续/ }).waitFor();
    assert.equal(
      await card.getByAltText(systemName).getAttribute('src'),
      '/__auth-test/logo.svg',
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await capture(page, 'auth-oauth-long-brand-dark-390.png');
    await card.getByRole('link', { name: '注册', exact: true }).click();
    await page.waitForURL(baseURL + '/register');
    await card.getByRole('button', { name: /使用 用户名 注册/ }).click();
    await page.getByPlaceholder('确认密码', { exact: true }).waitFor();
    await card
      .getByRole('button', { name: '其他注册选项', exact: true })
      .click();
    await card.getByRole('button', { name: /使用 GitHub 继续/ }).waitFor();
    assert.equal(
      requests.filter(
        (request) =>
          request.method === 'POST' &&
          request.endpoint !== '/api/user/auth/refresh',
      ).length,
      0,
    );
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
