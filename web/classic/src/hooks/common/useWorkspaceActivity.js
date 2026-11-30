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

import { useCallback, useEffect, useRef, useState } from 'react';
import { API } from '../../helpers/api';

const EMPTY = { data: null, loading: false, error: null };

// A small read model keeps the workbench independent of full log pagination
// and chart queries. It never requests another user's or an admin's statistics.
export function useWorkspaceActivity({
  userId,
  enabled,
  showLogs,
  showUsage,
  usageRange = 'today',
}) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState({
    userId,
    usageRange,
    logs: EMPTY,
    usage: EMPTY,
  });
  const loadedLogs = useRef(null);
  const canLoad = enabled && Number(userId) > 0;
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    // Changing a chart range must not query the unrelated recent-log preview.
    // An unfinished/failed log request is retried because it has no cached result.
    if (!canLoad || !showLogs) loadedLogs.current = null;
    const logsCurrent =
      loadedLogs.current?.userId === userId &&
      loadedLogs.current?.revision === revision;
    const modules = {
      logs: canLoad && showLogs && !logsCurrent,
      usage: canLoad && showUsage,
    };
    setState((previous) => {
      const next = { userId, usageRange, logs: EMPTY, usage: EMPTY };
      for (const [key, requested] of Object.entries(modules)) {
        if (requested) {
          const sameRange =
            key !== 'usage' || previous.usageRange === usageRange;
          next[key] = {
            data:
              previous.userId === userId && sameRange
                ? previous[key].data
                : null,
            loading: true,
            error: null,
          };
        } else if (key === 'logs' && canLoad && showLogs && logsCurrent) {
          next.logs = previous.logs;
        }
      }
      return next;
    });
    if (!modules.logs && !modules.usage) return () => controller.abort();

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const params = {
      logs: Boolean(modules.logs),
      usage: Boolean(modules.usage),
    };
    // Server time supplies the end; a slightly fast client clock must not make
    // the request invalid. The returned range and precision define the bins.
    if (modules.usage) {
      if (usageRange === 'today')
        params.start_timestamp = Math.floor(start.getTime() / 1000);
      else params.range_seconds = Number(usageRange);
    }
    API.get('/api/user/self/workspace/activity', {
      params,
      signal: controller.signal,
      timeout: 15000,
      disableDuplicate: true,
      skipErrorHandler: true,
    })
      .then((response) => {
        const data = response.data?.data;
        if (response.data?.success !== true || !data)
          throw new Error('Invalid workbench activity response');
        if (controller.signal.aborted) return;
        const parsed = {};
        for (const [key, visible] of Object.entries(modules)) {
          if (!visible) continue;
          const value = data[key];
          let valid = false;
          if (key === 'logs') {
            valid =
              Array.isArray(value?.items) &&
              value.items.length <= 5 &&
              value.items.every(
                (item) =>
                  [2, 5].includes(item.type) &&
                  Number.isFinite(item.created_at) &&
                  [
                    item.quota,
                    item.prompt_tokens,
                    item.completion_tokens,
                  ].every(Number.isFinite),
              );
          } else {
            const fineBucketSeconds =
              usageRange === '3600'
                ? 300
                : ['10800', '18000'].includes(usageRange)
                  ? 900
                  : 3600;
            // Older servers and installations without consume logs retain
            // hourly aggregates. A local calendar day may last 25 hours.
            const maxRangeSeconds =
              usageRange === 'today' ? 25 * 3600 : Number(usageRange);
            const bucketSeconds = value?.bucket_seconds;
            const span = value?.end_timestamp - value?.start_timestamp;
            valid =
              value?.enabled === false ||
              (value?.enabled === true &&
                [value.start_timestamp, value.end_timestamp].every(
                  Number.isSafeInteger,
                ) &&
                [value.quota, value.count, value.token_used].every(
                  Number.isFinite,
                ) &&
                value.start_timestamp > 0 &&
                span >= 0 &&
                span <= Math.min(maxRangeSeconds, 30 * 86400) &&
                (bucketSeconds === 3600 ||
                  bucketSeconds === fineBucketSeconds) &&
                value.start_timestamp % bucketSeconds === 0 &&
                value.end_timestamp % bucketSeconds === 0 &&
                Array.isArray(value.hourly) &&
                value.hourly.length <= span / bucketSeconds + 1 &&
                value.hourly.every(
                  (item, index) =>
                    Number.isSafeInteger(item?.created_at) &&
                    item.created_at >= value.start_timestamp &&
                    item.created_at <= value.end_timestamp &&
                    item.created_at % bucketSeconds === 0 &&
                    (index === 0 ||
                      item.created_at > value.hourly[index - 1].created_at) &&
                    [item.quota, item.count, item.token_used].every(
                      Number.isFinite,
                    ),
                ));
          }
          parsed[key] = valid
            ? { data: value, loading: false, error: null }
            : {
                loading: false,
                error: new Error('Invalid workbench activity module'),
              };
          if (key === 'logs' && valid)
            loadedLogs.current = { userId, revision };
        }
        setState((previous) => {
          const next = { ...previous };
          for (const [key, value] of Object.entries(parsed))
            next[key] = { ...previous[key], ...value };
          return next;
        });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          ...previous,
          ...Object.fromEntries(
            Object.entries(modules)
              .filter(([, visible]) => visible)
              .map(([key]) => [
                key,
                { ...previous[key], loading: false, error },
              ]),
          ),
        }));
      });
    return () => controller.abort();
  }, [userId, canLoad, showLogs, showUsage, usageRange, revision]);

  const current = canLoad && state.userId === userId;
  return {
    logs: current && showLogs ? state.logs : EMPTY,
    usage:
      current && showUsage && state.usageRange === usageRange
        ? state.usage
        : EMPTY,
    refresh,
  };
}
