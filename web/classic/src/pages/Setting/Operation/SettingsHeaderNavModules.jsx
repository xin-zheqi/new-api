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

import React, { useEffect, useState, useContext, useMemo } from 'react';
import {
  Button,
  Card,
  Col,
  Form,
  Row,
  Switch,
  Typography,
} from '@douyinfe/semi-ui';
import { API, showError, showSuccess } from '../../../helpers';
import { useTranslation } from 'react-i18next';
import { StatusContext } from '../../../context/Status';
import {
  isImmersiveHome,
  parseHeaderNavModules,
} from '../../../helpers/headerNavModules';

const { Text } = Typography;

const DEFAULT_HEADER_MODULES = {
  home: true,
  homeImmersive: false,
  console: true,
  balance: true,
  groupStatus: true,
  docs: true,
  about: true,
};

export default function SettingsHeaderNavModules(props) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const saveLocked = loading || props.saveLocked;
  const [statusState, statusDispatch] = useContext(StatusContext);

  // 顶栏模块管理状态
  const [headerNavModules, setHeaderNavModules] = useState(
    DEFAULT_HEADER_MODULES,
  );
  const savedHeaderValues = useMemo(() => {
    const modules = parseHeaderNavModules(props.options?.HeaderNavModules);
    const values = Object.fromEntries(
      Object.entries(DEFAULT_HEADER_MODULES).map(([key, fallback]) => [
        key,
        modules[key] ?? fallback,
      ]),
    );
    values.homeImmersive = isImmersiveHome({ HeaderNavModules: modules }, '/');
    if (typeof values.groupStatus === 'object') {
      values.groupStatus = values.groupStatus?.enabled !== false;
    }
    return JSON.stringify(values);
  }, [props.options?.HeaderNavModules]);

  // 处理顶栏模块配置变更
  function handleHeaderNavModuleChange(moduleKey) {
    return (checked) => {
      setHeaderNavModules({ ...headerNavModules, [moduleKey]: checked });
    };
  }

  // 重置顶栏模块为默认配置
  function resetHeaderNavModules() {
    setHeaderNavModules(DEFAULT_HEADER_MODULES);
    showSuccess(t('已重置为默认配置'));
  }

  // 保存配置
  async function onSubmit() {
    if (saveLocked) return;
    const releaseSave = props.acquireSave?.();
    if (props.acquireSave && !releaseSave) return;
    setLoading(true);
    try {
      // Catalog controls live in sidebar settings but retain the established
      // storage/API contract. Only write fields owned by this header form.
      const raw =
        statusState.status?.HeaderNavModules ?? props.options?.HeaderNavModules;
      const persisted = parseHeaderNavModules(raw);
      const value = JSON.stringify({
        ...persisted,
        ...Object.fromEntries(
          moduleConfigs.map(({ key }) => [key, headerNavModules[key]]),
        ),
      });
      const res = await API.put('/api/option/', {
        key: 'HeaderNavModules',
        value,
      });
      const { success, message } = res.data;
      if (success) {
        showSuccess(t('保存成功'));

        // 立即更新StatusContext中的状态
        statusDispatch({
          type: 'set',
          payload: {
            ...statusState.status,
            HeaderNavModules: value,
          },
        });

        // 刷新父组件状态
        if (props.refresh) {
          await props.refresh();
        }
      } else {
        showError(message);
      }
    } catch (error) {
      showError(t('保存失败，请重试'));
    } finally {
      setLoading(false);
      releaseSave?.();
    }
  }

  useEffect(() => {
    // A catalog-only save must not discard an unsaved header draft.
    setHeaderNavModules(JSON.parse(savedHeaderValues));
  }, [savedHeaderValues]);

  // 模块配置数据
  const moduleConfigs = [
    {
      key: 'home',
      title: t('首页'),
      description: t('用户主页，展示系统信息'),
    },
    {
      key: 'homeImmersive',
      title: t('Homepage immersive mode'),
      description: t('Hide the header and footer on the homepage.'),
    },
    {
      key: 'console',
      title: t('控制台'),
      description: t('用户控制面板，管理账户'),
    },
    {
      key: 'balance',
      title: t('余额查询'),
      description: t('公开查询 API Key 的额度与使用情况'),
    },
    {
      key: 'groupStatus',
      title: t('分组状态'),
      description: t('展示各分组最近 3 小时请求成功率'),
    },
    {
      key: 'docs',
      title: t('文档'),
      description: t('系统文档和帮助信息'),
    },
    {
      key: 'about',
      title: t('关于'),
      description: t('关于系统的详细信息'),
    },
  ];

  return (
    <Card>
      <Form.Section
        text={t('顶栏管理')}
        extraText={t('控制顶栏模块显示状态，全局生效')}
      >
        <Row gutter={[16, 16]} style={{ marginBottom: '24px' }}>
          {moduleConfigs.map((module) => (
            <Col key={module.key} xs={24} sm={12} md={6} lg={6} xl={6}>
              <Card
                style={{
                  borderRadius: '8px',
                  border: '1px solid var(--semi-color-border)',
                  transition: 'all 0.2s ease',
                  background: 'var(--semi-color-bg-1)',
                  minHeight: '80px',
                }}
                bodyStyle={{ padding: '16px' }}
                hoverable
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    height: '100%',
                  }}
                >
                  <div style={{ flex: 1, textAlign: 'left' }}>
                    <div
                      style={{
                        fontWeight: '600',
                        fontSize: '14px',
                        color: 'var(--semi-color-text-0)',
                        marginBottom: '4px',
                      }}
                    >
                      {module.title}
                    </div>
                    <Text
                      type='secondary'
                      size='small'
                      style={{
                        fontSize: '12px',
                        color: 'var(--semi-color-text-2)',
                        lineHeight: '1.4',
                        display: 'block',
                      }}
                    >
                      {module.description}
                    </Text>
                  </div>
                  <div style={{ marginLeft: '16px' }}>
                    <Switch
                      aria-label={module.title}
                      checked={headerNavModules[module.key]}
                      disabled={saveLocked}
                      onChange={handleHeaderNavModuleChange(module.key)}
                      size='default'
                    />
                  </div>
                </div>
              </Card>
            </Col>
          ))}
        </Row>

        <div
          style={{
            display: 'flex',
            gap: '12px',
            justifyContent: 'flex-start',
            alignItems: 'center',
            paddingTop: '8px',
            borderTop: '1px solid var(--semi-color-border)',
          }}
        >
          <Button
            size='default'
            type='tertiary'
            onClick={resetHeaderNavModules}
            disabled={saveLocked}
            style={{
              borderRadius: '6px',
              fontWeight: '500',
            }}
          >
            {t('重置为默认')}
          </Button>
          <Button
            size='default'
            type='primary'
            onClick={onSubmit}
            loading={loading}
            disabled={saveLocked}
            style={{
              borderRadius: '6px',
              fontWeight: '500',
              minWidth: '100px',
            }}
          >
            {t('保存设置')}
          </Button>
        </div>
      </Form.Section>
    </Card>
  );
}
