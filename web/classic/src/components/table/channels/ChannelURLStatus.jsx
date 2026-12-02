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
import React, { useContext, useEffect, useRef, useState } from 'react';
import { Button, Modal, Select, Spin, Typography } from '@douyinfe/semi-ui';
import { IconRefresh } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { API } from '../../../helpers/api';
import { UserContext } from '../../../context/User';
import { channelURLFormValues } from './modals/channelURLs';

const URL_STATUS_KEYS = {
  unknown: 'Not measured',
  reachable: 'Reachable',
  blocked: 'HTTP restricted',
  server_error: 'Upstream error',
  unreachable: 'Unreachable',
  redirect: 'Redirect',
};

const URL_ERROR_KEYS = {
  connection_failed: 'Connection failed',
  dns_failed: 'DNS lookup failed',
  timeout: 'Probe timed out',
};

export default function ChannelURLStatus(props) {
  const { t } = useTranslation();
  const [userState] = useContext(UserContext);
  const [open, setOpen] = useState(false);
  const permissions = userState?.user?.permissions?.admin_permissions?.channel;
  const superAdmin = userState?.user?.role >= 100;
  if (
    (!superAdmin && !permissions?.sensitive_write) ||
    !channelURLFormValues(props.channel.setting).base_urls.length
  )
    return null;
  return (
    <>
      <Button
        htmlType='button'
        theme='borderless'
        type='tertiary'
        size='small'
        onClick={(event) => {
          event.stopPropagation();
          setOpen(true);
        }}
      >
        {t('URL routes')}
      </Button>
      <Modal
        title={`${t('URL routes')} · ${props.channel.name}`}
        visible={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width={640}
        style={{ maxWidth: 'calc(100vw - 32px)' }}
      >
        {open && (
          <ChannelURLStatusPanel
            channelId={props.channel.id}
            canRefresh={superAdmin || permissions?.operate === true}
          />
        )}
      </Modal>
    </>
  );
}

export function ChannelURLStatusPanel(props) {
  const { t } = useTranslation();
  const [node, setNode] = useState('');
  const [status, setStatus] = useState(null);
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
        setStatus(result.data.data);
        setError('');
        // Poll only an explicitly queued probe, never trigger probes by opening.
        if (result.data.data.pending && Date.now() - startedAt < 30000)
          timer = setTimeout(load, 1000);
      } catch (reason) {
        if (active) setError(reason.message || t('Failed to load URL routes'));
      }
    };
    setStatus(null);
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
      setStatus(result.data.data);
      setRevision((value) => value + 1);
    } catch (reason) {
      if (currentSelection === selection.current)
        setError(reason.message || t('Failed to load URL routes'));
    } finally {
      if (currentSelection === selection.current) setRefreshing(false);
    }
  };

  return (
    <section className='flex flex-col gap-4' aria-label={t('URL routes')}>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {status && (
          <Select
            aria-label={t('Service node')}
            className='max-w-full min-w-36'
            value={
              node ||
              status.nodes.find((item) => item.current)?.id ||
              status.node
            }
            onChange={(value) => {
              selection.current++;
              setRefreshing(false);
              setNode(value);
            }}
            optionList={status.nodes.map((item) => ({
              value: item.id,
              disabled: !item.online,
              label: `${item.name}${item.current ? ` · ${t('Current node')}` : ''}${!item.online ? ` · ${t('Offline')}` : ''}`,
            }))}
          />
        )}
        <div className='flex items-center gap-2'>
          <Button
            htmlType='button'
            theme='borderless'
            type='tertiary'
            icon={<IconRefresh />}
            aria-label={t('Refresh status')}
            onClick={() => setRevision((value) => value + 1)}
          />
          <Button
            htmlType='button'
            icon={<IconRefresh aria-hidden='true' />}
            disabled={!props.canRefresh || !status || status.pending}
            loading={refreshing}
            onClick={() => refresh()}
          >
            {t('Measure latency')}
          </Button>
        </div>
      </div>
      {error && (
        <div role='alert' className='text-[var(--semi-color-danger)]'>
          {error}
        </div>
      )}
      {!status && !error && <Spin />}
      {status?.urls.map((item, index) => {
        const stale =
          !!item.checked_at && Date.now() / 1000 - item.checked_at > 180;
        const preferred =
          status.strategy === 'latency' && status.preferred_url === item.url;
        const recent =
          status.strategy !== 'latency' && status.last_used_url === item.url;
        return (
          <div
            key={item.url}
            className='flex flex-col gap-2 rounded-lg border p-3'
            style={{
              borderColor: preferred
                ? 'var(--semi-color-success)'
                : 'var(--semi-color-border)',
              backgroundColor: preferred
                ? 'var(--semi-color-success-light-default)'
                : 'var(--semi-color-bg-1)',
            }}
          >
            <div className='flex flex-wrap items-start justify-between gap-2'>
              <span className='min-w-0 break-all font-mono text-sm'>
                {item.url}
              </span>
              <div className='flex shrink-0 items-center gap-2'>
                <strong className='font-mono text-base tabular-nums'>
                  {item.checked_at ? `${Math.round(item.latency_ms)} ms` : '—'}
                </strong>
                <Button
                  htmlType='button'
                  theme='borderless'
                  type='tertiary'
                  size='small'
                  icon={<IconRefresh />}
                  aria-label={t('Measure URL {{number}}', {
                    number: index + 1,
                  })}
                  disabled={!props.canRefresh || refreshing || status.pending}
                  onClick={() => refresh(item.url)}
                />
              </div>
            </div>
            <div className='flex flex-wrap items-center gap-3 text-sm text-[var(--semi-color-text-2)]'>
              <span>
                {stale
                  ? t('Measurement expired')
                  : t(URL_STATUS_KEYS[item.status])}
                {item.http_status ? ` · HTTP ${item.http_status}` : ''}
              </span>
              {preferred && (
                <Typography.Text type='success' strong>
                  {t('Preferred on this node')}
                </Typography.Text>
              )}
              {recent && (
                <Typography.Text strong>
                  {t('Last selected on this node')}
                </Typography.Text>
              )}
              {item.checked_at ? (
                <time>
                  {new Date(item.checked_at * 1000).toLocaleTimeString()}
                </time>
              ) : null}
            </div>
            {item.error && (
              <Typography.Text type='danger' className='break-words'>
                {t(URL_ERROR_KEYS[item.error] || 'Probe failed')}
              </Typography.Text>
            )}
          </div>
        );
      })}
      {status?.updated_at ? (
        <Typography.Text type='tertiary'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </Typography.Text>
      ) : null}
    </section>
  );
}
