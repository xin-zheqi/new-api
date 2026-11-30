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

import React, { useEffect, useState, useContext, useRef } from 'react';
import {
  API,
  showError,
  showSuccess,
  timestamp2string,
  renderGroupOption,
  getCurrencyConfig,
  getModelCategories,
  selectFilter,
} from '../../../../helpers';
import {
  quotaToDisplayAmount,
  displayAmountToQuota,
} from '../../../../helpers/quota';
import { useIsMobile } from '../../../../hooks/common/useIsMobile';
import {
  Button,
  SideSheet,
  Space,
  Spin,
  Typography,
  Card,
  Tag,
  Avatar,
  Form,
  Col,
  Row,
  InputNumber,
} from '@douyinfe/semi-ui';
import {
  IconCreditCard,
  IconChevronDown,
  IconChevronUp,
  IconLink,
  IconSave,
  IconClose,
  IconKey,
} from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { StatusContext } from '../../../../context/Status';

const { Text, Title } = Typography;

const isPeriodicQuota = (period) =>
  period === 'day' || period === 'week' || period === 'month';

const EditTokenModal = (props) => {
  const { t } = useTranslation();
  const [statusState, statusDispatch] = useContext(StatusContext);
  const [loading, setLoading] = useState(false);
  const isMobile = useIsMobile();
  const formApiRef = useRef(null);
  const tokenLoadRequestRef = useRef(0);
  const [loadedTokenId, setLoadedTokenId] = useState(null);
  const [models, setModels] = useState([]);
  const [groups, setGroups] = useState([]);
  const [showQuotaInput, setShowQuotaInput] = useState(false);
  const isEdit = props.editingToken.id !== undefined;

  const getInitValues = () => ({
    name: '',
    remain_quota: 0,
    remain_amount: 0,
    // Keep an explicit value for the total option; Semi treats an empty
    // option value as unset and can hide the selected mode.
    quota_period: 'total',
    quota_period_limit_amount: 0,
    expired_time: -1,
    unlimited_quota: true,
    model_limits_enabled: false,
    model_limits: [],
    allow_ips: '',
    group: '',
    groups: [],
    cross_group_retry: false,
    tokenCount: 1,
  });

  const normalizeGroups = (group) =>
    String(group || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

  const syncGroupValues = (nextGroups) => {
    const uniqueGroups = Array.from(new Set(nextGroups.filter(Boolean)));
    formApiRef.current?.setValue('groups', uniqueGroups);
    formApiRef.current?.setValue('group', uniqueGroups.join(','));
    if (!uniqueGroups.includes('auto') && uniqueGroups.length <= 1) {
      formApiRef.current?.setValue('cross_group_retry', false);
    }
  };

  const moveGroup = (groups, index, direction) => {
    const nextGroups = [...groups];
    const target = index + direction;
    if (target < 0 || target >= nextGroups.length) return;
    [nextGroups[index], nextGroups[target]] = [
      nextGroups[target],
      nextGroups[index],
    ];
    syncGroupValues(nextGroups);
  };

  const handleCancel = () => {
    props.handleClose();
  };

  const setExpiredTime = (month, day, hour, minute) => {
    let now = new Date();
    let timestamp = now.getTime() / 1000;
    let seconds = month * 30 * 24 * 60 * 60;
    seconds += day * 24 * 60 * 60;
    seconds += hour * 60 * 60;
    seconds += minute * 60;
    if (!formApiRef.current) return;
    if (seconds !== 0) {
      timestamp += seconds;
      formApiRef.current.setValue('expired_time', timestamp2string(timestamp));
    } else {
      formApiRef.current.setValue('expired_time', -1);
    }
  };

  const loadModels = async () => {
    let res = await API.get(`/api/user/models`);
    const { success, message, data } = res.data;
    if (success) {
      const categories = getModelCategories(t);
      let localModelOptions = data.map((model) => {
        let icon = null;
        for (const [key, category] of Object.entries(categories)) {
          if (key !== 'all' && category.filter({ model_name: model })) {
            icon = category.icon;
            break;
          }
        }
        return {
          label: (
            <span className='flex items-center gap-1'>
              {icon}
              {model}
            </span>
          ),
          value: model,
        };
      });
      setModels(localModelOptions);
    } else {
      showError(t(message));
    }
  };

  const loadGroups = async () => {
    let res = await API.get(`/api/user/self/groups`);
    const { success, message, data } = res.data;
    if (success) {
      let localGroupOptions = Object.entries(data).map(([group, info]) => ({
        label: info.desc,
        value: group,
        ratio: info.ratio,
      }));
      if (statusState?.status?.default_use_auto_group) {
        if (localGroupOptions.some((group) => group.value === 'auto')) {
          localGroupOptions.sort((a, b) => (a.value === 'auto' ? -1 : 1));
        }
      }
      setGroups(localGroupOptions);
      // if (statusState?.status?.default_use_auto_group && formApiRef.current) {
      //   formApiRef.current.setValue('group', 'auto');
      // }
    } else {
      showError(t(message));
    }
  };

  const loadToken = async (tokenId, requestId) => {
    setLoading(true);
    try {
      const res = await API.get(`/api/token/${tokenId}`, {
        skipErrorHandler: true,
      });
      if (requestId !== tokenLoadRequestRef.current) return;
      const { success, message, data } = res.data;
      if (success) {
        if (data.expired_time !== -1) {
          data.expired_time = timestamp2string(data.expired_time);
        }
        if (data.model_limits !== '') {
          data.model_limits = data.model_limits.split(',');
        } else {
          data.model_limits = [];
        }
        data.groups = normalizeGroups(data.group);
        data.remain_amount = Number(
          quotaToDisplayAmount(data.remain_quota || 0).toFixed(6),
        );
        data.quota_period = data.quota_period || 'total';
        data.quota_period_limit_amount = Number(
          quotaToDisplayAmount(data.quota_period_limit || 0).toFixed(6),
        );
        if (formApiRef.current) {
          formApiRef.current.setValues({ ...getInitValues(), ...data });
          setLoadedTokenId(tokenId);
        }
      } else {
        showError(message);
      }
    } catch (error) {
      if (requestId === tokenLoadRequestRef.current) showError(error);
    } finally {
      if (requestId === tokenLoadRequestRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (formApiRef.current) {
      if (!isEdit) {
        formApiRef.current.setValues(getInitValues());
      }
    }
    loadModels();
    loadGroups();
  }, [props.editingToken.id]);

  useEffect(() => {
    const requestId = ++tokenLoadRequestRef.current;
    setLoadedTokenId(null);
    if (props.visiable) {
      if (isEdit) {
        loadToken(props.editingToken.id, requestId);
      } else {
        setLoading(false);
        formApiRef.current?.setValues(getInitValues());
      }
    } else {
      setLoading(false);
      formApiRef.current?.reset();
    }
    // Closing, changing targets, or unmounting invalidates the whole edit session.
    return () => {
      tokenLoadRequestRef.current += 1;
    };
  }, [props.visiable, props.editingToken.id]);

  const generateRandomSuffix = () => {
    const characters =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < 6; i++) {
      result += characters.charAt(
        Math.floor(Math.random() * characters.length),
      );
    }
    return result;
  };

  const submit = async (values) => {
    // Never save previous/default values under a target that failed to load.
    if (
      !props.visiable ||
      loading ||
      (isEdit && loadedTokenId !== props.editingToken.id)
    ) {
      return;
    }
    setLoading(true);
    if (isEdit) {
      let { tokenCount: _tc, ...localInputs } = values;
      const hasPeriodicQuota = isPeriodicQuota(localInputs.quota_period);
      localInputs.remain_quota = hasPeriodicQuota
        ? 0
        : localInputs.unlimited_quota
          ? 0
          : displayAmountToQuota(localInputs.remain_amount);
      localInputs.quota_period_limit = hasPeriodicQuota
        ? displayAmountToQuota(localInputs.quota_period_limit_amount)
        : 0;
      localInputs.unlimited_quota = hasPeriodicQuota
        ? true
        : localInputs.unlimited_quota;
      localInputs.quota_period = hasPeriodicQuota
        ? localInputs.quota_period
        : '';
      if (!localInputs.unlimited_quota && localInputs.remain_quota <= 0) {
        showError(t('请输入金额'));
        setLoading(false);
        return;
      }
      if (localInputs.expired_time !== -1) {
        let time = Date.parse(localInputs.expired_time);
        if (isNaN(time)) {
          showError(t('过期时间格式错误！'));
          setLoading(false);
          return;
        }
        localInputs.expired_time = Math.ceil(time / 1000);
      }
      localInputs.model_limits = localInputs.model_limits.join(',');
      localInputs.model_limits_enabled = localInputs.model_limits.length > 0;
      localInputs.group = (localInputs.groups || []).join(',');
      delete localInputs.groups;
      if (
        localInputs.group !== 'auto' &&
        localInputs.group.split(',').filter(Boolean).length <= 1
      ) {
        localInputs.cross_group_retry = false;
      }
      let res = await API.put(`/api/token/`, {
        ...localInputs,
        id: parseInt(props.editingToken.id),
      });
      const { success, message } = res.data;
      if (success) {
        showSuccess(t('令牌更新成功！'));
        props.refresh();
        props.handleClose();
      } else {
        showError(t(message));
      }
    } else {
      const count = parseInt(values.tokenCount, 10) || 1;
      let successCount = 0;
      for (let i = 0; i < count; i++) {
        let { tokenCount: _tc, ...localInputs } = values;
        const baseName =
          values.name.trim() === '' ? 'default' : values.name.trim();
        if (i !== 0 || values.name.trim() === '') {
          localInputs.name = `${baseName}-${generateRandomSuffix()}`;
        } else {
          localInputs.name = baseName;
        }
        const hasPeriodicQuota = isPeriodicQuota(localInputs.quota_period);
        localInputs.remain_quota = hasPeriodicQuota
          ? 0
          : localInputs.unlimited_quota
            ? 0
            : displayAmountToQuota(localInputs.remain_amount);
        localInputs.quota_period_limit = hasPeriodicQuota
          ? displayAmountToQuota(localInputs.quota_period_limit_amount)
          : 0;
        localInputs.unlimited_quota = hasPeriodicQuota
          ? true
          : localInputs.unlimited_quota;
        localInputs.quota_period = hasPeriodicQuota
          ? localInputs.quota_period
          : '';
        if (!localInputs.unlimited_quota && localInputs.remain_quota <= 0) {
          showError(t('请输入金额'));
          setLoading(false);
          break;
        }

        if (localInputs.expired_time !== -1) {
          let time = Date.parse(localInputs.expired_time);
          if (isNaN(time)) {
            showError(t('过期时间格式错误！'));
            setLoading(false);
            break;
          }
          localInputs.expired_time = Math.ceil(time / 1000);
        }
        localInputs.model_limits = localInputs.model_limits.join(',');
        localInputs.model_limits_enabled = localInputs.model_limits.length > 0;
        localInputs.group = (localInputs.groups || []).join(',');
        delete localInputs.groups;
        if (
          localInputs.group !== 'auto' &&
          localInputs.group.split(',').filter(Boolean).length <= 1
        ) {
          localInputs.cross_group_retry = false;
        }
        let res = await API.post(`/api/token/`, localInputs);
        const { success, message } = res.data;
        if (success) {
          successCount++;
        } else {
          showError(t(message));
          break;
        }
      }
      if (successCount > 0) {
        showSuccess(t('令牌创建成功，请在列表页面点击复制获取令牌！'));
        props.refresh();
        props.handleClose();
      }
    }
    setLoading(false);
    formApiRef.current?.setValues(getInitValues());
  };

  return (
    <SideSheet
      placement={isEdit ? 'right' : 'left'}
      title={
        <Space>
          {isEdit ? (
            <Tag color='blue' shape='circle'>
              {t('更新')}
            </Tag>
          ) : (
            <Tag color='green' shape='circle'>
              {t('新建')}
            </Tag>
          )}
          <Title heading={4} className='m-0'>
            {isEdit ? t('更新令牌信息') : t('创建新的令牌')}
          </Title>
        </Space>
      }
      bodyStyle={{ padding: '0' }}
      visible={props.visiable}
      width={isMobile ? '100%' : 600}
      footer={
        <div className='flex justify-end bg-semi-color-bg-1'>
          <Space>
            <Button
              theme='solid'
              className='!rounded-lg'
              onClick={() => formApiRef.current?.submitForm()}
              icon={<IconSave />}
              loading={loading}
              disabled={isEdit && loadedTokenId !== props.editingToken.id}
            >
              {t('提交')}
            </Button>
            <Button
              theme='light'
              className='!rounded-lg'
              type='primary'
              onClick={handleCancel}
              icon={<IconClose />}
            >
              {t('取消')}
            </Button>
          </Space>
        </div>
      }
      closeIcon={null}
      onCancel={() => handleCancel()}
    >
      <Spin spinning={loading}>
        <Form
          key={isEdit ? 'edit' : 'new'}
          initValues={getInitValues()}
          getFormApi={(api) => (formApiRef.current = api)}
          onSubmit={submit}
        >
          {({ values }) => (
            <div className='p-2'>
              {/* 基本信息 */}
              <Card className='!rounded-2xl shadow-sm border-0'>
                <div className='flex items-center mb-2'>
                  <Avatar size='small' color='blue' className='mr-2 shadow-md'>
                    <IconKey size={16} />
                  </Avatar>
                  <div>
                    <Text className='text-lg font-medium'>{t('基本信息')}</Text>
                    <div className='text-xs text-semi-color-text-2'>
                      {t('设置令牌的基本信息')}
                    </div>
                  </div>
                </div>
                <Row gutter={12}>
                  <Col span={24}>
                    <Form.Input
                      field='name'
                      label={t('名称')}
                      placeholder={t('请输入名称')}
                      rules={[{ required: true, message: t('请输入名称') }]}
                      showClear
                    />
                  </Col>
                  <Col span={24}>
                    {groups.length > 0 ? (
                      <>
                        <Form.Select
                          field='groups'
                          label={t('令牌分组')}
                          placeholder={t('请选择令牌可用分组')}
                          optionList={groups}
                          renderOptionItem={renderGroupOption}
                          multiple
                          maxTagCount={3}
                          onChange={(value) => {
                            const nextGroups = Array.isArray(value)
                              ? value
                              : value
                                ? [value]
                                : [];
                            if (nextGroups.includes('auto')) {
                              syncGroupValues(['auto']);
                            } else {
                              syncGroupValues(nextGroups);
                            }
                          }}
                          filter={(input, option) => {
                            const q = input.toLowerCase();
                            return (
                              option.value?.toLowerCase().includes(q) ||
                              (typeof option.label === 'string' &&
                                option.label.toLowerCase().includes(q))
                            );
                          }}
                          showClear
                          style={{ width: '100%' }}
                        />
                        <div className='mt-1 text-xs text-semi-color-text-2'>
                          {t(
                            '请求时会按下方顺序使用第一个拥有该模型可用渠道的分组',
                          )}
                        </div>
                        <Form.Input
                          field='group'
                          noLabel
                          style={{ display: 'none' }}
                        />
                      </>
                    ) : (
                      <Form.Select
                        placeholder={t('管理员未设置用户可选分组')}
                        disabled
                        label={t('令牌分组')}
                        style={{ width: '100%' }}
                      />
                    )}
                  </Col>
                  {Array.isArray(values.groups) && values.groups.length > 0 && (
                    <Col span={24}>
                      <div className='flex flex-col gap-1.5'>
                        {values.groups.map((group, index) => {
                          const info = groups.find(
                            (item) => item.value === group,
                          );
                          return (
                            <div
                              key={`${group}-${index}`}
                              className='flex items-center gap-2 rounded-lg border border-semi-color-border bg-semi-color-fill-0 px-3 py-2'
                            >
                              <Text type='tertiary' size='small'>
                                {index + 1}
                              </Text>
                              <div className='min-w-0 flex-1'>
                                <div className='truncate text-sm font-medium'>
                                  {info?.label || group}
                                </div>
                                <div className='truncate text-xs text-semi-color-text-2'>
                                  {group}
                                </div>
                              </div>
                              <Button
                                theme='borderless'
                                type='tertiary'
                                icon={<IconChevronUp />}
                                disabled={index === 0}
                                onClick={() =>
                                  moveGroup(values.groups, index, -1)
                                }
                              />
                              <Button
                                theme='borderless'
                                type='tertiary'
                                icon={<IconChevronDown />}
                                disabled={index === values.groups.length - 1}
                                onClick={() =>
                                  moveGroup(values.groups, index, 1)
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    </Col>
                  )}
                  <Col
                    span={24}
                    style={{
                      display:
                        values.group === 'auto' ||
                        (Array.isArray(values.groups) &&
                          values.groups.length > 1)
                          ? 'block'
                          : 'none',
                    }}
                  >
                    <Form.Switch
                      field='cross_group_retry'
                      label={t('跨分组重试')}
                      size='default'
                      extraText={t(
                        '开启后，当前分组渠道失败时会按顺序尝试下一个分组的渠道',
                      )}
                    />
                  </Col>
                  <Col xs={24} sm={24} md={24} lg={10} xl={10}>
                    <Form.DatePicker
                      field='expired_time'
                      label={t('过期时间')}
                      type='dateTime'
                      placeholder={t('请选择过期时间')}
                      rules={[
                        { required: true, message: t('请选择过期时间') },
                        {
                          validator: (rule, value) => {
                            // 允许 -1 表示永不过期，也允许空值在必填校验时被拦截
                            if (value === -1 || !value)
                              return Promise.resolve();
                            const time = Date.parse(value);
                            if (isNaN(time)) {
                              return Promise.reject(t('过期时间格式错误！'));
                            }
                            if (time <= Date.now()) {
                              return Promise.reject(
                                t('过期时间不能早于当前时间！'),
                              );
                            }
                            return Promise.resolve();
                          },
                        },
                      ]}
                      showClear
                      style={{ width: '100%' }}
                    />
                  </Col>
                  <Col xs={24} sm={24} md={24} lg={14} xl={14}>
                    <Form.Slot label={t('过期时间快捷设置')}>
                      <Space wrap>
                        <Button
                          theme='light'
                          type='primary'
                          onClick={() => setExpiredTime(0, 0, 0, 0)}
                        >
                          {t('永不过期')}
                        </Button>
                        <Button
                          theme='light'
                          type='tertiary'
                          onClick={() => setExpiredTime(1, 0, 0, 0)}
                        >
                          {t('一个月')}
                        </Button>
                        <Button
                          theme='light'
                          type='tertiary'
                          onClick={() => setExpiredTime(0, 1, 0, 0)}
                        >
                          {t('一天')}
                        </Button>
                        <Button
                          theme='light'
                          type='tertiary'
                          onClick={() => setExpiredTime(0, 0, 1, 0)}
                        >
                          {t('一小时')}
                        </Button>
                      </Space>
                    </Form.Slot>
                  </Col>
                  {!isEdit && (
                    <Col span={24}>
                      <Form.InputNumber
                        field='tokenCount'
                        label={t('新建数量')}
                        min={1}
                        extraText={t('批量创建时会在名称后自动添加随机后缀')}
                        rules={[
                          { required: true, message: t('请输入新建数量') },
                        ]}
                        style={{ width: '100%' }}
                      />
                    </Col>
                  )}
                </Row>
              </Card>

              {/* 额度设置 */}
              <Card className='!rounded-2xl shadow-sm border-0'>
                <div className='flex items-center mb-2'>
                  <Avatar size='small' color='green' className='mr-2 shadow-md'>
                    <IconCreditCard size={16} />
                  </Avatar>
                  <div>
                    <Text className='text-lg font-medium'>{t('额度设置')}</Text>
                    <div className='text-xs text-semi-color-text-2'>
                      {t('设置令牌可用额度和数量')}
                    </div>
                  </div>
                </div>
                <Row gutter={12}>
                  <Col span={24}>
                    <Form.Select
                      field='quota_period'
                      label={t('额度模式')}
                      optionList={[
                        { label: t('总额度'), value: 'total' },
                        { label: t('每日额度'), value: 'day' },
                        { label: t('每周额度'), value: 'week' },
                        { label: t('每月额度'), value: 'month' },
                      ]}
                      onChange={(value) => {
                        formApiRef.current?.setValue(
                          'unlimited_quota',
                          value !== 'total',
                        );
                      }}
                      style={{ width: '100%' }}
                    />
                    <div className='text-xs text-semi-color-text-2 mt-1'>
                      {t(
                        '总额度与日、周、月额度只能选择一种，周期额度会自动重置。',
                      )}
                    </div>
                  </Col>
                  {isPeriodicQuota(values.quota_period) ? (
                    <Col span={24}>
                      <Form.InputNumber
                        field='quota_period_limit_amount'
                        label={t('周期额度')}
                        prefix={getCurrencyConfig().symbol}
                        placeholder={t('输入周期额度')}
                        precision={6}
                        min={0}
                        step={0.000001}
                        rules={[
                          { required: true, message: t('请输入周期额度') },
                        ]}
                        style={{ width: '100%' }}
                        showClear
                      />
                    </Col>
                  ) : null}
                  {values.quota_period === 'total' && (
                    <Col span={24}>
                      <Form.InputNumber
                        field='remain_amount'
                        label={t('金额')}
                        prefix={getCurrencyConfig().symbol}
                        placeholder={t('输入金额')}
                        precision={6}
                        disabled={values.unlimited_quota}
                        min={0}
                        step={0.000001}
                        onChange={(val) => {
                          const amount = val === '' || val == null ? 0 : val;
                          formApiRef.current?.setValue('remain_amount', amount);
                          formApiRef.current?.setValue(
                            'remain_quota',
                            displayAmountToQuota(amount),
                          );
                        }}
                        style={{ width: '100%' }}
                        showClear
                      />
                    </Col>
                  )}
                  {values.quota_period === 'total' && (
                    <Col span={24}>
                      <div
                        className='text-xs cursor-pointer mt-1'
                        style={{ color: 'var(--semi-color-text-2)' }}
                        onClick={() => setShowQuotaInput((v) => !v)}
                      >
                        {showQuotaInput
                          ? `▾ ${t('收起原生额度输入')}`
                          : `▸ ${t('使用原生额度输入')}`}
                      </div>
                      <div
                        style={{ display: showQuotaInput ? 'block' : 'none' }}
                        className='mt-2'
                      >
                        <Form.InputNumber
                          field='remain_quota'
                          label={t('额度')}
                          placeholder={t('输入额度')}
                          disabled={values.unlimited_quota}
                          min={0}
                          step={500000}
                          rules={
                            values.unlimited_quota
                              ? []
                              : [{ required: true, message: t('请输入额度') }]
                          }
                          onChange={(val) => {
                            const quota = val === '' || val == null ? 0 : val;
                            formApiRef.current?.setValue('remain_quota', quota);
                            formApiRef.current?.setValue(
                              'remain_amount',
                              Number(quotaToDisplayAmount(quota).toFixed(6)),
                            );
                          }}
                          style={{ width: '100%' }}
                          showClear
                        />
                      </div>
                    </Col>
                  )}
                  {values.quota_period === 'total' && (
                    <Col span={24}>
                      <Form.Switch
                        field='unlimited_quota'
                        label={t('无限额度')}
                        size='default'
                        extraText={t(
                          '令牌的额度仅用于限制令牌本身的最大额度使用量，实际的使用受到账户的剩余额度限制',
                        )}
                      />
                    </Col>
                  )}
                </Row>
              </Card>

              {/* 访问限制 */}
              <Card className='!rounded-2xl shadow-sm border-0'>
                <div className='flex items-center mb-2'>
                  <Avatar
                    size='small'
                    color='purple'
                    className='mr-2 shadow-md'
                  >
                    <IconLink size={16} />
                  </Avatar>
                  <div>
                    <Text className='text-lg font-medium'>{t('访问限制')}</Text>
                    <div className='text-xs text-semi-color-text-2'>
                      {t('设置令牌的访问限制')}
                    </div>
                  </div>
                </div>
                <Row gutter={12}>
                  <Col span={24}>
                    <Form.Select
                      field='model_limits'
                      label={t('模型限制列表')}
                      placeholder={t(
                        '请选择该令牌支持的模型，留空支持所有模型',
                      )}
                      multiple
                      optionList={models}
                      extraText={t('非必要，不建议启用模型限制')}
                      filter={selectFilter}
                      autoClearSearchValue={false}
                      searchPosition='dropdown'
                      showClear
                      style={{ width: '100%' }}
                    />
                  </Col>
                  <Col span={24}>
                    <Form.TextArea
                      field='allow_ips'
                      label={t('IP白名单（支持CIDR表达式）')}
                      placeholder={t('允许的IP，一行一个，不填写则不限制')}
                      autosize
                      rows={1}
                      extraText={t(
                        '请勿过度信任此功能，IP可能被伪造，请配合nginx和cdn等网关使用',
                      )}
                      showClear
                      style={{ width: '100%' }}
                    />
                  </Col>
                </Row>
              </Card>
            </div>
          )}
        </Form>
      </Spin>
    </SideSheet>
  );
};

export default EditTokenModal;
