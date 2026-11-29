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

const documentLines = (
  <>
    <rect
      x='26'
      y='22'
      width='68'
      height='76'
      rx='4'
      fill='var(--semi-color-bg-0)'
      stroke='var(--semi-color-border)'
    />
    <path d='M26 42h68' stroke='var(--semi-color-border)' />
    <path
      d='M38 32h20M38 56h44M38 68h32M38 80h20'
      stroke='var(--semi-color-text-3)'
      strokeLinecap='round'
    />
  </>
);

// Classic enterprise presentation: neutral line art replaces decorative scenes.
// The Empty component owns the accessible description; this SVG is decorative.
const EmptyStateIllustration = (props) => (
  <svg
    xmlns='http://www.w3.org/2000/svg'
    viewBox='0 0 120 120'
    width='72'
    height='72'
    fill='none'
    strokeWidth='1.5'
    className={props.className}
    style={props.style}
    aria-hidden='true'
    focusable='false'
  >
    {documentLines}
  </svg>
);

export default EmptyStateIllustration;
