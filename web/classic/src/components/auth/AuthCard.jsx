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

// Keep presentation shared across password and OAuth flows; authentication
// state and provider availability remain owned by the existing forms.
const AuthCard = (props) => (
  <section className='classic-auth-card' aria-labelledby='classic-auth-title'>
    <header className='classic-auth-heading'>
      <div className='classic-auth-brand'>
        <img src={props.logo} alt={props.systemName} />
        <h2>{props.systemName}</h2>
      </div>
      <h1 id='classic-auth-title'>{props.title}</h1>
    </header>
    <div className='classic-auth-body'>{props.children}</div>
  </section>
);

export default AuthCard;
