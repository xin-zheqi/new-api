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
import { Plus, Copy } from 'lucide-react';

const RedemptionsActions = ({
  selectedKeys,
  setEditingRedemption,
  setShowEdit,
  batchCopyRedemptions,
  batchDeleteRedemptions,
  t,
}) => {
  // Add new redemption code
  const handleAddRedemption = () => {
    setEditingRedemption({
      id: undefined,
    });
    setShowEdit(true);
  };

  return (
    <div className='classic-redemption-actions'>
      <Button
        type='primary'
        theme='solid'
        icon={<Plus size={16} />}
        onClick={handleAddRedemption}
        size='default'
      >
        {t('添加兑换码')}
      </Button>

      {selectedKeys.length > 0 && (
        <div className='classic-redemption-selection'>
          <span>{t('{{count}} selected', { count: selectedKeys.length })}</span>
          <Button
            type='tertiary'
            icon={<Copy size={14} />}
            onClick={batchCopyRedemptions}
            size='default'
          >
            {t('复制所选兑换码到剪贴板')}
          </Button>
        </div>
      )}

      {/* Cleanup affects every invalid code, independently of row selection. */}
      <Button
        type='danger'
        theme='borderless'
        onClick={batchDeleteRedemptions}
        size='default'
      >
        {t('清除失效兑换码')}
      </Button>
    </div>
  );
};

export default RedemptionsActions;
