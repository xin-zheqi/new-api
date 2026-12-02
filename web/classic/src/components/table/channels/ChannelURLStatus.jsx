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
import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Button, Modal, Select, Spin } from '@douyinfe/semi-ui';
import { IconRefresh, IconTick } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { API } from '../../../helpers/api';
import { UserContext } from '../../../context/User';
import {
  CHANNEL_URL_STRATEGIES,
  channelURLFormValues,
} from './modals/channelURLs';

const URL_STATUS = {
  unknown: { label: 'Not measured', dot: 'var(--semi-color-text-2)' },
  reachable: { label: 'Reachable', dot: 'var(--semi-color-success)' },
  blocked: { label: 'HTTP restricted', dot: 'var(--semi-color-warning)' },
  server_error: { label: 'Upstream error', dot: 'var(--semi-color-danger)' },
  unreachable: { label: 'Unreachable', dot: 'var(--semi-color-danger)' },
  redirect: { label: 'Redirect', dot: 'var(--semi-color-warning)' },
};

const URL_ERROR_KEYS = {
  connection_failed: 'Connection failed',
  dns_failed: 'DNS lookup failed',
  timeout: 'Probe timed out',
};

const OpenRouteStatus = createContext(null);

// Rows are remounted when the table switches to its mobile layout. Keep the
// selected channel and its dialog at page level so an open inspection survives.
export function ChannelURLStatusProvider({ children }) {
  const { t } = useTranslation();
  const [userState] = useContext(UserContext);
  const [channel, setChannel] = useState(null);
  const permissions = userState?.user?.permissions?.admin_permissions?.channel;
  const superAdmin = userState?.user?.role >= 100;
  const canRead = superAdmin || permissions?.sensitive_write === true;
  return (
    <OpenRouteStatus.Provider value={canRead ? setChannel : null}>
      {children}
      <Modal
        title={
          channel ? `${t('URL routes')} · ${channel.name}` : t('URL routes')
        }
        visible={canRead && !!channel}
        onCancel={() => setChannel(null)}
        footer={null}
        width={640}
        style={{ maxWidth: 'calc(100vw - 32px)' }}
        bodyStyle={{
          maxHeight: 'calc(100dvh - 10rem)',
          overflowY: 'auto',
          paddingBottom: 16,
        }}
      >
        {canRead && channel && (
          <ChannelURLStatusPanel
            key={channel.id}
            channelId={channel.id}
            canRefresh={superAdmin || permissions?.operate === true}
          />
        )}
      </Modal>
    </OpenRouteStatus.Provider>
  );
}

export default function ChannelURLStatus({ channel }) {
  const { t } = useTranslation();
  const open = useContext(OpenRouteStatus);
  if (!open || !channelURLFormValues(channel.setting).base_urls.length)
    return null;
  return (
    <Button
      htmlType='button'
      theme='borderless'
      type='tertiary'
      style={{ fontSize: 15, minHeight: 36 }}
      onClick={(event) => {
        event.stopPropagation();
        open({ id: channel.id, name: channel.name });
      }}
    >
      {t('URL routes')}
    </Button>
  );
}

