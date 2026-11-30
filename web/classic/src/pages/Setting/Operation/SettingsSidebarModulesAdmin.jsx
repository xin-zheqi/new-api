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

import React, { useState, useEffect, useContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Card,
  Form,
  Button,
  Switch,
  Row,
  Col,
  Typography,
} from '@douyinfe/semi-ui';
import { API, showSuccess, showError } from '../../../helpers';
import { StatusContext } from '../../../context/Status';
import { mergeAdminConfig } from '../../../hooks/common/useSidebar';
import { parseHeaderNavModules } from '../../../helpers/headerNavModules';

const { Text } = Typography;

export default function SettingsSidebarModulesAdmin(props) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const saveLocked = loading || props.saveLocked;
  const [statusState, statusDispatch] = useContext(StatusContext);
  const savedCatalog = useMemo(() => {
    const value = parseHeaderNavModules(
      props.options?.HeaderNavModules,
    ).pricing;
    return {
      enabled: typeof value === 'boolean' ? value : value?.enabled !== false,
      requireAuth: typeof value === 'object' && value?.requireAuth === true,
    };
  }, [props.options?.HeaderNavModules]);
  const [catalog, setCatalog] = useState(savedCatalog);
  const [persistedCatalog, setPersistedCatalog] = useState(savedCatalog);

  useEffect(() => {
    setCatalog(savedCatalog);
    setPersistedCatalog(savedCatalog);
  }, [savedCatalog.enabled, savedCatalog.requireAuth]);

  // 左侧边栏模块管理状态（管理员全局控制）
  const [sidebarModulesAdmin, setSidebarModulesAdmin] = useState({
    chat: {
      enabled: true,
      playground: true,
      chat: true,
    },
    console: {
      enabled: true,
      detail: true,
      token: true,
      log: true,
      midjourney: true,
      task: true,
    },
    personal: {
      enabled: true,
      topup: true,
      lottery: true,
      personal: true,
      ticket: true,
    },
    admin: {
      enabled: true,
      upstream_risk: true,
      channel: true,
      models: true,
      deployment: true,
      redemption: true,
      user: true,
      subscription: true,
      setting: true,
      ticket: true,
    },
  });

  // 处理区域级别开关变更
  function handleSectionChange(sectionKey) {
    return (checked) => {
      const newModules = {
        ...sidebarModulesAdmin,
        [sectionKey]: {
          ...sidebarModulesAdmin[sectionKey],
          enabled: checked,
        },
      };
      setSidebarModulesAdmin(newModules);
    };
  }

  // 处理功能级别开关变更
  function handleModuleChange(sectionKey, moduleKey) {
    return (checked) => {
      const newModules = {
        ...sidebarModulesAdmin,
        [sectionKey]: {
          ...sidebarModulesAdmin[sectionKey],
          [moduleKey]: checked,
        },
      };
      setSidebarModulesAdmin(newModules);
    };
  }

  // 重置为默认配置
  function resetSidebarModules() {
    const defaultModules = {
      chat: {
        enabled: true,
        playground: true,
        chat: true,
      },
      console: {
        enabled: true,
        detail: true,
        token: true,
        log: true,
        midjourney: true,
        task: true,
      },
      personal: {
        enabled: true,
        topup: true,
        lottery: true,
        personal: true,
        ticket: true,
      },
      admin: {
        enabled: true,
        upstream_risk: true,
        channel: true,
        models: true,
        deployment: true,
        redemption: true,
        user: true,
        subscription: true,
        setting: true,
        ticket: true,
      },
    };
    setSidebarModulesAdmin(defaultModules);
    setCatalog({ enabled: true, requireAuth: false });
    showSuccess(t('已重置为默认配置'));
  }

  // 保存配置
  async function onSubmit() {
    if (saveLocked) return;
    const releaseSave = props.acquireSave?.();
    if (props.acquireSave && !releaseSave) return;
    setLoading(true);
    try {
      const res = await API.put('/api/option/', {
        key: 'SidebarModulesAdmin',
        value: JSON.stringify(sidebarModulesAdmin),
      });
      if (!res.data.success) {
        showError(res.data.message);
        return;
      }
      const status = {
        ...statusState.status,
        SidebarModulesAdmin: JSON.stringify(sidebarModulesAdmin),
      };
      // Publish each successful write, including when a later write fails.
      // This keeps the UI consistent without pretending two option writes
      // form a transaction.
      statusDispatch({ type: 'set', payload: status });
      if (
        catalog.enabled !== persistedCatalog.enabled ||
        catalog.requireAuth !== persistedCatalog.requireAuth
      ) {
        // Keep the existing catalog permission contract used by App and the
        // server; changing its location in Wynn must not migrate stored data.
        const modules = parseHeaderNavModules(
          statusState.status?.HeaderNavModules ??
            props.options?.HeaderNavModules,
        );
        const value = JSON.stringify({
          ...modules,
          pricing: {
            ...(typeof modules.pricing === 'object' ? modules.pricing : {}),
            ...catalog,
          },
        });
        const catalogResponse = await API.put('/api/option/', {
          key: 'HeaderNavModules',
          value,
        });
        if (!catalogResponse.data.success) {
          showError(catalogResponse.data.message);
          return;
        }
        setPersistedCatalog(catalog);
        statusDispatch({
          type: 'set',
          payload: { ...status, HeaderNavModules: value },
        });
      }
      showSuccess(t('保存成功'));
      if (props.refresh) {
        await props.refresh();
      }
    } catch (error) {
      showError(t('保存失败，请重试'));
    } finally {
      setLoading(false);
      releaseSave?.();
    }
  }

  useEffect(() => {
    // 从 props.options 中获取配置
    if (props.options && props.options.SidebarModulesAdmin) {
      try {
        const modules = JSON.parse(props.options.SidebarModulesAdmin);
        setSidebarModulesAdmin(mergeAdminConfig(modules));
      } catch (error) {
        // 使用默认配置
        setSidebarModulesAdmin(mergeAdminConfig(null));
      }
    }
  }, [props.options?.SidebarModulesAdmin]);

  // 区域配置数据
  const sectionConfigs = [
    {
      key: 'chat',
      title: t('聊天区域'),
      description: t('操练场和聊天功能'),
      modules: [
        {
          key: 'playground',
          title: t('操练场'),
          description: t('AI模型测试环境'),
        },
        { key: 'chat', title: t('聊天'), description: t('聊天会话管理') },
      ],
    },
    {
      key: 'console',
      title: t('控制台区域'),
      description: t('数据管理和日志查看'),
      modules: [
        { key: 'detail', title: t('数据看板'), description: t('系统数据统计') },
        { key: 'token', title: t('令牌管理'), description: t('API令牌管理') },
        { key: 'log', title: t('使用日志'), description: t('API使用记录') },
        {
          key: 'midjourney',
          title: t('绘图日志'),
          description: t('绘图任务记录'),
        },
        { key: 'task', title: t('任务日志'), description: t('系统任务记录') },
      ],
    },
    {
      key: 'personal',
      title: t('个人中心区域'),
      description: t('用户个人功能'),
      modules: [
        { key: 'topup', title: t('钱包管理'), description: t('余额充值管理') },
        {
          key: 'lottery',
          title: t('抽奖活动'),
          description: t('抽奖参与和奖品查看'),
        },
        {
          key: 'personal',
          title: t('个人设置'),
          description: t('个人信息设置'),
        },
        {
          key: 'ticket',
          title: t('工单中心'),
          description: t('提交问题并查看处理进度'),
        },
      ],
    },
    {
      key: 'admin',
      title: t('管理员区域'),
      description: t('系统管理功能'),
      modules: [
        {
          key: 'upstream_risk',
          title: t('Upstream risk control'),
          description: t('Review upstream risk records'),
        },
        { key: 'channel', title: t('渠道管理'), description: t('API渠道配置') },
        { key: 'models', title: t('模型管理'), description: t('AI模型配置') },
        {
          key: 'deployment',
          title: t('模型部署'),
          description: t('模型部署管理'),
        },
        {
          key: 'subscription',
          title: t('订阅设置'),
          description: t('订阅套餐设置和用户订阅管理'),
        },
        {
          key: 'redemption',
          title: t('兑换码管理'),
          description: t('兑换码生成管理'),
        },
        { key: 'user', title: t('用户管理'), description: t('用户账户管理') },
        {
          key: 'setting',
          title: t('系统设置'),
          description: t('系统参数配置'),
        },
        {
          key: 'ticket',
          title: t('工单管理'),
          description: t('查看、回复并结束用户工单'),
        },
      ],
    },
  ];

  return (
    <Card>
      <Form.Section
        text={t('侧边栏管理（全局控制）')}
        extraText={t(
          '全局控制侧边栏区域和功能显示，管理员隐藏的功能用户无法启用',
        )}
      >
        <section className='mb-8' aria-label={t('Service access')}>
          <h3 className='mb-4 text-base font-semibold text-semi-color-text-0'>
            {t('Service access')}
          </h3>
          <Row gutter={[16, 16]}>
            <Col xs={24} sm={12} md={8} lg={6} xl={6}>
              <Card bodyStyle={{ padding: '16px' }}>
                <div className='flex items-center justify-between gap-4'>
                  <span className='font-semibold text-semi-color-text-0'>
                    {t('模型广场')}
                  </span>
                  <Switch
                    aria-label={t('模型广场')}
                    checked={catalog.enabled}
                    disabled={saveLocked}
                    onChange={(enabled) => setCatalog({ ...catalog, enabled })}
                  />
                </div>
                <div className='mt-4 border-t border-semi-color-border pt-4'>
                  <div className='flex items-center justify-between gap-4'>
                    <span>{t('需要登录访问')}</span>
                    <Switch
                      aria-label={t('需要登录访问')}
                      checked={catalog.requireAuth}
                      disabled={saveLocked || !catalog.enabled}
                      onChange={(requireAuth) =>
                        setCatalog({ ...catalog, requireAuth })
                      }
                    />
                  </div>
                  <Text type='secondary' className='mt-3 block'>
                    {t('开启后未登录用户无法访问模型广场')}
                  </Text>
                </div>
              </Card>
            </Col>
          </Row>
        </section>
        {sectionConfigs.map((section) => (
          <div key={section.key} style={{ marginBottom: '32px' }}>
            {/* 区域标题和总开关 */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: '16px',
                padding: '12px 16px',
                backgroundColor: 'var(--semi-color-fill-0)',
                borderRadius: '8px',
                border: '1px solid var(--semi-color-border)',
              }}
            >
              <div>
                <div
                  style={{
                    fontWeight: '600',
                    fontSize: '16px',
                    color: 'var(--semi-color-text-0)',
                    marginBottom: '4px',
                  }}
                >
                  {section.title}
                </div>
                <Text
                  type='secondary'
                  size='small'
                  style={{
                    fontSize: '12px',
                    color: 'var(--semi-color-text-2)',
                    lineHeight: '1.4',
                  }}
                >
                  {section.description}
                </Text>
              </div>
              <Switch
                checked={sidebarModulesAdmin[section.key]?.enabled}
                disabled={saveLocked}
                onChange={handleSectionChange(section.key)}
                size='default'
              />
            </div>

            {/* 功能模块网格 */}
            <Row gutter={[16, 16]}>
              {section.modules.map((module) => (
                <Col key={module.key} xs={24} sm={12} md={8} lg={6} xl={6}>
                  <Card
                    bodyStyle={{ padding: '16px' }}
                    hoverable
                    style={{
                      opacity: sidebarModulesAdmin[section.key]?.enabled
                        ? 1
                        : 0.5,
                      transition: 'opacity 0.2s',
                    }}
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
                          checked={
                            sidebarModulesAdmin[section.key]?.[module.key]
                          }
                          onChange={handleModuleChange(section.key, module.key)}
                          size='default'
                          disabled={
                            saveLocked ||
                            !sidebarModulesAdmin[section.key]?.enabled
                          }
                        />
                      </div>
                    </div>
                  </Card>
                </Col>
              ))}
            </Row>
          </div>
        ))}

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
            onClick={resetSidebarModules}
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
