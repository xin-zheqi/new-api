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
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { Modal } from '@douyinfe/semi-ui';
import { API } from '../../../helpers/api';
import UserInvoiceCenter from '../UserInvoiceCenter';

beforeAll(() =>
  i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { translation: {} } },
  }),
);

let invoiceData;
const originalRangeRect = Range.prototype.getBoundingClientRect;
beforeEach(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  localStorage.setItem('user', JSON.stringify({ id: 7, role: 1 }));
  invoiceData = {
    application_open: true,
    identity_eligible: true,
    application_effective_day: 25,
    lookback_days: 30,
    monthly_limit: 2,
    remaining_applications: 2,
    subscriptions: [
      {
        id: 11,
        plan_title: 'Research plan',
        paid_currency: 'CNY',
        paid_amount_micros: 100000000,
      },
      {
        id: 12,
        plan_title: 'USD plan',
        paid_currency: 'USD',
        paid_amount_micros: 20000000,
      },
    ],
    applications: [
      {
        id: 30,
        invoice_title: 'Previous invoice',
        status: 'pending',
        currency: 'CNY',
        total_amount_micros: 100000000,
      },
    ],
    applications_total: 1,
    page: 1,
    size: 10,
  };
  vi.spyOn(API, 'get').mockImplementation(async () => ({
    data: { success: true, data: invoiceData },
  }));
});
afterEach(async () => {
  await act(async () => Modal.destroyAll());
  // jsdom has no CSS animations; deliver the browser's completion event.
  await act(async () => {
    screen.queryAllByRole('dialog', { hidden: true }).forEach((dialog) => {
      fireEvent.animationEnd(dialog.parentElement);
      fireEvent(
        dialog.parentElement,
        new Event('webkitAnimationEnd', { bubbles: true }),
      );
    });
  });
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
  if (originalRangeRect)
    Range.prototype.getBoundingClientRect = originalRangeRect;
  else delete Range.prototype.getBoundingClientRect;
});

test('invoice history is the entry view and returning to it preserves the application draft and selected currency', async () => {
  const user = userEvent.setup();
  render(<UserInvoiceCenter />);
  expect(await screen.findByText('Previous invoice')).toBeVisible();
  expect(
    screen.queryByRole('textbox', { name: 'Invoice title' }),
  ).not.toBeInTheDocument();
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Invoice title' }),
    'Research Institute',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Taxpayer ID' }),
    'abc123',
  );
  await user.click(
    within(screen.getByRole('row', { name: /Research plan/ })).getByRole(
      'checkbox',
    ),
  );
  expect(
    within(screen.getByRole('row', { name: /USD plan/ })).getByRole('checkbox'),
  ).toBeDisabled();

  await user.click(
    screen.getByRole('button', { name: 'Back to invoice history' }),
  );
  expect(screen.getByText('Previous invoice')).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  expect(screen.getByRole('textbox', { name: 'Invoice title' })).toHaveValue(
    'Research Institute',
  );
  expect(screen.getByRole('textbox', { name: 'Taxpayer ID' })).toHaveValue(
    'ABC123',
  );
  expect(
    within(screen.getByRole('row', { name: /Research plan/ })).getByRole(
      'checkbox',
    ),
  ).toBeChecked();
  expect(
    within(screen.getByRole('row', { name: /USD plan/ })).getByRole('checkbox'),
  ).toBeDisabled();
});

test.each([
  [
    { identity_eligible: false },
    'Invoice center is only available for university or enterprise users.',
  ],
  [
    { application_open: false },
    'Invoice applications are accepted only on day 25 of each month.',
  ],
  [
    { remaining_applications: 0 },
    "You have reached this month's invoice application limit.",
  ],
])(
  'invoice application retains eligibility restrictions for %j',
  async (changes, message) => {
    Object.assign(invoiceData, changes);
    const user = userEvent.setup();
    render(<UserInvoiceCenter />);
    await screen.findByText('Previous invoice');
    await user.click(
      screen.getByRole('button', { name: 'New invoice application' }),
    );
    expect(screen.getByText(message)).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Apply for invoice' }),
    ).toBeDisabled();
  },
);

test('a confirmed successful invoice application returns to refreshed history', async () => {
  const user = userEvent.setup();
  const submit = vi.spyOn(API, 'post').mockImplementation(async () => {
    invoiceData.applications = [
      {
        id: 31,
        invoice_title: 'New institute invoice',
        status: 'pending',
        currency: 'CNY',
        total_amount_micros: 100000000,
      },
    ];
    return { data: { success: true } };
  });
  render(<UserInvoiceCenter />);
  await screen.findByText('Previous invoice');
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Invoice title' }),
    'New institute invoice',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Taxpayer ID' }),
    'ABC123',
  );
  await user.click(
    within(screen.getByRole('row', { name: /Research plan/ })).getByRole(
      'checkbox',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Apply for invoice' }));
  const confirmation = await screen.findByRole('dialog');
  expect(submit).not.toHaveBeenCalled();
  expect(within(confirmation).getByText('ABC123')).toBeVisible();
  await user.click(
    within(confirmation).getByRole('button', { name: 'confirm' }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole('textbox', { name: 'Invoice title' }),
    ).not.toBeInTheDocument(),
  );
  expect(
    await within(
      screen.getByRole('region', { name: 'Application history' }),
    ).findByText('New institute invoice'),
  ).toBeVisible();
  expect(submit).toHaveBeenCalledWith(
    '/api/user/invoice/apply',
    expect.objectContaining({
      invoice_title: 'New institute invoice',
      taxpayer_id: 'ABC123',
      subscription_ids: [11],
    }),
    { skipErrorHandler: true },
  );
});

test('an application rejected by the server keeps the form and selected item available to correct', async () => {
  const user = userEvent.setup();
  vi.spyOn(API, 'post').mockResolvedValue({
    data: { success: false, message: 'Please check your invoice details' },
  });
  render(<UserInvoiceCenter />);
  await screen.findByText('Previous invoice');
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Invoice title' }),
    'Research Institute',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Taxpayer ID' }),
    'ABC123',
  );
  await user.click(
    within(screen.getByRole('row', { name: /Research plan/ })).getByRole(
      'checkbox',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Apply for invoice' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'confirm',
    }),
  );
  expect(screen.getByRole('textbox', { name: 'Invoice title' })).toHaveValue(
    'Research Institute',
  );
  expect(
    within(screen.getByRole('row', { name: /Research plan/ })).getByRole(
      'checkbox',
    ),
  ).toBeChecked();
});

