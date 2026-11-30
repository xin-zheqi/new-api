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

import { useCallback, useEffect, useState } from 'react';
import { API } from '../../helpers/api';

const EMPTY_MODULE = { data: null, loading: false, error: null };

// Kept local to the workbench: no background polling or global data cache.
export function useWorkspaceSummary({
  userId,
  enabled = true,
  showTokens = false,
  showSubscriptions = false,
  showTicket = false,
}) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({
    userId,
    tokens: EMPTY_MODULE,
    subscriptions: EMPTY_MODULE,
    ticket: EMPTY_MODULE,
  });
  const canLoad = enabled && Number(userId) > 0;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const modules = {
      tokens: canLoad && showTokens,
      subscriptions: canLoad && showSubscriptions,
      ticket: canLoad && showTicket,
    };
    setState((previous) => ({
      userId,
      ...Object.fromEntries(
        Object.entries(modules).map(([name, visible]) => [
          name,
          visible
            ? {
                data: previous.userId === userId ? previous[name].data : null,
                loading: true,
                error: null,
              }
            : EMPTY_MODULE,
        ]),
      ),
    }));

    const config = {
      signal: controller.signal,
      timeout: 15000,
      skipErrorHandler: true,
      // The shared GET deduper does not distinguish AbortSignals. Each refresh
      // owns its requests so aborting an old run cannot cancel or reuse a new one.
      disableDuplicate: true,
    };

    if (modules.tokens) {
      // Keep the console summary bounded while using the available panel
      // height to show a little more of the user's tokens. The full
      // list remains available from the management link.
      API.get('/api/token/', { ...config, params: { p: 1, size: 5 } })
        .then((response) => {
          const data = response.data?.data;
          if (
            response.data?.success !== true ||
            !Number.isInteger(data?.total) ||
            data.total < 0 ||
            !Array.isArray(data.items)
          ) {
            throw new Error('Invalid workspace token response');
          }
          if (controller.signal.aborted) return;
          setState((previous) => ({
            ...previous,
            tokens: {
              data: { total: data.total, items: data.items.slice(0, 5) },
              loading: false,
              error: null,
            },
          }));
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState((previous) => ({
            ...previous,
            tokens: { ...previous.tokens, loading: false, error },
          }));
        });
    }

    if (modules.subscriptions || modules.ticket) {
      API.get('/api/user/self/workspace', config)
        .then((response) => {
          if (response.data?.success !== true || !response.data.data) {
            throw new Error('Invalid workspace summary response');
          }
          if (controller.signal.aborted) return;
          const { subscriptions, ticket } = response.data.data;
          setState((previous) => {
            const next = { ...previous };
            if (modules.subscriptions) {
              const valid =
                Number.isInteger(subscriptions?.total) &&
                subscriptions.total >= 0 &&
                Array.isArray(subscriptions.items);
              next.subscriptions = valid
                ? {
                    data: {
                      total: subscriptions.total,
                      items: subscriptions.items.slice(0, 3),
                    },
                    loading: false,
                    error: null,
                  }
                : {
                    ...previous.subscriptions,
                    loading: false,
                    error: new Error('Invalid workspace subscriptions'),
                  };
            }
            if (modules.ticket) {
              const valid =
                ticket === null ||
                (Number.isInteger(ticket?.id) &&
                  ticket.id > 0 &&
                  typeof ticket.title === 'string' &&
                  typeof ticket.status === 'string');
              next.ticket = valid
                ? { data: ticket, loading: false, error: null }
                : {
                    ...previous.ticket,
                    loading: false,
                    error: new Error('Invalid workspace ticket'),
                  };
            }
            return next;
          });
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          setState((previous) => ({
            ...previous,
            ...(modules.subscriptions && {
              subscriptions: {
                ...previous.subscriptions,
                loading: false,
                error,
              },
            }),
            ...(modules.ticket && {
              ticket: { ...previous.ticket, loading: false, error },
            }),
          }));
        });
    }

    return () => controller.abort();
  }, [userId, canLoad, showTokens, showSubscriptions, showTicket, revision]);

  // Mask before effects run: a new account or hidden module must never render
  // another account's data, even for the first render after a context change.
  const currentAccount = canLoad && state.userId === userId;
  return {
    tokens: currentAccount && showTokens ? state.tokens : EMPTY_MODULE,
    subscriptions:
      currentAccount && showSubscriptions ? state.subscriptions : EMPTY_MODULE,
    ticket: currentAccount && showTicket ? state.ticket : EMPTY_MODULE,
    refresh,
  };
}
