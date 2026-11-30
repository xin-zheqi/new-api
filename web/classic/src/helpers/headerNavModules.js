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

export function parseHeaderNavModules(raw) {
  try {
    const modules = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return modules && typeof modules === 'object' && !Array.isArray(modules)
      ? modules
      : {};
  } catch {
    return {};
  }
}

export function isImmersiveHome(status, pathname) {
  if (pathname !== '/') return false;

  try {
    const raw = status?.HeaderNavModules;
    const modules = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const value = modules?.homeImmersive;
    return (
      value === true ||
      value === 1 ||
      (typeof value === 'string' &&
        ['true', '1'].includes(value.trim().toLowerCase()))
    );
  } catch {
    return false;
  }
}
