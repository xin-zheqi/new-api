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

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { renderQuota } from '../../helpers/render';
import { ResourceFeedback } from './ResourcePanels';

const RANGES = [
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
];
const METRICS = ['count', 'quota', 'token_used'];
const TIME_TICK_SECONDS = [
  300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400,
];
const DAY_TICK_STEPS = [1, 2, 3, 5, 7, 10, 14];
const TOKEN_UNITS = [
  { size: 1e9, suffix: 'B' },
  { size: 1e6, suffix: 'M' },
  { size: 1e3, suffix: 'K' },
];

export function UsagePreview({
  state,
  onRetry,
  to,
  range = 'today',
  onRangeChange,
}) {
  const { t, i18n } = useTranslation();
  const [visible, setVisible] = useState({
    count: true,
    quota: true,
    token_used: true,
  });
  const [selected, setSelected] = useState(null);
  const trendRef = useRef(null);
  const [chartWidth, setChartWidth] = useState(500);
  const data = state.data?.enabled ? state.data : null;
  const hasData = Boolean(data);
  useEffect(() => {
    const element = trendRef.current;
    if (!hasData || !element || typeof ResizeObserver === 'undefined') return;
    // Keep the chart's text and row height readable at any container width.
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0)
        setChartWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasData]);
  const daily = data && data.end_timestamp - data.start_timestamp > 48 * 3600;
  const bucketSeconds = data?.bucket_seconds ?? 3600;
  const buckets = useMemo(() => {
    if (!data) return [];
    const byTime = new Map(data.hourly.map((item) => [item.created_at, item]));
    const result = [];
    // Short rolling ranges use actual minute aggregates. The historical field
    // name `hourly` is shared with older servers; bucket_seconds defines its
    // resolution. Never interpolate hourly totals into fictitious minute data.
    // Longer ranges combine stored hours by local calendar day.
    for (
      let at = data.start_timestamp;
      at <= Math.min(data.end_timestamp, data.start_timestamp + 30 * 86400);
      at += bucketSeconds
    ) {
      const date = new Date(at * 1000);
      if (daily) date.setHours(0, 0, 0, 0);
      const groupAt = daily ? date.getTime() / 1000 : at;
      if (result.at(-1)?.at !== groupAt)
        result.push({ at: groupAt, count: 0, quota: 0, token_used: 0 });
      const item = byTime.get(at);
      if (item) for (const key of METRICS) result.at(-1)[key] += item[key];
    }
    return result;
  }, [data, daily, bucketSeconds]);
  if (state.data?.enabled === false && !state.error) return null;

  const labels = { count: t('次数'), quota: t('消费'), token_used: 'Token' };
  const shown = METRICS.filter((key) => visible[key]);
  const activeIndex = Math.min(
    selected ?? buckets.length - 1,
    buckets.length - 1,
  );
  const active = buckets[activeIndex];
  const format = (key, value, compact = false) => {
    if (key === 'quota') return renderQuota(value, compact ? 2 : 4);
    // Token units stay K/M/B in every locale, including chart scales.
    if (key === 'token_used') {
      let unitIndex = TOKEN_UNITS.findIndex(({ size }) => value >= size);
      if (unitIndex === -1) return value.toLocaleString(i18n.language);
      // Promote rounded values such as 999,999,999 instead of showing 1000M.
      while (
        unitIndex > 0 &&
        Number((value / TOKEN_UNITS[unitIndex].size).toFixed(2)) >= 1000
      ) {
        unitIndex -= 1;
      }
      const unit = TOKEN_UNITS[unitIndex];
      return `${(value / unit.size).toLocaleString(i18n.language, { maximumFractionDigits: 2 })}${unit.suffix}`;
    }
    if (compact)
      return value.toLocaleString(i18n.language, {
        notation: 'compact',
        maximumFractionDigits: 1,
      });
    return value.toLocaleString(i18n.language);
  };
  const formatTime = (at) =>
    new Date(at * 1000).toLocaleString(
      i18n.language,
      daily
        ? { month: '2-digit', day: '2-digit' }
        : {
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          },
    );
  const plotLeft = chartWidth < 400 ? 64 : 76;
  const plotWidth = Math.max(1, chartWidth - plotLeft - 12);
  const plotX = (index) =>
    plotLeft + (index / Math.max(1, buckets.length - 1)) * plotWidth;
  // Pick readable clock intervals from real buckets and the available width.
  // A narrow phone shows fewer labels without dropping any underlying points.
  const minimumStride = Math.max(
    1,
    Math.ceil((buckets.length - 1) / Math.max(1, Math.floor(plotWidth / 64))),
  );
  const tickStride = daily
    ? (DAY_TICK_STEPS.find((step) => step >= minimumStride) ?? minimumStride)
    : (TIME_TICK_SECONDS.find(
        (seconds) =>
          seconds >= minimumStride * bucketSeconds &&
          seconds % bucketSeconds === 0,
      ) ?? minimumStride * bucketSeconds) / bucketSeconds;
  const axisTickIndices = [];
  for (let index = 0; index < buckets.length; index += tickStride)
    axisTickIndices.push(index);
  const lastIndex = buckets.length - 1;
  if (lastIndex >= 0 && axisTickIndices.at(-1) !== lastIndex) {
    // Keep both boundaries; remove a near-end interior tick to avoid a cluster.
    if (
      axisTickIndices.length > 1 &&
      lastIndex - axisTickIndices.at(-1) < tickStride * 0.7
    )
      axisTickIndices.pop();
    axisTickIndices.push(lastIndex);
  }
  const axisTicks = axisTickIndices.map((index) => {
    let anchor = 'middle';
    if (index === 0) anchor = 'start';
    else if (index === buckets.length - 1) anchor = 'end';
    return { index, x: plotX(index), at: buckets[index].at, anchor };
  });
  const axisSpansDates =
    buckets.length > 0 &&
    new Date(buckets[0].at * 1000).toDateString() !==
      new Date(buckets.at(-1).at * 1000).toDateString();
  const chartHeight = shown.length * 94 + (!daily && axisSpansDates ? 36 : 20);
  const hasUsage = data && METRICS.some((key) => data[key] > 0);
  const selectBucket = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const position =
      (((event.clientX - rect.left) / rect.width) * chartWidth - plotLeft) /
      plotWidth;
    setSelected(
      Math.max(
        0,
        Math.min(
          buckets.length - 1,
          Math.round(position * (buckets.length - 1)),
        ),
      ),
    );
  };

  return (
    <section
      className='classic-resource-panel classic-workspace-usage'
      data-testid='workspace-usage'
      aria-labelledby='workspace-usage-title'
      aria-busy={state.loading}
    >
      <header className='classic-resource-heading'>
        <div className='classic-usage-title'>
          <h2 id='workspace-usage-title'>{t('Usage overview')}</h2>
          {data && hasUsage && shown.length > 0 && active && (
            <time
              className='classic-usage-active-time'
              dateTime={new Date(active.at * 1000).toISOString()}
            >
              {formatTime(active.at)}
            </time>
          )}
        </div>
        <div className='classic-usage-controls'>
          <select
            aria-label={t('Usage period')}
            value={range}
            onChange={(event) => {
              setSelected(null);
              onRangeChange?.(event.target.value);
            }}
          >
            {RANGES.map((value) => {
              let label = t('今天');
              if (value === '3600') label = t('1 hour');
              else if (value !== 'today' && Number(value) <= 86400)
                label = t('{{hours}} hours', { hours: Number(value) / 3600 });
              else if (value !== 'today')
                label = t('{{days}} days', { days: Number(value) / 86400 });
              return (
                <option key={value} value={value}>
                  {label}
                </option>
              );
            })}
          </select>
          <Link to={to}>
            {t('数据看板')}
            <ArrowRight size={15} aria-hidden='true' />
          </Link>
        </div>
      </header>
      <ResourceFeedback state={state} onRetry={onRetry} />
      {data && (
        <div className='classic-usage-preview'>
          <div
            className='classic-usage-legend'
            role='group'
            aria-label={t('Usage metrics')}
          >
            {METRICS.map((key) => (
              <button
                key={key}
                type='button'
                className={`classic-usage-series classic-usage-series-${key}`}
                aria-pressed={visible[key]}
                aria-label={labels[key]}
                onClick={() =>
                  setVisible((previous) => ({
                    ...previous,
                    [key]: !previous[key],
                  }))
                }
              >
                <span>
                  <i aria-hidden='true' />
                  {labels[key]}
                </span>
                <strong
                  title={
                    key === 'token_used'
                      ? data[key].toLocaleString(i18n.language)
                      : format(key, data[key])
                  }
                >
                  {format(key, data[key])}
                </strong>
              </button>
            ))}
          </div>
          <div className='classic-usage-trend' ref={trendRef}>
            {!shown.length ? (
              <div className='classic-usage-no-data'>
                {t('Select a metric to show its trend')}
              </div>
            ) : !hasUsage ? (
              <div className='classic-usage-no-data'>
                {t('No recorded usage in this period')}
              </div>
            ) : (
              <>
                {/* Separate aligned scales preserve actual units; Token volume
                    must never flatten request counts or masquerade as currency. */}
                <svg
                  viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                  role='slider'
                  tabIndex={0}
                  aria-label={t('Usage trend')}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(0, buckets.length - 1)}
                  aria-valuenow={Math.max(0, activeIndex)}
                  aria-valuetext={
                    active
                      ? `${formatTime(active.at)}; ${shown.map((key) => `${labels[key]}: ${format(key, active[key])}`).join('; ')}`
                      : ''
                  }
                  onPointerMove={selectBucket}
                  onPointerDown={selectBucket}
                  onKeyDown={(event) => {
                    if (
                      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(
                        event.key,
                      )
                    )
                      return;
                    event.preventDefault();
                    if (event.key === 'Home') setSelected(0);
                    else if (event.key === 'End')
                      setSelected(buckets.length - 1);
                    else
                      setSelected(
                        Math.max(
                          0,
                          Math.min(
                            buckets.length - 1,
                            activeIndex + (event.key === 'ArrowRight' ? 1 : -1),
                          ),
                        ),
                      );
                  }}
                >
                  {shown.map((key, row) => {
                    const peak = Math.max(
                      0,
                      ...buckets.map((item) => item[key]),
                    );
                    const top = row * 94 + 36;
                    const bottom = row * 94 + 80;
                    const pointY = (value) =>
                      bottom - (value / Math.max(1, peak)) * 44;
                    return (
                      <g
                        key={key}
                        className={`classic-usage-series-${key}`}
                        aria-label={labels[key]}
                      >
                        <text
                          x={0}
                          y={row * 94 + 16}
                          className='classic-trend-metric'
                        >
                          {labels[key]}
                        </text>
                        {active && (
                          <text
                            x={chartWidth - 12}
                            y={row * 94 + 16}
                            textAnchor='end'
                            className='classic-trend-value'
                          >
                            {format(key, active[key])}
                          </text>
                        )}
                        <text
                          x={plotLeft - 12}
                          textAnchor='end'
                          y={top + 4}
                          className='classic-trend-label'
                        >
                          {format(key, peak, true)}
                        </text>
                        <text
                          x={plotLeft - 12}
                          textAnchor='end'
                          y={bottom}
                          className='classic-trend-label'
                        >
                          0
                        </text>
                        <line
                          x1={plotLeft}
                          x2={chartWidth - 12}
                          y1={bottom}
                          y2={bottom}
                          className='classic-trend-grid'
                        />
                        <line
                          x1={plotLeft}
                          x2={chartWidth - 12}
                          y1={top}
                          y2={top}
                          className='classic-trend-grid'
                        />
                        <polyline
                          points={buckets
                            .map(
                              (item, index) =>
                                `${plotX(index)},${pointY(item[key])}`,
                            )
                            .join(' ')}
                          className='classic-trend-line'
                        />
                        {active && (
                          <>
                            <line
                              x1={plotX(activeIndex)}
                              x2={plotX(activeIndex)}
                              y1={top}
                              y2={bottom}
                              className='classic-trend-guide'
                            />
                            <circle
                              cx={plotX(activeIndex)}
                              cy={pointY(active[key])}
                              r='3'
                              className='classic-trend-dot'
                            />
                          </>
                        )}
                      </g>
                    );
                  })}
                  <g className='classic-trend-axis' aria-hidden='true'>
                    {axisTicks.map(({ index, x, at, anchor }) => (
                      <text
                        key={`${index}-${at}`}
                        data-bucket-index={index}
                        x={x}
                        y={shown.length * 94 + 10}
                        textAnchor={anchor}
                        className='classic-trend-axis-label'
                      >
                        {daily ? (
                          formatTime(at)
                        ) : (
                          <>
                            {axisSpansDates && (
                              <tspan x={x} dy='0'>
                                {new Date(at * 1000).toLocaleDateString(
                                  i18n.language,
                                  { month: '2-digit', day: '2-digit' },
                                )}
                              </tspan>
                            )}
                            <tspan x={x} dy={axisSpansDates ? '16' : '0'}>
                              {new Date(at * 1000).toLocaleTimeString(
                                i18n.language,
                                {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                  hour12: false,
                                },
                              )}
                            </tspan>
                          </>
                        )}
                      </text>
                    ))}
                  </g>
                </svg>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
