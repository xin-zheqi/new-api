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

import React, { memo, useCallback, useState } from 'react';
import { Input, Button, Popover } from '@douyinfe/semi-ui';
import {
  IconSearch,
  IconCopy,
  IconFilter,
  IconSetting,
} from '@douyinfe/semi-icons';
import PricingDisplaySettings from '../../filter/PricingDisplaySettings';

const SearchActions = memo(
  ({
    selectedRowKeys = [],
    copyText,
    handleChange,
    handleCompositionStart,
    handleCompositionEnd,
    isMobile = false,
    searchValue = '',
    setShowFilterModal,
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
    t,
  }) => {
    const [showDisplaySettings, setShowDisplaySettings] = useState(false);

    const handleCopyClick = useCallback(() => {
      if (copyText && selectedRowKeys.length > 0) {
        copyText(selectedRowKeys);
      }
    }, [copyText, selectedRowKeys]);

    const handleFilterClick = useCallback(() => {
      setShowFilterModal?.(true);
    }, [setShowFilterModal]);

    const handleViewModeToggle = useCallback(() => {
      setViewMode?.(viewMode === 'table' ? 'card' : 'table');
    }, [viewMode, setViewMode]);

    return (
      <div className='flex flex-wrap items-center gap-2 w-full'>
        <div className='flex-1 min-w-40'>
          <Input
            prefix={<IconSearch />}
            placeholder={t('模糊搜索模型名称')}
            value={searchValue}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onChange={handleChange}
            showClear
          />
        </div>

        <Button
          theme='solid'
          type='primary'
          icon={<IconCopy />}
          onClick={handleCopyClick}
          disabled={selectedRowKeys.length === 0}
        >
          {t('复制')}
          {selectedRowKeys.length > 0 && ` (${selectedRowKeys.length})`}
        </Button>

        <div className='flex flex-wrap items-center gap-2 max-sm:w-full'>
          {isMobile && (
            <Button
              theme='outline'
              type='tertiary'
              icon={<IconFilter />}
              onClick={handleFilterClick}
            >
              {t('筛选')}
            </Button>
          )}
          <Button
            theme={viewMode === 'table' ? 'light' : 'outline'}
            type={viewMode === 'table' ? 'primary' : 'tertiary'}
            onClick={handleViewModeToggle}
            aria-pressed={viewMode === 'table'}
          >
            {t('表格视图')}
          </Button>
          {/* Share the existing pricing controls; this layout does not own price calculations. */}
          <Popover
            trigger='click'
            clickTriggerToHide
            position='bottomRight'
            visible={showDisplaySettings}
            onVisibleChange={setShowDisplaySettings}
            showArrow={false}
            content={
              <div
                role='dialog'
                aria-label={t('显示设置')}
                className='p-4'
                style={{ width: 300, maxWidth: 'calc(100vw - 32px)' }}
              >
                <PricingDisplaySettings
                  showWithRecharge={showWithRecharge}
                  setShowWithRecharge={setShowWithRecharge}
                  currency={currency}
                  setCurrency={setCurrency}
                  siteDisplayType={siteDisplayType}
                  showRatio={showRatio}
                  setShowRatio={setShowRatio}
                  viewMode={viewMode}
                  setViewMode={setViewMode}
                  tokenUnit={tokenUnit}
                  setTokenUnit={setTokenUnit}
                  includeViewMode={false}
                  t={t}
                />
              </div>
            }
          >
            <Button
              theme='outline'
              type='tertiary'
              icon={<IconSetting />}
              aria-haspopup='dialog'
              aria-expanded={showDisplaySettings}
            >
              {t('显示设置')}
            </Button>
          </Popover>
        </div>
      </div>
    );
  },
);

SearchActions.displayName = 'SearchActions';

export default SearchActions;
