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

import React, { memo } from 'react';
import { Skeleton } from '@douyinfe/semi-ui';

const PricingVendorIntroSkeleton = memo(() => (
  <div className='classic-catalog-header' aria-hidden='true'>
    <div className='classic-catalog-intro'>
      <Skeleton.Title active style={{ width: 180, height: 28 }} />
      <Skeleton.Paragraph
        active
        rows={1}
        style={{ maxWidth: 520, marginTop: 12 }}
      />
    </div>
    <div className='classic-catalog-actions'>
      <Skeleton.Title active style={{ width: '100%', height: 32 }} />
    </div>
  </div>
));

PricingVendorIntroSkeleton.displayName = 'PricingVendorIntroSkeleton';

export default PricingVendorIntroSkeleton;
