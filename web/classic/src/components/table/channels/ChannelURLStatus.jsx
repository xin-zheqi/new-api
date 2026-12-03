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
import { ChannelRouteTable } from '../../../../../shared/channel-route-table';
import '../../../../../shared/channel-route-controls.css';
import { Modal, Select, Spin } from '@douyinfe/semi-ui';
import { IconRefresh, IconPulse } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { API } from '../../../helpers/api';
import { UserContext } from '../../../context/User';
import {
  CHANNEL_URL_STRATEGIES,
  channelURLFormValues,
} from './modals/channelURLs';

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
          <span className='route-dialog-title'>
            <span>{t('URL routes')}</span>
            {channel?.name && (
              <span className='route-channel-name'>{channel.name}</span>
            )}
          </span>
        }
        visible={canRead && !!channel}
        onCancel={() => setChannel(null)}
        footer={null}
        centered
        width={880}
        style={{ maxWidth: 'calc(100vw - 32px)' }}
        bodyStyle={{
          maxHeight: 'calc(100dvh - 7.5rem)',
          overflowY: 'auto',
          paddingBottom: 16,
        }}
      >
        {canRead && channel && (
          <ChannelURLStatusPanel
            key={channel.id}
            channelId={channel.id}
            canEdit={superAdmin || permissions?.write === true}
            onStrategySaved={channel.onStrategySaved}
            canRefresh={superAdmin || permissions?.operate === true}
          />
        )}
      </Modal>
    </OpenRouteStatus.Provider>
  );
}

export default function ChannelURLStatus({
  channel,
  onStrategySaved,
  placeholder = false,
}) {
  const { t } = useTranslation();
  const open = useContext(OpenRouteStatus);
  if (!open || !channelURLFormValues(channel.setting).base_urls.length)
    return placeholder ? <span aria-hidden='true'>—</span> : null;
  return (
    <button
      type='button'
      className='route-action'
      onClick={(event) => {
        event.stopPropagation();
        open({ id: channel.id, name: channel.name, onStrategySaved });
      }}
    >
      {t('URL routes')}
    </button>
  );
}

export function ChannelURLStatusPanel(props) {
  const { t } = useTranslation();
  const nodeLabelId = useId();
  const [node, setNode] = useState('');
  const [snapshot, setSnapshot] = useState(null);
  // Retain the node selector after a failed read, never another node's routes.
  const [readError, setReadError] = useState('');
  const [reading, setReading] = useState(true);
  const status =
    !readError && (!node || snapshot?.node === node) ? snapshot : null;
  const nodes = snapshot?.nodes || [];
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const selection = useRef(0);
  const reads = useRef(0);
  const writing = useRef(false);
  const [saving, setSaving] = useState(false);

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
    const generation = ++reads.current;
    const load = async () => {
      setReading(true);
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
        if (!active || generation !== reads.current) return;
        if (!result.data.success)
          throw new Error(
            result.data.message || t('Failed to load URL routes'),
          );
        setSnapshot(result.data.data);
        setReadError('');
        // Poll only an explicitly queued probe, never trigger probes by opening.
        if (result.data.data.pending && Date.now() - startedAt < 30000)
          timer = setTimeout(load, 1000);
      } catch (reason) {
        if (active && generation === reads.current)
          setReadError(reason.message || t('Failed to load URL routes'));
      } finally {
        if (active && generation === reads.current) setReading(false);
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

  const saveStrategy = async (value) => {
    if (writing.current || !status || value === status.strategy) return;
    writing.current = true;
    const currentSelection = selection.current;
    setSaving(true);
    setError('');
    try {
      const result = await API.put(
        `/api/channel/${props.channelId}/endpoints/strategy`,
        { strategy: value },
        { skipErrorHandler: true },
      );
      if (!result.data.success)
        throw new Error(result.data.message || t('保存失败'));
      const confirmed = result.data.data.strategy;
      props.onStrategySaved?.(confirmed);
      if (currentSelection !== selection.current) return;
      // Ignore an older poll that is already in flight. The next read supplies
      // this node's preference without replacing its measurements with local data.
      reads.current++;
      setSnapshot(
        (old) =>
          old && { ...old, strategy: confirmed, preferred_url: undefined },
      );
      setRevision((old) => old + 1);
    } catch (reason) {
      if (currentSelection === selection.current)
        setError(reason.message || t('保存失败'));
    } finally {
      writing.current = false;
      if (currentSelection === selection.current) setSaving(false);
    }
  };

  const measuring = refreshing || !!status?.pending;
  return (
    <section className='route-controls' aria-label={t('URL routes')}>
      <div className='route-configbar'>
        {status && (
          <div className='route-policy'>
            <span className='route-label'>{t('URL selection strategy')}</span>
            {props.canEdit && !status.strategy_locked ? (
              <div
                role='group'
                aria-label={t('URL selection strategy')}
                className='route-switch'
                aria-busy={saving}
              >
                {Object.entries(CHANNEL_URL_STRATEGIES).map(
                  ([value, label]) => (
                    <button
                      key={value}
                      type='button'
                      className='route-action'
                      aria-pressed={status.strategy === value}
                      disabled={saving || refreshing}
                      onClick={() => saveStrategy(value)}
                    >
                      {t(label)}
                    </button>
                  ),
                )}
              </div>
            ) : (
              <strong>{t(CHANNEL_URL_STRATEGIES[status.strategy])}</strong>
            )}
          </div>
        )}
        {nodes.length > 0 && (
          <div className='route-node-field'>
            <span id={nodeLabelId} className='route-label'>
              {t('Service node')}
            </span>
            {nodes.length === 1 ? (
              <span className='route-node-name'>{nodes[0].name}</span>
            ) : (
              <Select
                aria-labelledby={nodeLabelId}
                className='route-select w-full min-w-0'
                size='large'
                dropdownClassName='[&_.semi-select-option]:text-[15px]'
                value={
                  node || nodes.find((item) => item.current)?.id || status?.node
                }
                disabled={saving}
                onChange={(value) => {
                  selection.current++;
                  setRefreshing(false);
                  setError('');
                  setReadError('');
                  setNode(value);
                }}
                optionList={nodes.map((item) => ({
                  value: item.id,
                  disabled: !item.online,
                  label: `${item.name}${item.current ? ` · ${t('Current node')}` : ''}${!item.online ? ` · ${t('Offline')}` : ''}`,
                }))}
              />
            )}
          </div>
        )}
        <div className='route-tools'>
          <button
            type='button'
            className='route-action'
            disabled={saving || reading}
            onClick={() => {
              setError('');
              setRevision((value) => value + 1);
            }}
          >
            <IconRefresh aria-hidden='true' />
            {t('Refresh status')}
          </button>
          <button
            type='button'
            className='route-action route-primary'
            disabled={!props.canRefresh || !status || measuring || saving}
            onClick={() => refresh()}
          >
            <IconPulse aria-hidden='true' />
            {measuring ? t('Measuring…') : t('Measure all URLs')}
          </button>
        </div>
      </div>
      {(readError || error) && (
        <div role='alert' className='route-error'>
          {readError || error}
        </div>
      )}
      {!status && !readError && <Spin />}
      {status && (
        <ChannelRouteTable
          status={status}
          t={t}
          disabled={!props.canRefresh || measuring || saving}
          measure={refresh}
        />
      )}
      {status?.updated_at ? (
        <p className='route-updated'>
          {t('Updated at')}{' '}
          {new Date(status.updated_at * 1000).toLocaleString()}
        </p>
      ) : null}
    </section>
  );
}
