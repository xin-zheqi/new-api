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

import React from 'react';
import { Button } from '@douyinfe/semi-ui';
import { RefreshCw, Search } from 'lucide-react';

const DashboardHeader = ({
  getGreeting,
  greetingVisible,
  showSearchModal,
  refresh,
  loading,
  t,
}) => {
  return (
    <div className='classic-dashboard-header flex items-center justify-between mb-4'>
      <h2
        className='text-2xl font-semibold text-semi-color-text-0 transition-opacity duration-300'
        style={{ opacity: greetingVisible ? 1 : 0 }}
      >
        {getGreeting}
      </h2>
      <div className='flex gap-3'>
        <Button
          type='tertiary'
          theme='outline'
          icon={<Search size={16} />}
          onClick={showSearchModal}
          className='classic-toolbar-button'
          aria-label={t('搜索条件')}
          title={t('搜索条件')}
        />
        <Button
          type='tertiary'
          theme='outline'
          icon={<RefreshCw size={16} />}
          onClick={refresh}
          loading={loading}
          className='classic-toolbar-button'
          aria-label={t('刷新')}
          title={t('刷新')}
        />
      </div>
    </div>
  );
};

export default DashboardHeader;
