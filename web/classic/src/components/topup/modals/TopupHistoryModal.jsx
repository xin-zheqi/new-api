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
import React, { useState, useEffect, useMemo, useId } from 'react';
import {
  Modal,
  Table,
  Badge,
  Typography,
  Toast,
  Empty,
  Button,
  Input,
  Tag,
  Select,
  DatePicker,
  Switch,
  Pagination,
} from '@douyinfe/semi-ui';
import EmptyStateIllustration from '../../common/ui/EmptyStateIllustration';
import { Coins } from 'lucide-react';
import { IconSearch } from '@douyinfe/semi-icons';
import {
  API,
  formatPaymentAmount,
  isSupportedCurrencyCode,
  timestamp2string,
} from '../../../helpers';
import { isAdmin, isRoot } from '../../../helpers/utils';
import { useIsMobile } from '../../../hooks/common/useIsMobile';
import { getPaymentMethodDisplayName } from '../paymentMethodSettings';
import './topup-history.css';
const { Text } = Typography;
const DEFAULT_MANUAL_CURRENCY = 'CNY';

// 状态映射配置
const STATUS_CONFIG = {
  success: { type: 'success', key: '成功' },
  pending: { type: 'warning', key: '待支付' },
  failed: { type: 'danger', key: '失败' },
  expired: { type: 'danger', key: '已过期' },
};

// 支付方式映射
const PAYMENT_METHOD_MAP = {
  stripe: 'Stripe',
  creem: 'Creem',
  waffo: 'Waffo',
  alipay: '支付宝',
  wxpay: '微信',
  wechat_native_v3: '微信支付',
  balance: 'Balance Purchase',
};

const toUnixSeconds = (value) => {
  if (!value) return 0;
  const date = value instanceof Date ? value : new Date(value);
  const timestamp = date.getTime();
  if (!Number.isFinite(timestamp)) return 0;
  return Math.floor(timestamp / 1000);
};

