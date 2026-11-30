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
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPane } from '@douyinfe/semi-ui';
import { auditRequest } from './api';
import Rules from './Rules';
import Records from './Records';
import '../../styles/enterprise-content-audit.css';
export default function ContentAudit() {
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    auditRequest('/policy')
      .then((value) => {
        if (alive) setData(value);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  if (!data)
    return (
      <div className='classic-console-page classic-audit-page'>
        <header className='classic-audit-page-header'>
          <h1>{t('Content audit')}</h1>
        </header>
        <p role='status' className='classic-audit-status'>
          {failed
            ? t(
                'Content audit is unavailable or disabled by the administrator.',
              )
            : t('Loading...')}
        </p>
      </div>
    );
  return (
    <div className='classic-console-page classic-audit-page'>
      <header className='classic-audit-page-header'>
        <h1>{t('Content audit')}</h1>
      </header>
      {/* Keep policy guidance available without letting repeated notices crowd
          the actual rule editor. No audit or enforcement behavior changes. */}
      <details className='classic-audit-guide'>
        <summary>{t('使用说明')}</summary>
        <div className='classic-audit-guide-content'>
          <p>
            {t(
              'Your rules and hit details are private to your account and encrypted at rest. We will do our best to protect the security of your data. Do not send secrets to the network.',
            )}
          </p>
          <p>
            {t(
              'Records expire after {{days}} days; cleanup runs every 10 minutes.',
              { days: data.retention_days },
            )}
          </p>
          <p>
            {t(
              'Audits text in Chat, Responses (HTTP/WebSocket), Messages, Gemini and supported text fields. Images, audio and file contents are not scanned. Realtime audio is unavailable while your audit policy is active.',
            )}
          </p>
        </div>
      </details>
      <section className='classic-audit-panel'>
        <Tabs
          className='classic-audit-tabs'
          type='line'
          defaultActiveKey='rules'
          keepDOM={false}
        >
          <TabPane itemKey='rules' tab={t('My rules')}>
            <Rules
              data={data}
              onSaved={(policy) => setData({ ...data, policy })}
            />
          </TabPane>
          <TabPane itemKey='records' tab={t('Hit records')}>
            <Records />
          </TabPane>
        </Tabs>
      </section>
    </div>
  );
}
/*
Copyright (C) 2023-2026 QuantumNous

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
