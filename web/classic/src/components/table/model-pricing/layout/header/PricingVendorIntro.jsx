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

import React, { memo, useMemo, useState } from 'react';
import { Modal } from '@douyinfe/semi-ui';
import { getLobeHubIcon } from '../../../../../helpers/lobeHubIcon';
import SearchActions from './SearchActions';

const PricingVendorIntro = memo(
  ({
    filterVendor,
    models = [],
    allModels = [],
    t,
    isMobile = false,
    ...searchProps
  }) => {
    const [descModalVisible, setDescModalVisible] = useState(false);
    const vendor = useMemo(() => {
      const source = allModels.length > 0 ? allModels : models;
      return source.find((model) => model.vendor_name === filterVendor);
    }, [allModels, models, filterVendor]);

    const isAllVendors = filterVendor === 'all';
    const isUnknownVendor = filterVendor === 'unknown';
    if (!isAllVendors && !isUnknownVendor && !vendor) return null;

    let title;
    let description;
    if (isAllVendors) {
      title = t('全部供应商');
      description = t('查看所有可用的AI模型供应商，包括众多知名供应商的模型。');
    } else if (isUnknownVendor) {
      title = t('未知供应商');
      description = t(
        '包含来自未知或未标明供应商的AI模型，这些模型可能来自小型供应商或开源项目。',
      );
    } else {
      title = vendor.vendor_name;
      description =
        vendor.vendor_description ||
        t('该供应商提供多种AI模型，适用于不同的应用场景。');
    }

    return (
      <section className='classic-catalog-header'>
        <div className='classic-catalog-intro'>
          <div className='classic-catalog-heading'>
            {vendor?.vendor_icon && (
              <span className='classic-catalog-vendor-icon' aria-hidden='true'>
                {getLobeHubIcon(vendor.vendor_icon, 28)}
              </span>
            )}
            <h1>{title}</h1>
            <span className='classic-catalog-count'>
              {t('共 {{count}} 个模型', { count: models.length })}
            </span>
          </div>
          <button
            type='button'
            className='classic-catalog-description'
            onClick={() => setDescModalVisible(true)}
          >
            {description}
          </button>
        </div>
        <div className='classic-catalog-actions'>
          <SearchActions {...searchProps} isMobile={isMobile} t={t} />
        </div>
        <Modal
          title={t('供应商介绍')}
          visible={descModalVisible}
          onCancel={() => setDescModalVisible(false)}
          footer={null}
          width={isMobile ? '95%' : 600}
          bodyStyle={{
            maxHeight: isMobile ? '70vh' : '60vh',
            overflowY: 'auto',
          }}
        >
          <div className='classic-catalog-description-full'>{description}</div>
        </Modal>
      </section>
    );
  },
);

PricingVendorIntro.displayName = 'PricingVendorIntro';

export default PricingVendorIntro;