const TopupHistoryModal = ({
  visible,
  onCancel,
  t,
  paymentMethodSettings = [],
}) => {
  const [loading, setLoading] = useState(false);
  const [topups, setTopups] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [keyword, setKeyword] = useState('');
  const [dateRange, setDateRange] = useState([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [manualModalVisible, setManualModalVisible] = useState(false);
  const [manualCreating, setManualCreating] = useState(false);
  const [manualUsersLoading, setManualUsersLoading] = useState(false);
  const [manualUsers, setManualUsers] = useState([]);
  const [manualUserKeyword, setManualUserKeyword] = useState('');
  const [manualForm, setManualForm] = useState({
    user_id: undefined,
    payment_method: 'bank_transfer',
    amount: 1,
    money: 0,
    currency: DEFAULT_MANUAL_CURRENCY,
    invoice_amount: 0,
    invoice_currency: DEFAULT_MANUAL_CURRENCY,
    create_time: new Date(),
    credit_balance: false,
  });
  const isMobile = useIsMobile();
  const statusLabelId = useId();

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');

    const loadTopups = async () => {
      try {
        const base = isAdmin() ? '/api/user/topup' : '/api/user/topup/self';
        const startTime = toUnixSeconds(dateRange?.[0]);
        const endTime = toUnixSeconds(dateRange?.[1]);
        const qs =
          `p=${page}&page_size=${pageSize}` +
          (keyword ? `&keyword=${encodeURIComponent(keyword)}` : '') +
          (startTime ? `&start_time=${startTime}` : '') +
          (endTime ? `&end_time=${endTime}` : '') +
          (statusFilter !== 'all' ? `&status=${statusFilter}` : '');
        const endpoint = `${base}?${qs}`;
        const res = await API.get(endpoint, {
          signal: controller.signal,
          // Reopening must not reuse a request cancelled by the previous session.
          disableDuplicate: true,
          skipErrorHandler: true,
        });
        if (controller.signal.aborted) return;
        const { success, message, data } = res.data;
        if (success) {
          setTopups(data.items || []);
          setTotal(data.total || 0);
        } else {
          throw new Error(message || t('加载失败'));
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error.response
          ? t('加载账单失败')
          : error.message || t('加载账单失败');
        setTopups([]);
        setTotal(0);
        setLoadError(message);
        Toast.error({ content: message });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    loadTopups();
    // Ignore late successes and failures when filters change or the modal closes.
    return () => controller.abort();
  }, [
    visible,
    page,
    pageSize,
    keyword,
    dateRange,
    statusFilter,
    refreshVersion,
    t,
  ]);

  const handlePageChange = (currentPage) => {
    setPage(currentPage);
  };

  const handlePageSizeChange = (currentPageSize) => {
    setPageSize(currentPageSize);
    setPage(1);
  };

  const handleSearch = (event) => {
    event.preventDefault();
    setKeyword(keywordDraft.trim());
    setPage(1);
    setRefreshVersion((version) => version + 1);
  };

  const handleDateRangeChange = (value) => {
    setDateRange(value || []);
    setPage(1);
  };

  const handleStatusFilterChange = (value) => {
    setStatusFilter(value || 'all');
    setPage(1);
  };

  // 管理员补单
  const handleAdminComplete = async (tradeNo) => {
    try {
      const res = await API.post('/api/user/topup/complete', {
        trade_no: tradeNo,
      });
      const { success, message } = res.data;
      if (success) {
        Toast.success({ content: t('补单成功') });
        setRefreshVersion((version) => version + 1);
      } else {
        Toast.error({ content: message || t('补单失败') });
      }
    } catch (e) {
      Toast.error({ content: t('补单失败') });
    }
  };

  const confirmAdminComplete = (tradeNo) => {
    Modal.confirm({
      title: t('确认补单'),
      content: t('是否将该订单标记为成功并为用户入账？'),
      onOk: () => handleAdminComplete(tradeNo),
    });
  };

  const resetManualForm = () => {
    setManualForm({
      user_id: undefined,
      payment_method: 'bank_transfer',
      amount: 1,
      money: 0,
      currency: DEFAULT_MANUAL_CURRENCY,
      invoice_amount: 0,
      invoice_currency: DEFAULT_MANUAL_CURRENCY,
      create_time: new Date(),
      credit_balance: false,
    });
    setManualUserKeyword('');
  };

  const openManualModal = () => {
    resetManualForm();
    setManualModalVisible(true);
  };

  const closeManualModal = () => {
    setManualModalVisible(false);
    resetManualForm();
  };

  const loadManualUsers = async () => {
    setManualUsersLoading(true);
    try {
      const keyword = manualUserKeyword.trim();
      const endpoint = keyword
        ? `/api/user/search?keyword=${encodeURIComponent(keyword)}&p=1&page_size=20`
        : '/api/user/?p=1&page_size=20';
      const res = await API.get(endpoint);
      const { success, data } = res.data;
      setManualUsers(success ? data.items || [] : []);
    } catch (e) {
      setManualUsers([]);
    } finally {
      setManualUsersLoading(false);
    }
  };

  useEffect(() => {
    if (!manualModalVisible) return;
    const timer = setTimeout(loadManualUsers, 250);
    return () => clearTimeout(timer);
  }, [manualModalVisible, manualUserKeyword]);

  const getManualCreateTimestamp = () => {
    const value = manualForm.create_time;
    const date = value instanceof Date ? value : new Date(value);
    const timestamp = Math.floor(date.getTime() / 1000);
    return Number.isFinite(timestamp) ? timestamp : 0;
  };

  const handleCreateManualTopup = async () => {
    const payload = {
      user_id: Number(manualForm.user_id || 0),
      payment_method: String(manualForm.payment_method || '').trim(),
      amount: Number(manualForm.amount || 0),
      money: Number(manualForm.money || 0),
      currency: String(manualForm.currency || '')
        .trim()
        .toUpperCase(),
      invoice_amount: Number(manualForm.invoice_amount || 0),
      invoice_currency: String(manualForm.invoice_currency || '')
        .trim()
        .toUpperCase(),
      create_time: getManualCreateTimestamp(),
      credit_balance: !!manualForm.credit_balance,
    };
    if (
      payload.user_id <= 0 ||
      !payload.payment_method ||
      !Number.isSafeInteger(payload.amount) ||
      payload.amount <= 0 ||
      !Number.isFinite(payload.money) ||
      payload.money < 0 ||
      !Number.isFinite(payload.invoice_amount) ||
      payload.invoice_amount < 0 ||
      payload.create_time <= 0
    ) {
      Toast.error({ content: t('请完整填写充值记录信息') });
      return;
    }
    if (payload.payment_method.length > 50) {
      Toast.error({ content: t('支付方式不能超过 50 个字符') });
      return;
    }
    if (!isSupportedCurrencyCode(payload.currency)) {
      Toast.error({ content: t('支付币种无效') });
      return;
    }
    if (
      payload.invoice_amount > 0 &&
      !isSupportedCurrencyCode(payload.invoice_currency)
    ) {
      Toast.error({ content: t('请填写开票币种') });
      return;
    }

    setManualCreating(true);
    try {
      const res = await API.post('/api/user/topup/manual', payload);
      const { success, message } = res.data;
      if (success) {
        Toast.success({ content: t('创建充值记录成功') });
        closeManualModal();
        setRefreshVersion((version) => version + 1);
      } else {
        Toast.error({ content: message || t('创建充值记录失败') });
      }
    } catch (e) {
      Toast.error({ content: t('创建充值记录失败') });
    } finally {
      setManualCreating(false);
    }
  };

  // 渲染状态徽章
  const renderStatusBadge = (status) => {
    const config = STATUS_CONFIG[status] || { type: 'primary', key: status };
    return (
      <span className='flex items-center gap-2'>
        <Badge dot type={config.type} />
        <span>{t(config.key)}</span>
      </span>
    );
  };

  // 渲染支付方式
  const renderPaymentMethod = (pm) => {
    const fallbackName = PAYMENT_METHOD_MAP[pm] || pm || '-';
    return (
      <Text>
        {getPaymentMethodDisplayName(
          pm,
          fallbackName,
          paymentMethodSettings,
          t,
        )}
      </Text>
    );
  };

  const isSubscriptionTopup = (record) => {
    const tradeNo = (record?.trade_no || '').toLowerCase();
    return (
      record?.source === 'subscription' ||
      (!record?.source &&
        Number(record?.amount || 0) === 0 &&
        tradeNo.startsWith('sub'))
    );
  };

  // 检查是否为管理员
  const userIsAdmin = useMemo(() => isAdmin(), []);
  const userIsRoot = useMemo(() => isRoot(), []);

  const columns = useMemo(() => {
    const baseColumns = [
      ...(userIsAdmin
        ? [
            {
              title: t('用户ID'),
              dataIndex: 'user_id',
              key: 'user_id',
              width: 80,
              render: (userId) => <Text>{userId ?? '-'}</Text>,
            },
          ]
        : []),
      {
        title: t('订单号'),
        dataIndex: 'trade_no',
        key: 'trade_no',
        width: 250,
        render: (text) => (
          <Text className='classic-topup-history-order' copyable>
            {text}
          </Text>
        ),
      },
      {
        title: t('支付方式'),
        dataIndex: 'payment_method',
        key: 'payment_method',
        width: 130,
        render: renderPaymentMethod,
      },
      {
        title: t('充值额度'),
        dataIndex: 'amount',
        key: 'amount',
        width: 120,
        render: (amount, record) => {
          if (isSubscriptionTopup(record)) {
            return (
              <Tag color='purple' shape='circle' size='small'>
                {t('订阅套餐')}
              </Tag>
            );
          }
          return (
            <span className='flex items-center gap-1'>
              <Coins size={16} />
              <Text>{amount}</Text>
            </span>
          );
        },
      },
      {
        title: t('支付金额'),
        dataIndex: 'money',
        key: 'money',
        width: 130,
        render: (money, record) => (
          <Text className='classic-topup-history-amount'>
            {formatPaymentAmount(money, record.currency)}
          </Text>
        ),
      },
      {
        title: t('状态'),
        dataIndex: 'status',
        key: 'status',
        width: 100,
        render: renderStatusBadge,
      },
    ];

    // 管理员才显示操作列
    if (userIsAdmin) {
      baseColumns.push({
        title: t('操作'),
        key: 'action',
        width: 90,
        render: (_, record) => {
          const actions = [];
          if (record.status === 'pending') {
            actions.push(
              <Button
                key='complete'
                size='small'
                type='primary'
                theme='outline'
                onClick={() => confirmAdminComplete(record.trade_no)}
              >
                {t('补单')}
              </Button>,
            );
          }
          return actions.length > 0 ? <>{actions}</> : null;
        },
      });
    }

    baseColumns.push({
      title: t('创建时间'),
      dataIndex: 'create_time',
      key: 'create_time',
      width: 180,
      render: (time) => timestamp2string(time),
    });

    return baseColumns;
  }, [t, userIsAdmin, paymentMethodSettings]);

  return (
    <>
      <Modal
        title={t('充值账单')}
        className='classic-topup-history'
        visible={visible}
        onCancel={onCancel}
        footer={null}
        width={isMobile ? 'calc(100% - 24px)' : 1080}
        style={{ maxWidth: 'calc(100% - 24px)' }}
      >
        <div className='classic-topup-history-toolbar'>
          <form
            className='classic-topup-history-filters'
            onSubmit={handleSearch}
          >
            <div className='classic-topup-history-search'>
              <Input
                prefix={<IconSearch />}
                placeholder={t('订单号')}
                aria-label={t('订单号')}
                value={keywordDraft}
                onChange={setKeywordDraft}
                showClear
              />
              <Button htmlType='submit' theme='solid' type='primary'>
                {t('查询')}
              </Button>
            </div>
            <DatePicker
              className='classic-topup-history-date'
              type='dateTimeRange'
              value={dateRange}
              onChange={handleDateRangeChange}
              showClear
              placeholder={[t('开始时间'), t('结束时间')]}
            />
            <Select
              className='classic-topup-history-status'
              aria-labelledby={statusLabelId}
              value={statusFilter}
              onChange={handleStatusFilterChange}
            >
              <Select.Option value='all'>{t('全部状态')}</Select.Option>
              <Select.Option value='success'>{t('成功')}</Select.Option>
              <Select.Option value='pending'>{t('待支付')}</Select.Option>
              <Select.Option value='failed'>{t('失败')}</Select.Option>
              <Select.Option value='expired'>{t('已过期')}</Select.Option>
            </Select>
            <span id={statusLabelId} className='sr-only'>
              {t('状态')}
            </span>
          </form>
          {userIsRoot && (
            <Button type='primary' onClick={openManualModal}>
              {t('创建充值记录')}
            </Button>
          )}
        </div>
        <Table
          columns={columns}
          dataSource={topups}
          loading={loading}
          rowKey='id'
          scroll={{ x: userIsAdmin ? 1080 : 910 }}
          pagination={false}
          size='small'
          empty={
            <Empty
              image={<EmptyStateIllustration />}
              darkModeImage={<EmptyStateIllustration />}
              description={loadError || t('暂无充值记录')}
              style={{ padding: 30 }}
            />
          }
        />
        <div className='classic-topup-history-pagination'>
          <Pagination
            currentPage={page}
            pageSize={pageSize}
            total={total}
            showSizeChanger
            pageSizeOpts={[10, 20, 50, 100]}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            preventPageChangeOnPageSizeChange
            disabled={loading}
          />
        </div>
      </Modal>

      {userIsRoot && (
        <Modal
          title={t('创建充值记录')}
          visible={manualModalVisible}
          onCancel={closeManualModal}
          onOk={handleCreateManualTopup}
          confirmLoading={manualCreating}
          okText={t('创建')}
          cancelText={t('取消')}
          size={isMobile ? 'full-width' : 'medium'}
        >
          <div className='flex flex-col gap-4'>
            <div>
              <Text strong>{t('用户')}</Text>
              <Input
                className='mt-2'
                prefix={<IconSearch />}
                placeholder={t('搜索用户ID或用户名')}
                value={manualUserKeyword}
                onChange={setManualUserKeyword}
                showClear
              />
              <Select
                className='mt-2 w-full'
                placeholder={manualUsersLoading ? t('加载中') : t('选择用户')}
                value={manualForm.user_id}
                onChange={(value) =>
                  setManualForm({ ...manualForm, user_id: value })
                }
                loading={manualUsersLoading}
                filter
              >
                {manualUsers.map((user) => (
                  <Select.Option key={user.id} value={user.id}>
                    {`ID ${user.id} · ${user.username}`}
                  </Select.Option>
                ))}
              </Select>
            </div>

            <div>
              <Text strong>{t('支付方式')}</Text>
              <Input
                className='mt-2'
                value={manualForm.payment_method}
                onChange={(value) =>
                  setManualForm({ ...manualForm, payment_method: value })
                }
                placeholder='bank_transfer'
              />
            </div>

            <div>
              <Text strong>{t('充值额度')}</Text>
              <Input
                className='mt-2'
                type='number'
                min={1}
                value={manualForm.amount}
                onChange={(value) =>
                  setManualForm({ ...manualForm, amount: value })
                }
              />
            </div>

            <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
              <div>
                <Text strong>{t('支付金额')}</Text>
                <Input
                  className='mt-2'
                  type='number'
                  min={0}
                  step={0.000001}
                  value={manualForm.money}
                  onChange={(value) =>
                    setManualForm({ ...manualForm, money: value })
                  }
                />
              </div>
              <div>
                <Text strong>{t('支付币种')}</Text>
                <Input
                  className='mt-2'
                  maxLength={3}
                  value={manualForm.currency}
                  onChange={(value) =>
                    setManualForm({
                      ...manualForm,
                      currency: value.toUpperCase(),
                    })
                  }
                  placeholder={DEFAULT_MANUAL_CURRENCY}
                />
              </div>
            </div>

            <div className='grid grid-cols-1 gap-3 md:grid-cols-2'>
              <div>
                <Text strong>{t('开票金额')}</Text>
                <Input
                  className='mt-2'
                  type='number'
                  min={0}
                  step={0.000001}
                  value={manualForm.invoice_amount}
                  onChange={(value) =>
                    setManualForm({ ...manualForm, invoice_amount: value })
                  }
                />
                <Text type='tertiary' size='small'>
                  {t('0 表示不可开票')}
                </Text>
              </div>
              <div>
                <Text strong>{t('开票币种')}</Text>
                <Input
                  className='mt-2'
                  maxLength={3}
                  value={manualForm.invoice_currency}
                  onChange={(value) =>
                    setManualForm({
                      ...manualForm,
                      invoice_currency: value.toUpperCase(),
                    })
                  }
                  placeholder={DEFAULT_MANUAL_CURRENCY}
                />
              </div>
            </div>

            <div>
              <Text strong>{t('创建时间')}</Text>
              <DatePicker
                className='mt-2 w-full'
                type='dateTime'
                value={manualForm.create_time}
                onChange={(value) =>
                  setManualForm({
                    ...manualForm,
                    create_time: value || new Date(),
                  })
                }
              />
            </div>

            <div className='flex items-center justify-between rounded border p-3'>
              <div className='flex flex-col'>
                <Text strong>{t('同步增加余额')}</Text>
                <Text type='tertiary' size='small'>
                  {t('开启后会立即为用户增加余额')}
                </Text>
              </div>
              <Switch
                checked={manualForm.credit_balance}
                onChange={(checked) =>
                  setManualForm({ ...manualForm, credit_balance: checked })
                }
              />
            </div>
          </div>
        </Modal>
      )}
    </>
  );
};

export default TopupHistoryModal;
