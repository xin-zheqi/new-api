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
import { Avatar, Card, Tag } from '@douyinfe/semi-ui';
import { isRoot, isAdmin, renderQuota } from '../../../../helpers';

const UserInfoHeader = ({ t, userState }) => {
  const user = userState?.user;
  const username = user?.username || '—';
  let role = t('普通用户');
  if (isRoot()) {
    role = t('超级管理员');
  } else if (isAdmin()) {
    role = t('管理员');
  }

  return (
    <Card className='classic-personal-profile'>
      <div className='classic-personal-profile-identity'>
        <Avatar size='large' color='grey'>
          {user?.username?.slice(0, 2).toUpperCase() || '—'}
        </Avatar>
        <div className='classic-personal-profile-details'>
          <h2 className='classic-personal-profile-name' title={username}>
            {username}
          </h2>
          <div className='classic-personal-profile-meta'>
            <Tag color='grey' size='small'>
              {role}
            </Tag>
            <span>ID: {user?.id ?? '—'}</span>
          </div>
        </div>
      </div>
      {/* One semantic summary adapts to every viewport without duplicate values. */}
      <dl className='classic-personal-profile-stats'>
        <div className='classic-personal-profile-stat classic-personal-profile-balance'>
          <dt>{t('当前余额')}</dt>
          <dd>{renderQuota(user?.quota ?? 0)}</dd>
        </div>
        <div className='classic-personal-profile-stat'>
          <dt>{t('历史消耗')}</dt>
          <dd>{renderQuota(user?.used_quota ?? 0)}</dd>
        </div>
        <div className='classic-personal-profile-stat'>
          <dt>{t('请求次数')}</dt>
          <dd>{user?.request_count ?? 0}</dd>
        </div>
        <div className='classic-personal-profile-stat'>
          <dt>{t('用户分组')}</dt>
          <dd title={user?.group || t('默认')}>{user?.group || t('默认')}</dd>
        </div>
      </dl>
    </Card>
  );
};

export default UserInfoHeader;