test('empty history can open an application without eligible purchases but cannot submit it', async () => {
  invoiceData.applications = [];
  invoiceData.applications_total = 0;
  invoiceData.subscriptions = [];
  const user = userEvent.setup();
  render(<UserInvoiceCenter />);
  expect(await screen.findByText('No invoice applications')).toBeVisible();
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'New invoice application' }),
    ).toBeEnabled(),
  );
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  expect(screen.getByText('No eligible subscriptions')).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Apply for invoice' }),
  ).toBeDisabled();
});

test('history keeps application details and completed PDF download available', async () => {
  invoiceData.applications[0] = {
    ...invoiceData.applications[0],
    status: 'completed',
    pdf_name: 'invoice.pdf',
    taxpayer_id: 'TAX456',
    remark: 'Research purchase',
  };
  const user = userEvent.setup();
  const createObjectURL = vi.fn(() => 'blob:test-invoice');
  const revokeObjectURL = vi.fn();
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {});
  API.get.mockImplementation(async (url) =>
    url.endsWith('/download')
      ? { data: new Blob(['pdf'], { type: 'application/pdf' }) }
      : { data: { success: true, data: invoiceData } },
  );
  try {
    render(<UserInvoiceCenter />);
    await screen.findByText('Previous invoice');
    const details = screen.getByRole('button', { name: 'View details' });
    expect(details).toHaveAttribute('aria-expanded', 'false');
    await user.click(details);
    expect(await screen.findByText('TAX456')).toBeVisible();
    expect(screen.getByText('Research purchase')).toBeVisible();
    expect(details).toHaveAttribute('aria-expanded', 'true');
    await user.click(details);
    expect(screen.queryByText('TAX456')).not.toBeInTheDocument();
    expect(details).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'Download PDF' }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(API.get).toHaveBeenCalledWith(
      '/api/user/invoice/30/download',
      expect.objectContaining({
        responseType: 'blob',
        headers: { 'New-Api-User': '7' },
      }),
    );
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test-invoice');
  } finally {
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

test('invoice policy shows the effective monthly application date with its unit', async () => {
  invoiceData.application_effective_day = 29;
  render(<UserInvoiceCenter />);
  expect(await screen.findByText('Day 29 of each month')).toBeVisible();
});

test('pending applications expose details without offering an unavailable PDF', async () => {
  invoiceData.applications[0].taxpayer_id = 'PENDING789';
  const user = userEvent.setup();
  render(<UserInvoiceCenter />);
  await screen.findByText('Previous invoice');
  await user.click(screen.getByRole('button', { name: 'View details' }));
  expect(await screen.findByText('PENDING789')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Download PDF' }),
  ).not.toBeInTheDocument();
});

test('mobile purchases retain currency restrictions and separate redemption IDs in the confirmed payload', async () => {
  vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
    media,
    matches: media.includes('max-width'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  invoiceData.subscriptions.push({
    id: -88,
    redemption_id: 88,
    item_type: 'redemption_recharge',
    paid_currency: 'CNY',
    paid_amount_micros: 50000000,
  });
  const submit = vi.spyOn(API, 'post').mockResolvedValue({
    data: { success: true },
  });
  const user = userEvent.setup();
  render(<UserInvoiceCenter />);
  await screen.findByRole('heading', { name: 'Previous invoice' });
  await user.click(
    screen.getByRole('button', { name: 'New invoice application' }),
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Invoice title' }),
    'Research Institute',
  );
  await user.type(
    screen.getByRole('textbox', { name: 'Taxpayer ID' }),
    'abc123',
  );
  await user.click(screen.getByRole('checkbox', { name: /Research plan/ }));
  expect(screen.getByRole('checkbox', { name: /USD plan/ })).toBeDisabled();
  await user.click(
    screen.getByRole('checkbox', { name: /Redemption code balance recharge/ }),
  );
  await user.click(screen.getByRole('button', { name: 'Apply for invoice' }));
  const confirmation = await screen.findByRole('dialog');
  expect(within(confirmation).getByText(/150\.00/)).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  await user.click(
    within(confirmation).getByRole('button', { name: 'confirm' }),
  );
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      '/api/user/invoice/apply',
      expect.objectContaining({
        invoice_title: 'Research Institute',
        taxpayer_id: 'ABC123',
        subscription_ids: [11],
        redemption_ids: [88],
      }),
      { skipErrorHandler: true },
    ),
  );
});
