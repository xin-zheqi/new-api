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

import React, { useId, useRef } from 'react';
import { Select, Switch } from '@douyinfe/semi-ui';

const PricingDisplaySettings = ({
  showWithRecharge,
  setShowWithRecharge,
  currency,
  setCurrency,
  siteDisplayType,
  showRatio,
  setShowRatio,
  viewMode,
  setViewMode,
  tokenUnit,
  setTokenUnit,
  includeViewMode = true,
  loading = false,
  t,
}) => {
  const containerRef = useRef(null);
  const currencyLabelId = useId();
  const supportsCurrencyDisplay = siteDisplayType !== 'TOKENS';

  // The toolbar and filter dialog share these controls and the original state setters.
  return (
    <div className='space-y-4 mb-4' ref={containerRef}>
      <div className='font-semibold text-semi-color-text-0'>
        {t('显示设置')}
      </div>
      {supportsCurrencyDisplay && (
        <label className='flex items-center justify-between gap-4 text-semi-color-text-1'>
          <span>{t('充值价格显示')}</span>
          <Switch
            aria-label={t('充值价格显示')}
            checked={showWithRecharge}
            onChange={setShowWithRecharge}
            disabled={loading}
          />
        </label>
      )}
      {supportsCurrencyDisplay && showWithRecharge && (
        <div className='flex items-center justify-between gap-4 text-semi-color-text-1'>
          <span id={currencyLabelId}>{t('货币单位')}</span>
          <Select
            aria-labelledby={currencyLabelId}
            value={currency}
            onChange={setCurrency}
            disabled={loading}
            style={{ width: 150 }}
            getPopupContainer={() => containerRef.current}
            optionList={[
              { value: 'USD', label: 'USD ($)' },
              { value: 'CNY', label: 'CNY (¥)' },
              { value: 'CUSTOM', label: t('自定义货币') },
            ]}
          />
        </div>
      )}
      <label className='flex items-center justify-between gap-4 text-semi-color-text-1'>
        <span>{t('显示倍率')}</span>
        <Switch
          aria-label={t('显示倍率')}
          checked={showRatio}
          onChange={setShowRatio}
          disabled={loading}
        />
      </label>
      {includeViewMode && (
        <label className='flex items-center justify-between gap-4 text-semi-color-text-1'>
          <span>{t('表格视图')}</span>
          <Switch
            aria-label={t('表格视图')}
            checked={viewMode === 'table'}
            onChange={(checked) => setViewMode(checked ? 'table' : 'card')}
            disabled={loading}
          />
        </label>
      )}
      <label className='flex items-center justify-between gap-4 text-semi-color-text-1'>
        <span>{t('按K显示单位')}</span>
        <Switch
          aria-label={t('按K显示单位')}
          checked={tokenUnit === 'K'}
          onChange={(checked) => setTokenUnit(checked ? 'K' : 'M')}
          disabled={loading}
        />
      </label>
    </div>
  );
};

export default PricingDisplaySettings;
