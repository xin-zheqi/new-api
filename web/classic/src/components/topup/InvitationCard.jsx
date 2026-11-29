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
import { Button, Input } from '@douyinfe/semi-ui';
import { Copy } from 'lucide-react';

const InvitationCard = ({
  t,
  userState,
  renderQuota,
  setOpenTransfer,
  affLink,
  handleAffLinkClick,
  complianceConfirmed = true,
}) => {
  return (
    <aside
      className='classic-wallet-invitation'
      aria-labelledby='wallet-invitation-title'
    >
      <h2 id='wallet-invitation-title'>{t('邀请奖励')}</h2>
      <dl className='classic-wallet-rewards'>
        <div className='classic-wallet-reward-balance'>
          <dt>{t('待使用收益')}</dt>
          <dd>{renderQuota(userState?.user?.aff_quota || 0)}</dd>
        </div>
        <div>
          <dt>{t('总收益')}</dt>
          <dd>{renderQuota(userState?.user?.aff_history_quota || 0)}</dd>
        </div>
        <div>
          <dt>{t('邀请人数')}</dt>
          <dd>{userState?.user?.aff_count || 0}</dd>
        </div>
      </dl>
      <Button
        block
        theme='outline'
        disabled={!complianceConfirmed || !(userState?.user?.aff_quota > 0)}
        onClick={() => setOpenTransfer(true)}
      >
        {t('划转到余额')}
      </Button>
      {!complianceConfirmed && (
        <p className='classic-wallet-compliance'>
          {t('邀请奖励划转已禁用，管理员需先确认合规声明。')}
        </p>
      )}
      <div className='classic-wallet-invite-link'>
        <label htmlFor='wallet-invitation-link'>{t('邀请链接')}</label>
        <Input id='wallet-invitation-link' value={affLink} readOnly />
        <Button icon={<Copy size={15} />} onClick={handleAffLinkClick}>
          {t('复制')}
        </Button>
      </div>
      <details className='classic-wallet-reward-help'>
        <summary>{t('奖励说明')}</summary>
        <ul>
          <li>{t('邀请好友注册，好友充值后您可获得相应奖励')}</li>
          <li>{t('通过划转功能将奖励额度转入到您的账户余额中')}</li>
          <li>{t('邀请的好友越多，获得的奖励越多')}</li>
        </ul>
      </details>
    </aside>
  );
};

export default InvitationCard;
