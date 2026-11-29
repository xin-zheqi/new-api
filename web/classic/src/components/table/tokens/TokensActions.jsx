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

import React, { useState } from 'react';
import { Button } from '@douyinfe/semi-ui';
import { Plus, Copy, Trash2 } from 'lucide-react';
import { showError } from '../../../helpers';
import CopyTokensModal from './modals/CopyTokensModal';
import DeleteTokensModal from './modals/DeleteTokensModal';

const TokensActions = ({
  selectedKeys,
  setEditingToken,
  setShowEdit,
  batchCopyTokens,
  batchDeleteTokens,
  t,
}) => {
  // Modal states
  const [showCopyModal, setShowCopyModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  // Handle copy selected tokens with options
  const handleCopySelectedTokens = () => {
    if (selectedKeys.length === 0) {
      showError(t('请至少选择一个令牌！'));
      return;
    }
    setShowCopyModal(true);
  };

  // Handle delete selected tokens with confirmation
  const handleDeleteSelectedTokens = () => {
    if (selectedKeys.length === 0) {
      showError(t('请至少选择一个令牌！'));
      return;
    }
    setShowDeleteModal(true);
  };

  // Handle delete confirmation
  const handleConfirmDelete = () => {
    batchDeleteTokens();
    setShowDeleteModal(false);
  };

  return (
    <>
      <div className='classic-token-actions flex flex-wrap gap-2'>
        <Button
          type='primary'
          theme='solid'
          icon={<Plus size={16} />}
          className='flex-1 md:flex-initial'
          onClick={() => {
            setEditingToken({
              id: undefined,
            });
            setShowEdit(true);
          }}
          size='default'
        >
          {t('添加令牌')}
        </Button>

        {/* Selection actions retain the original confirmation/export handlers;
            only their visibility changes in the user workspace. */}
        {selectedKeys.length > 0 && (
          <div className='classic-selection-actions flex flex-wrap items-center gap-2'>
            <span className='text-semi-color-text-1 text-sm'>
              {t('{{count}} selected', { count: selectedKeys.length })}
            </span>
            <Button
              type='tertiary'
              icon={<Copy size={14} />}
              className='flex-1 md:flex-initial'
              onClick={handleCopySelectedTokens}
              size='default'
            >
              {t('复制所选令牌')}
            </Button>

            <Button
              type='danger'
              theme='borderless'
              icon={<Trash2 size={14} />}
              className='w-full md:w-auto'
              onClick={handleDeleteSelectedTokens}
              size='default'
            >
              {t('删除所选令牌')}
            </Button>
          </div>
        )}
      </div>

      <CopyTokensModal
        visible={showCopyModal}
        onCancel={() => setShowCopyModal(false)}
        batchCopyTokens={batchCopyTokens}
        t={t}
      />

      <DeleteTokensModal
        visible={showDeleteModal}
        onCancel={() => setShowDeleteModal(false)}
        onConfirm={handleConfirmDelete}
        selectedKeys={selectedKeys}
        t={t}
      />
    </>
  );
};

export default TokensActions;
