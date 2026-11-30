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
import {
  Banner,
  Button,
  Checkbox,
  Empty,
  Input,
  Modal,
  Pagination,
  Spin,
  Table,
  TextArea,
  Typography,
} from '@douyinfe/semi-ui';
import { ArrowLeft, Download, Plus, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getPaymentMethodDisplayName } from '../../components/topup/paymentMethodSettings';
import { API, showError, showSuccess } from '../../helpers';
import { getUserIdFromLocalStorage } from '../../helpers/utils';
import { useIsMobile } from '../../hooks/common/useIsMobile';
import InvoiceDetails, { InvoiceStatusTag } from './InvoiceDetails';
import {
  BANK_NAME_MAX_LENGTH,
  INVOICE_REMARK_MAX_LENGTH,
  INVOICE_TITLE_MAX_LENGTH,
  TAXPAYER_ID_MAX_LENGTH,
  clampInvoiceText,
  DEFAULT_PAGE_SIZE,
  formatInvoiceMoney,
  formatInvoiceTime,
  getInvoiceErrorMessage,
} from './invoice';
import './user-invoice.css';

const { Text } = Typography;

const UserInvoiceCenter = () => {
  const { t, i18n } = useTranslation();
  const isMobile = useIsMobile();
  // The classic workflow starts with records; keep draft state outside the views.
  const [view, setView] = useState('history');
  const viewRef = useRef(null);
  const [subscriptions, setSubscriptions] = useState([]);
  const [applications, setApplications] = useState([]);
  const [expandedApplicationIds, setExpandedApplicationIds] = useState([]);
  const [applicationsTotal, setApplicationsTotal] = useState(0);
  const [applicationPage, setApplicationPage] = useState(1);
  const [applicationPageSize, setApplicationPageSize] =
    useState(DEFAULT_PAGE_SIZE);
  const [effectiveApplicationDay, setEffectiveApplicationDay] = useState(25);
  const [applicationOpen, setApplicationOpen] = useState(false);
  const [identityEligible, setIdentityEligible] = useState(true);
  const [lookbackDays, setLookbackDays] = useState(null);
  const [monthlyLimit, setMonthlyLimit] = useState(1);
  const [remainingApplications, setRemainingApplications] = useState(0);
  const [selected, setSelected] = useState([]);
  const [form, setForm] = useState({
    invoice_title: '',
    taxpayer_id: '',
    bank_name: '',
    remark: '',
  });
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);
  const loadRequestRef = useRef(0);
  const invoiceDefaultsKey = `invoice-form-defaults-${getUserIdFromLocalStorage()}`;

  useEffect(() => {
    viewRef.current?.focus();
  }, [view]);

  const loadData = async (
    nextPage = applicationPage,
    nextPageSize = applicationPageSize,
  ) => {
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    try {
      const response = await API.get('/api/user/invoice', {
        params: { p: nextPage, size: nextPageSize },
        skipErrorHandler: true,
      });
      if (requestId !== loadRequestRef.current) return;
      if (!response.data?.success) {
        showError(
          getInvoiceErrorMessage(response, t, t('Failed to load invoice data')),
        );
        return;
      }
      const data = response.data.data || {};
      setHasLoaded(true);
      setSubscriptions(data.subscriptions || []);
      setApplications(data.applications || []);
      setExpandedApplicationIds((current) =>
        current.filter((id) =>
          (data.applications || []).some(
            (application) => application.id === id,
          ),
        ),
      );
      setApplicationsTotal(
        Number(data.applications_total ?? data.applications?.length ?? 0),
      );
      setApplicationPage(Number(data.page || nextPage));
      setApplicationPageSize(Number(data.size || nextPageSize));
      setEffectiveApplicationDay(
        Number(data.application_effective_day || data.application_day || 25),
      );
      setApplicationOpen(data.application_open === true);
      setIdentityEligible(data.identity_eligible !== false);
      setLookbackDays(data.lookback_days ?? null);
      setMonthlyLimit(Number(data.monthly_limit || 1));
      setRemainingApplications(
        Math.max(0, Number(data.remaining_applications || 0)),
      );
      setSelected((current) => {
        const eligibleSubscriptions = data.subscriptions || [];
        const eligibleSelected = current.filter((id) =>
          eligibleSubscriptions.some((item) => item.id === id),
        );
        const currency = eligibleSubscriptions.find((item) =>
          eligibleSelected.includes(item.id),
        )?.paid_currency;
        return currency
          ? eligibleSelected.filter(
              (id) =>
                eligibleSubscriptions.find((item) => item.id === id)
                  ?.paid_currency === currency,
            )
          : [];
      });
    } catch (error) {
      if (requestId === loadRequestRef.current) {
        showError(
          getInvoiceErrorMessage(error, t, t('Failed to load invoice data')),
        );
      }
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem(invoiceDefaultsKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        setForm((current) => ({
          ...current,
          invoice_title: clampInvoiceText(
            parsed.invoice_title,
            INVOICE_TITLE_MAX_LENGTH,
          ),
          taxpayer_id: String(parsed.taxpayer_id || '')
            .toUpperCase()
            .slice(0, TAXPAYER_ID_MAX_LENGTH),
          bank_name: clampInvoiceText(parsed.bank_name, BANK_NAME_MAX_LENGTH),
          remark: clampInvoiceText(parsed.remark, INVOICE_REMARK_MAX_LENGTH),
        }));
      }
    } catch (_) {
      localStorage.removeItem(invoiceDefaultsKey);
    }
    loadData(1, DEFAULT_PAGE_SIZE);
    return () => {
      loadRequestRef.current += 1;
    };
  }, []);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectedSubscriptions = useMemo(
    () => subscriptions.filter((item) => selectedSet.has(item.id)),
    [selectedSet, subscriptions],
  );
  const selectedCurrency = selectedSubscriptions[0]?.paid_currency || '';
  const availableCurrencyCount = useMemo(
    () => new Set(subscriptions.map((item) => item.paid_currency)).size,
    [subscriptions],
  );
  const totalMicros = useMemo(
    () =>
      selectedSubscriptions.reduce(
        (sum, item) => sum + Number(item.paid_amount_micros || 0),
        0,
      ),
    [selectedSubscriptions],
  );
  let disabledReason = '';
  if (!identityEligible) {
    disabledReason = t(
      'Invoice center is only available for university or enterprise users.',
    );
  } else if (!applicationOpen) {
    disabledReason = t(
      'Invoice applications are accepted only on day {{day}} of each month.',
      { day: effectiveApplicationDay },
    );
  } else if (remainingApplications === 0) {
    disabledReason = t(
      "You have reached this month's invoice application limit.",
    );
  }

  const updateTextField = (field, maxLength) => (value) => {
    setForm((current) => ({
      ...current,
      [field]: clampInvoiceText(value, maxLength),
    }));
  };

  const updateTaxpayerId = (value) => {
    setForm((current) => ({
      ...current,
      taxpayer_id: String(value || '')
        .replace(/[^a-zA-Z0-9]/g, '')
        .toUpperCase()
        .slice(0, TAXPAYER_ID_MAX_LENGTH),
    }));
  };

  // Desktop and mobile selection share the same currency rule and draft.
  const updateSelectedPurchases = (keys) => {
    const nextKeys = keys.map(Number);
    const nextSubscriptions = subscriptions.filter((item) =>
      nextKeys.includes(item.id),
    );
    const nextCurrencies = new Set(
      nextSubscriptions.map((item) => item.paid_currency),
    );
    if (nextCurrencies.size <= 1) {
      setSelected(nextKeys);
      return;
    }
    const currency = selectedCurrency || nextSubscriptions[0]?.paid_currency;
    setSelected(
      nextSubscriptions
        .filter((item) => item.paid_currency === currency)
        .map((item) => item.id),
    );
    showError(t('Each invoice application can include only one currency.'));
  };

  const submitApplication = async () => {
    const invoiceTitle = form.invoice_title.trim();
    if (!invoiceTitle) {
      showError(t('Enter the full invoice title'));
      return;
    }
    const taxpayerId = form.taxpayer_id.trim();
    if (!taxpayerId) {
      showError(t('Enter the taxpayer ID'));
      return;
    }
    if (selected.length === 0) {
      showError(t('Select at least one eligible subscription.'));
      return;
    }
    if (
      selectedSubscriptions.length !== selected.length ||
      new Set(selectedSubscriptions.map((item) => item.paid_currency)).size !==
        1
    ) {
      showError(t('Each invoice application can include only one currency.'));
      return;
    }
    const selectedItems = selectedSubscriptions;
    const payload = {
      invoice_title: invoiceTitle,
      taxpayer_id: taxpayerId,
      bank_name: form.bank_name.trim(),
      remark: form.remark.trim(),
      subscription_ids: selectedItems
        .filter((item) => item.item_type !== 'redemption_recharge')
        .map((item) => item.id),
      redemption_ids: selectedItems
        .filter((item) => item.item_type === 'redemption_recharge')
        .map((item) => item.redemption_id)
        .filter((id) => Number.isInteger(id) && id > 0),
    };
    Modal.confirm({
      title: t('确认操作'),
      content: (
        <div>
          <p>
            {t(
              'Please verify the invoice details carefully. Completed invoices cannot be changed or reissued.',
            )}
          </p>
          <p>
            <strong>{t('Invoice title')}:</strong> {invoiceTitle}
          </p>
          <p>
            <strong>{t('Taxpayer ID')}:</strong> {taxpayerId}
          </p>
          <p>
            <strong>{t('Invoiceable amount')}:</strong>{' '}
            {formatInvoiceMoney(
              selectedSubscriptions.reduce(
                (sum, item) => sum + item.paid_amount_micros,
                0,
              ),
              selectedItems[0]?.paid_currency,
              i18n.resolvedLanguage,
            )}
          </p>
        </div>
      ),
      okText: t('Apply for invoice'),
      cancelText: t('Cancel'),
      onOk: async () => {
        setSubmitting(true);
        try {
          const response = await API.post('/api/user/invoice/apply', payload, {
            skipErrorHandler: true,
          });
          if (!response.data?.success) {
            showError(
              getInvoiceErrorMessage(
                response,
                t,
                t('Failed to submit invoice application'),
              ),
            );
            return;
          }
          showSuccess(t('Invoice application submitted'));
          localStorage.setItem(
            invoiceDefaultsKey,
            JSON.stringify({
              ...form,
              invoice_title: invoiceTitle,
              taxpayer_id: taxpayerId,
            }),
          );
          setSelected([]);
          setForm({
            invoice_title: '',
            taxpayer_id: '',
            bank_name: '',
            remark: '',
          });
          // Only a successful submission leaves the form and opens its progress.
          setView('history');
          await loadData(1, applicationPageSize);
        } catch (error) {
          showError(
            getInvoiceErrorMessage(
              error,
              t,
              t('Failed to submit invoice application'),
            ),
          );
        } finally {
          setSubmitting(false);
        }
      },
    });
  };

  const downloadInvoice = async (application) => {
    setDownloadingId(application.id);
    try {
      const response = await API.get(
        `/api/user/invoice/${application.id}/download`,
        {
          responseType: 'blob',
          headers: { 'New-Api-User': String(getUserIdFromLocalStorage()) },
          skipErrorHandler: true,
        },
      );
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `invoice-${application.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      showError(
        getInvoiceErrorMessage(error, t, t('Failed to download invoice')),
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const purchaseTitle = (record) => {
    if (record.item_type === 'redemption_recharge') {
      return t('Redemption code balance recharge');
    }
    if (record.item_type === 'top_up') {
      return (
        getPaymentMethodDisplayName(
          record.payment_method || '',
          record.payment_method_name || record.plan_title,
          [],
          t,
        ) || t('Balance recharge')
      );
    }
    return record.plan_title || t('Subscription');
  };

  const subscriptionColumns = [
    {
      title: t('Eligible purchases'),
      dataIndex: 'plan_title',
      render: (value, record) => {
        return (
          <Text className='classic-invoice-purchase-title'>
            {purchaseTitle(record)}
          </Text>
        );
      },
    },
    {
      title: t('Purchased at'),
      dataIndex: 'created_at',
      render: formatInvoiceTime,
    },
    {
      title: t('Invoiceable amount'),
      dataIndex: 'paid_amount_micros',
      align: 'right',
      render: (value, subscription) => (
        <Text strong>
          {formatInvoiceMoney(
            value,
            subscription.paid_currency,
            i18n.resolvedLanguage,
          )}
        </Text>
      ),
    },
  ];

  const applicationColumns = [
    {
      title: t('Application'),
      width: 220,
      render: (_, application) => (
        <div className='classic-invoice-record-id'>
          <Text strong>#{application.id}</Text>
          <div>{formatInvoiceTime(application.created_at)}</div>
        </div>
      ),
    },
    {
      title: t('Invoice title'),
      dataIndex: 'invoice_title',
      render: (value) => (
        <Text className='classic-invoice-title-text'>{value}</Text>
      ),
    },
    {
      title: t('Amount'),
      dataIndex: 'total_amount_micros',
      width: 160,
      align: 'right',
      render: (value, application) =>
        formatInvoiceMoney(value, application.currency, i18n.resolvedLanguage),
    },
    {
      title: t('Status'),
      dataIndex: 'status',
      width: 120,
      render: (status) => <InvoiceStatusTag status={status} t={t} />,
    },
    {
      title: t('Actions'),
      width: 230,
      fixed: 'right',
      render: (_, application) => (
        <div className='classic-invoice-record-actions'>
          <Button
            size='small'
            theme='borderless'
            aria-expanded={expandedApplicationIds.includes(application.id)}
            aria-controls={`invoice-details-${application.id}`}
            onClick={() =>
              setExpandedApplicationIds((current) =>
                current.includes(application.id)
                  ? current.filter((id) => id !== application.id)
                  : [...current, application.id],
              )
            }
          >
            {t('View details')}
          </Button>
          {application.status === 'completed' && application.pdf_name && (
            <Button
              size='small'
              theme='borderless'
              icon={<Download size={15} aria-hidden='true' />}
              loading={downloadingId === application.id}
              onClick={() => downloadInvoice(application)}
            >
              {t('Download PDF')}
            </Button>
          )}
        </div>
      ),
    },
  ];

  const applicationPagination = {
    currentPage: applicationPage,
    pageSize: applicationPageSize,
    total: applicationsTotal,
    showSizeChanger: true,
    pageSizeOpts: [10, 20, 50, 100],
    onPageChange: (nextPage) => loadData(nextPage, applicationPageSize),
    onPageSizeChange: (nextPageSize) => loadData(1, nextPageSize),
  };

  return (
    <div className='classic-console-page classic-invoice-page'>
      <header className='classic-invoice-page-header'>
        <h1>{t('Invoice Center')}</h1>
        <div className='classic-invoice-page-actions'>
          {view === 'history' ? (
            <Button
              theme='solid'
              type='primary'
              icon={<Plus size={16} />}
              disabled={loading}
              onClick={() => setView('new')}
            >
              {t('New invoice application')}
            </Button>
          ) : (
            <Button
              icon={<ArrowLeft size={16} />}
              disabled={submitting}
              onClick={() => setView('history')}
            >
              {t('Back to invoice history')}
            </Button>
          )}
          <Button
            icon={<RefreshCw size={16} aria-hidden='true' />}
            type='tertiary'
            theme='outline'
            loading={loading}
            onClick={() => loadData(applicationPage, applicationPageSize)}
          >
            {t('Refresh')}
          </Button>
        </div>
      </header>

      <dl className='classic-invoice-policy'>
        <div>
          <dt>{t('Application day of each month')}</dt>
          <dd>
            {hasLoaded
              ? t('Day {{day}} of each month', { day: effectiveApplicationDay })
              : '—'}
          </dd>
        </div>
        <div>
          <dt>{t('Invoiceable period')}</dt>
          <dd>
            {!hasLoaded || lookbackDays === null
              ? '—'
              : t('Past {{days}} days', { days: lookbackDays })}
          </dd>
        </div>
        <div>
          <dt>{t('Remaining applications this month')}</dt>
          <dd>
            {hasLoaded ? remainingApplications : '—'}
            {hasLoaded && <span> / {monthlyLimit}</span>}
          </dd>
        </div>
      </dl>

      <section
        ref={viewRef}
        tabIndex={-1}
        aria-label={
          view === 'new'
            ? t('New invoice application')
            : t('Application history')
        }
        className='invoice-workflow-view classic-invoice-surface'
      >
        <Spin spinning={loading}>
          {view === 'new' ? (
            <>
              <div className='classic-invoice-section-heading'>
                <h2>{t('Invoice details')}</h2>
                <p>
                  {t(
                    'Verify all invoice information carefully. Completed invoices cannot be changed or reissued.',
                  )}
                </p>
              </div>

              <div className='classic-invoice-form'>
                <label>
                  <Text strong>
                    {t('Invoice title')}
                    <span aria-hidden='true' className='ml-1 text-red-500'>
                      *
                    </span>
                  </Text>
                  <Input
                    required
                    aria-label={t('Invoice title')}
                    value={form.invoice_title}
                    onChange={updateTextField(
                      'invoice_title',
                      INVOICE_TITLE_MAX_LENGTH,
                    )}
                    placeholder={t('Enter the full invoice title')}
                    showClear
                  />
                </label>
                <label>
                  <Text strong>
                    {t('Taxpayer ID')}
                    <span aria-hidden='true' className='ml-1 text-red-500'>
                      *
                    </span>
                  </Text>
                  <Input
                    required
                    aria-label={t('Taxpayer ID')}
                    value={form.taxpayer_id}
                    onChange={updateTaxpayerId}
                    placeholder={t('Letters and numbers only')}
                    showClear
                  />
                </label>
                <label className='classic-invoice-field-wide'>
                  <Text strong>{t('Bank name')}</Text>
                  <Input
                    aria-label={t('Bank name')}
                    value={form.bank_name}
                    onChange={updateTextField(
                      'bank_name',
                      BANK_NAME_MAX_LENGTH,
                    )}
                    placeholder={t('Optional bank account name')}
                    showClear
                  />
                </label>
                <label className='classic-invoice-field-wide'>
                  <Text strong>{t('Remark')}</Text>
                  <TextArea
                    aria-label={t('Remark')}
                    value={form.remark}
                    onChange={updateTextField(
                      'remark',
                      INVOICE_REMARK_MAX_LENGTH,
                    )}
                    placeholder={t('Optional invoice notes')}
                    autosize={{ minRows: 3, maxRows: 6 }}
                    showClear
                  />
                  <div className='classic-invoice-character-count'>
                    {Array.from(form.remark).length}/{INVOICE_REMARK_MAX_LENGTH}
                  </div>
                </label>
              </div>

              <div className='classic-invoice-section-heading classic-invoice-purchases-heading'>
                <h2>
                  {t('Eligible purchases')}
                  <span>{subscriptions.length}</span>
                </h2>
                {availableCurrencyCount > 1 && (
                  <p>
                    {t(
                      'Each invoice application can include only one currency.',
                    )}
                  </p>
                )}
              </div>
              {disabledReason ? (
                <Banner
                  type='warning'
                  description={disabledReason}
                  closeIcon={null}
                  className='classic-invoice-restriction'
                />
              ) : null}
              {isMobile ? (
                <div className='classic-invoice-purchase-options'>
                  {subscriptions.map((subscription) => (
                    <Checkbox
                      key={subscription.id}
                      className='classic-invoice-purchase-option'
                      checked={selectedSet.has(subscription.id)}
                      disabled={Boolean(
                        selectedCurrency &&
                        subscription.paid_currency !== selectedCurrency,
                      )}
                      onChange={(event) =>
                        updateSelectedPurchases(
                          event.target.checked
                            ? [...selected, subscription.id]
                            : selected.filter((id) => id !== subscription.id),
                        )
                      }
                    >
                      <span className='classic-invoice-purchase-name'>
                        {purchaseTitle(subscription)}
                      </span>
                      <span className='classic-invoice-purchase-date'>
                        {formatInvoiceTime(subscription.created_at)}
                      </span>
                      <strong>
                        {formatInvoiceMoney(
                          subscription.paid_amount_micros,
                          subscription.paid_currency,
                          i18n.resolvedLanguage,
                        )}
                      </strong>
                    </Checkbox>
                  ))}
                  {subscriptions.length === 0 && (
                    <Empty description={t('No eligible subscriptions')} />
                  )}
                </div>
              ) : (
                <Table
                  className='classic-invoice-purchase-table'
                  columns={subscriptionColumns}
                  dataSource={subscriptions}
                  rowKey='id'
                  rowSelection={{
                    selectedRowKeys: selected,
                    getCheckboxProps: (subscription) => ({
                      disabled: Boolean(
                        selectedCurrency &&
                        subscription.paid_currency !== selectedCurrency,
                      ),
                      title:
                        selectedCurrency &&
                        subscription.paid_currency !== selectedCurrency
                          ? t(
                              'Each invoice application can include only one currency.',
                            )
                          : undefined,
                    }),
                    onChange: updateSelectedPurchases,
                  }}
                  pagination={false}
                  style={{ width: '100%' }}
                  scroll={{ x: '100%' }}
                  empty={<Empty description={t('No eligible subscriptions')} />}
                />
              )}
              <div className='classic-invoice-submit-bar'>
                <div aria-live='polite'>
                  <span>{t('Invoiceable amount')}</span>
                  <span>
                    {t('已选择 {{selected}} / {{total}}', {
                      selected: selected.length,
                      total: subscriptions.length,
                    })}
                  </span>
                  <strong>
                    {formatInvoiceMoney(
                      totalMicros,
                      selectedCurrency,
                      i18n.resolvedLanguage,
                    )}
                  </strong>
                </div>
                <Button
                  theme='solid'
                  type='primary'
                  loading={submitting}
                  disabled={
                    Boolean(disabledReason) ||
                    selected.length === 0 ||
                    !form.invoice_title.trim() ||
                    submitting
                  }
                  onClick={submitApplication}
                >
                  {t('Apply for invoice')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className='classic-invoice-section-heading classic-invoice-history-heading'>
                <h2>
                  {t('Application history')} <span>{applicationsTotal}</span>
                </h2>
              </div>
              {isMobile ? (
                <>
                  <div className='classic-invoice-mobile-records'>
                    {applications.map((application) => (
                      <article
                        key={application.id}
                        className='classic-invoice-mobile-record'
                      >
                        <header>
                          <strong>#{application.id}</strong>
                          <InvoiceStatusTag status={application.status} t={t} />
                        </header>
                        <h3>{application.invoice_title}</h3>
                        <dl>
                          <div>
                            <dt>{t('Amount')}</dt>
                            <dd>
                              {formatInvoiceMoney(
                                application.total_amount_micros,
                                application.currency,
                                i18n.resolvedLanguage,
                              )}
                            </dd>
                          </div>
                          <div>
                            <dt>{t('Submitted at')}</dt>
                            <dd>{formatInvoiceTime(application.created_at)}</dd>
                          </div>
                        </dl>
                        <details>
                          <summary>{t('Invoice application details')}</summary>
                          <InvoiceDetails application={application} t={t} />
                        </details>
                        {application.status === 'completed' &&
                          application.pdf_name && (
                            <Button
                              className='classic-invoice-mobile-download'
                              icon={<Download size={16} aria-hidden='true' />}
                              loading={downloadingId === application.id}
                              onClick={() => downloadInvoice(application)}
                            >
                              {t('Download PDF')}
                            </Button>
                          )}
                      </article>
                    ))}
                    {applications.length === 0 && (
                      <Empty description={t('No invoice applications')} />
                    )}
                  </div>
                  <Pagination
                    {...applicationPagination}
                    className='classic-invoice-pagination'
                  />
                </>
              ) : (
                <Table
                  className='classic-invoice-history-table'
                  columns={applicationColumns}
                  dataSource={applications}
                  rowKey='id'
                  hideExpandedColumn
                  expandedRowKeys={expandedApplicationIds}
                  expandedRowRender={(application) => (
                    <div id={`invoice-details-${application.id}`}>
                      <InvoiceDetails application={application} t={t} />
                    </div>
                  )}
                  pagination={applicationPagination}
                  style={{ width: '100%' }}
                  scroll={{ x: '100%' }}
                  empty={<Empty description={t('No invoice applications')} />}
                />
              )}
            </>
          )}
        </Spin>
      </section>
    </div>
  );
};

export default UserInvoiceCenter;
