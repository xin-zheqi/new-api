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
import { API } from '../../../helpers/api';
import TicketCenter from '../index';

beforeAll(() =>
  i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } }),
);
let mobile;
let ticket;
const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  mobile = true;
  vi.stubGlobal('matchMedia', () => ({
    matches: mobile,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  ticket = {
    id: 12,
    title: 'Research access issue',
    status: 'waiting_user',
    message_count: 1,
    messages: [
      {
        id: 1,
        sender_role: 'admin',
        content: 'Please confirm the model name.',
      },
    ],
  };
  vi.spyOn(API, 'get').mockImplementation(async (url, config) => ({
    data: {
      success: true,
      data:
        url === '/api/ticket/self'
          ? {
              items: [ticket],
              total: 1,
              page: config.params.p,
              page_size: config.params.page_size,
              active_ticket_id: ticket.id,
            }
          : ticket,
    },
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.matchMedia = originalMatchMedia;
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
});

test('on mobile, selecting a ticket opens its thread and returning preserves the reply draft and selected item', async () => {
  const user = userEvent.setup();
  render(<TicketCenter />);
  const item = await screen.findByRole('button', {
    name: /Research access issue/,
  });
  expect(
    screen.queryByRole('textbox', { name: '回复工单' }),
  ).not.toBeInTheDocument();
  await user.click(item);
  const reply = await screen.findByRole('textbox', { name: '回复工单' });
  expect(
    screen.queryByRole('button', { name: /Research access issue/ }),
  ).not.toBeInTheDocument();
  await user.type(reply, 'Draft model details');
  await user.click(screen.getByRole('button', { name: 'Back to ticket list' }));
  const selected = screen.getByRole('button', {
    name: /Research access issue/,
  });
  expect(selected).toHaveAttribute('aria-pressed', 'true');
  expect(selected).toHaveFocus();
  await user.click(selected);
  expect(screen.getByRole('textbox', { name: '回复工单' })).toHaveValue(
    'Draft model details',
  );
});

test('reply submission prevents leaving the mobile thread and retains the draft when the server rejects it', async () => {
  let finishReply;
  vi.spyOn(API, 'post').mockImplementation(
    () =>
      new Promise((resolve) => {
        finishReply = resolve;
      }),
  );
  const user = userEvent.setup();
  render(<TicketCenter />);
  await user.click(
    await screen.findByRole('button', { name: /Research access issue/ }),
  );
  await user.type(
    await screen.findByRole('textbox', { name: '回复工单' }),
    'Details for support',
  );
  await user.click(screen.getByRole('button', { name: '发送回复' }));
  expect(
    screen.getByRole('button', { name: 'Back to ticket list' }),
  ).toBeDisabled();
  await act(async () =>
    finishReply({ data: { success: false, code: 'unknown' } }),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Back to ticket list' }),
    ).toBeEnabled(),
  );
  expect(screen.getByRole('textbox', { name: '回复工单' })).toHaveValue(
    'Details for support',
  );
});

test('desktop keeps the ticket list and thread visible together', async () => {
  mobile = false;
  render(<TicketCenter />);
  expect(
    await screen.findByRole('button', { name: /Research access issue/ }),
  ).toBeVisible();
  expect(
    await screen.findByRole('textbox', { name: '回复工单' }),
  ).toBeVisible();
  expect(
    screen.queryByRole('button', { name: 'Back to ticket list' }),
  ).not.toBeInTheDocument();
});

test('an empty desktop inbox hides unused details and offers one available create action', async () => {
  mobile = false;
  API.get.mockResolvedValue({
    data: {
      success: true,
      data: { items: [], total: 0, active_ticket_id: 0 },
    },
  });
  render(<TicketCenter />);
  expect(await screen.findByText('暂无工单记录')).toBeVisible();
  expect(screen.getByText('请选择一条工单查看详情')).not.toBeVisible();
  const createActions = screen.getAllByRole('button', { name: '创建工单' });
  expect(createActions).toHaveLength(1);
  expect(createActions[0]).toBeEnabled();
  expect(
    screen.queryByRole('textbox', { name: '回复工单' }),
  ).not.toBeInTheDocument();
});

test('initial list loading keeps creation disabled and does not announce an empty inbox', async () => {
  let completeList;
  API.get.mockImplementation(
    () => new Promise((resolve) => (completeList = resolve)),
  );
  render(<TicketCenter />);
  expect(screen.getByRole('button', { name: '创建工单' })).toBeDisabled();
  expect(screen.queryByText('暂无工单记录')).not.toBeInTheDocument();
  await act(async () =>
    completeList({
      data: {
        success: true,
        data: { items: [], total: 0, active_ticket_id: 0 },
      },
    }),
  );
  expect(await screen.findByText('暂无工单记录')).toBeVisible();
  expect(screen.getByRole('button', { name: '创建工单' })).toBeEnabled();
});

test('a failed list request blocks creation until refreshing successfully recovers the inbox', async () => {
  API.get.mockResolvedValueOnce({ data: { success: false, code: 'unknown' } });
  const user = userEvent.setup();
  render(<TicketCenter />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '刷新列表' })).toBeEnabled(),
  );
  expect(screen.getByRole('button', { name: '创建工单' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: '创建工单' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  API.get.mockResolvedValue({
    data: {
      success: true,
      data: { items: [], total: 0, active_ticket_id: 0 },
    },
  });
  await user.click(screen.getByRole('button', { name: '刷新列表' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '创建工单' })).toBeEnabled(),
  );
  expect(await screen.findByText('暂无工单记录')).toBeVisible();
});

test('on mobile, cancelling the first ticket keeps the empty inbox and clears the abandoned form', async () => {
  API.get.mockResolvedValue({
    data: {
      success: true,
      data: {
        items: [],
        total: 0,
        page: 1,
        page_size: 10,
        active_ticket_id: 0,
      },
    },
  });
  const submit = vi.spyOn(API, 'post');
  const user = userEvent.setup();
  render(<TicketCenter />);
  await screen.findByText('暂无工单记录');
  await user.click(screen.getByRole('button', { name: '创建工单' }));
  const dialogElement = screen.getByRole('dialog');
  const dialog = within(dialogElement);
  expect(dialog.getByRole('button', { name: '提交工单' })).toBeDisabled();
  await user.type(
    dialog.getByRole('textbox', { name: '问题标题' }),
    'Access issue',
  );
  await user.type(
    dialog.getByRole('textbox', { name: '问题详情' }),
    'Please check the project access settings.',
  );
  expect(dialog.getByRole('button', { name: '提交工单' })).toBeEnabled();
  await user.click(dialog.getByRole('button', { name: '取消' }));
  // jsdom does not run CSS animations; React may bind the WebKit event name.
  fireEvent.animationEnd(dialogElement);
  fireEvent(dialogElement, new Event('webkitAnimationEnd', { bubbles: true }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  expect(screen.getByText('暂无工单记录')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '创建工单' }));
  expect(screen.getByRole('textbox', { name: '问题标题' })).toHaveValue('');
  expect(screen.getByRole('textbox', { name: '问题详情' })).toHaveValue('');
  expect(submit).not.toHaveBeenCalled();
});

test('returning from a mobile thread preserves the current history page', async () => {
  const olderTicket = { ...ticket, id: 25, title: 'Earlier billing question' };
  API.get.mockImplementation(async (url, config) => {
    if (url === '/api/ticket/self') {
      const page = config.params.p;
      return {
        data: {
          success: true,
          data: {
            items: [page === 2 ? olderTicket : ticket],
            total: 11,
            page,
            page_size: 10,
            active_ticket_id: ticket.id,
          },
        },
      };
    }
    return {
      data: {
        success: true,
        data: url === '/api/ticket/25' ? olderTicket : ticket,
      },
    };
  });
  const user = userEvent.setup();
  render(<TicketCenter />);
  await screen.findByRole('button', { name: /Research access issue/ });
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await user.click(
    await screen.findByRole('button', { name: /Earlier billing question/ }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Earlier billing question' }),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Back to ticket list' }));
  expect(
    screen.getByRole('button', { name: /Earlier billing question/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute(
    'aria-disabled',
    'false',
  );
});