export function ChannelURLStatusPanel(props) {
  const { t } = useTranslation();
  const nodeLabelId = useId();
  const [node, setNode] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  // Retain the node selector after a failed read, never another node's routes.
  const status = !node || snapshot?.node === node ? snapshot : null;
  const nodes = snapshot?.nodes || [];
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const selection = useRef(0);

  useEffect(
    () => () => {
      selection.current++;
    },
    [],
  );

  useEffect(() => {
    let active = true;
    let timer;
    const controller = new AbortController();
    const startedAt = Date.now();
    const load = async () => {
      try {
        const result = await API.get(
          `/api/channel/${props.channelId}/endpoints`,
          {
            params: node ? { node } : undefined,
            signal: controller.signal,
            // This view owns cancellation; do not share an aborted GET after reopening.
            disableDuplicate: true,
            skipErrorHandler: true,
          },
        );
        if (!active) return;
        if (!result.data.success)
          throw new Error(
            result.data.message || t('Failed to load URL routes'),
          );
        setSnapshot(result.data.data);
        setError('');
        // Poll only an explicitly queued probe, never trigger probes by opening.
        if (result.data.data.pending && Date.now() - startedAt < 30000)
          timer = setTimeout(load, 1000);
      } catch (reason) {
        if (active) setError(reason.message || t('Failed to load URL routes'));
      }
    };
    void load();
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [props.channelId, node, revision, t]);

  const refresh = async (url) => {
    const currentSelection = selection.current;
    setRefreshing(true);
    try {
      const result = await API.post(
        `/api/channel/${props.channelId}/endpoints/refresh`,
        { ...(node ? { node } : {}), ...(url ? { url } : {}) },
      );
      if (currentSelection !== selection.current) return;
      if (!result.data.success)
        throw new Error(result.data.message || t('Failed to load URL routes'));
      setSnapshot(result.data.data);
      setError('');
      if (result.data.data.pending) setRevision((value) => value + 1);
    } catch (reason) {
      if (currentSelection === selection.current)
        setError(reason.message || t('Failed to load URL routes'));
    } finally {
      if (currentSelection === selection.current) setRefreshing(false);
    }
  };

  const measuring = refreshing || !!status?.pending;
  return (
    <section
      className='flex min-w-0 flex-col gap-4 text-[15px] leading-normal'
      aria-label={t('URL routes')}
    >
      {nodes.length > 0 && (
        <div className='grid grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(9rem,1fr)]'>
          <div className='flex min-w-0 flex-col gap-1.5'>
            <span id={nodeLabelId} className='font-medium'>
              {t('Service node')}
            </span>
            <Select
              aria-labelledby={nodeLabelId}
              className='w-full min-w-0'
              size='large'
              dropdownClassName='[&_.semi-select-option]:text-[15px]'
              value={
                node || nodes.find((item) => item.current)?.id || status?.node
              }
              onChange={(value) => {
                selection.current++;
                setRefreshing(false);
                setError('');
                setNode(value);
              }}
              optionList={nodes.map((item) => ({
                value: item.id,
                disabled: !item.online,
                label: `${item.name}${item.current ? ` · ${t('Current node')}` : ''}${!item.online ? ` · ${t('Offline')}` : ''}`,
              }))}
            />
          </div>
          {status && (
            <p className='flex flex-wrap items-baseline gap-x-2 sm:flex-col sm:gap-y-1.5'>
              <span className='text-[var(--semi-color-text-1)]'>
                {t('URL selection strategy')}
              </span>
              <strong className='font-semibold sm:flex sm:min-h-10 sm:items-center'>
                {t(CHANNEL_URL_STRATEGIES[status.strategy])}
              </strong>
            </p>
          )}
        </div>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <Button
          htmlType='button'
          theme='outline'
          type='tertiary'
          style={{ fontSize: 15, minHeight: 40 }}
          icon={<IconRefresh aria-hidden='true' />}
          onClick={() => setRevision((value) => value + 1)}
        >
          {t('Refresh status')}
        </Button>
        <Button
          htmlType='button'
          theme='solid'
          className='enabled:!text-[var(--semi-color-bg-0)]'
          style={{ fontSize: 15, minHeight: 40 }}
          disabled={!props.canRefresh || !status || measuring}
          loading={measuring}
          onClick={() => refresh()}
        >
          {measuring ? t('Measuring…') : t('Measure all URLs')}
        </Button>
      </div>
      {error && (
        <div role='alert' className='text-[var(--semi-color-danger)]'>
          {error}
        </div>
      )}
      {!status && !error && <Spin />}
      {status && (
        <ul className='m-0 grid list-none gap-2.5 p-0'>
          {status.urls.map((item, index) => {
            const observation = URL_STATUS[item.status] ?? URL_STATUS.unknown;
            const stale =
              !!item.checked_at && Date.now() / 1000 - item.checked_at > 180;
            const preferred =
              status.strategy === 'latency' &&
              status.preferred_url === item.url;
            const recent =
              status.strategy !== 'latency' &&
              status.last_used_url === item.url;
            // Failed connections record elapsed time too, but have no HTTP latency.
            const latency =
              item.checked_at &&
              !item.error &&
              item.status !== 'unreachable' &&
              item.status !== 'unknown'
                ? item.latency_ms
                : undefined;
            return (
              <li
                key={item.url}
                className='grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 rounded-lg border p-3 sm:px-4'
                style={{
                  borderColor: preferred
                    ? 'var(--semi-color-success)'
                    : 'var(--semi-color-border)',
                  backgroundColor: preferred
                    ? 'var(--semi-color-success-light-default)'
                    : 'var(--semi-color-bg-1)',
                }}
              >
                <span className='min-w-0 self-center text-base font-medium [overflow-wrap:anywhere]'>
                  {item.url}
                </span>
                <strong className='text-right text-lg font-semibold leading-6 whitespace-nowrap tabular-nums'>
                  {latency == null ? '—' : `${Math.round(latency)} ms`}
                </strong>
                <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 self-center'>
                  <span className='inline-flex items-center gap-2'>
                    <span
                      aria-hidden='true'
                      className='h-2 w-2 shrink-0 rounded-full'
                      style={{ backgroundColor: observation.dot }}
                    />
                    {item.error
                      ? t(URL_ERROR_KEYS[item.error] || 'Probe failed')
                      : t(observation.label)}
                    {item.http_status ? ` · HTTP ${item.http_status}` : ''}
                  </span>
                  {preferred && (
                    <span className='inline-flex items-center gap-1 font-semibold'>
                      <IconTick
                        aria-hidden='true'
                        style={{ color: 'var(--semi-color-success)' }}
                      />
                      {t('Preferred on this node')}
                    </span>
                  )}
                  {recent && (
                    <strong className='font-medium'>
                      {t('Last selected on this node')}
                    </strong>
                  )}
                  {stale && (
                    <span className='text-[var(--semi-color-text-1)]'>
                      {t('Measurement expired')}
                    </span>
                  )}
                  {item.checked_at ? (
                    <time
                      className='text-[var(--semi-color-text-1)] tabular-nums'
                      title={new Date(item.checked_at * 1000).toLocaleString()}
                    >
                      {new Date(item.checked_at * 1000).toLocaleTimeString()}
                    </time>
                  ) : null}
                </div>
                <Button
                  htmlType='button'
                  theme='outline'
                  type='tertiary'
                  className='justify-self-end'
                  style={{ fontSize: 15, minHeight: 36 }}
                  aria-label={t('Measure URL {{number}}', {
                    number: index + 1,
                  })}
                  disabled={!props.canRefresh || measuring}
                  onClick={() => refresh(item.url)}
                >
                  {t('Measure latency')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {status?.updated_at ? (
        <p className='text-[var(--semi-color-text-1)] tabular-nums'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </p>
      ) : null}
    </section>
  );
}
