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
import { API } from '../../helpers/api';

export async function getUpstreamRiskRecords(query, page, signal) {
  const params = new URLSearchParams(query);
  params.set('page', String(page));
  params.set('page_size', '20');
  const response = await API.get(`/api/upstream-risk?${params}`, {
    signal,
    disableDuplicate: true,
    skipErrorHandler: true,
  });
  if (!response.data.success) throw new Error(response.data.message);
  return response.data.data;
}

export async function getUpstreamRiskDownload(path, signal) {
  const response = await API.get(path, {
    adapter: 'fetch',
    responseType: 'stream',
    signal,
    timeout: 0,
    disableDuplicate: true,
    skipErrorHandler: true,
    validateStatus: (status) =>
      (status >= 200 && status < 300) || status === 413,
  });
  if (response.status === 413) {
    await response.data?.cancel?.();
    throw new Error('Export is too large; narrow the filters and try again');
  }
  const contentType = String(response.headers['content-type'] || '');
  if (
    !response.data?.getReader ||
    (!contentType.includes('application/zip') &&
      !contentType.includes('text/plain'))
  ) {
    await response.data?.cancel?.();
    throw new Error('Unable to download upstream risk records');
  }
  const disposition = String(response.headers['content-disposition'] || '');
  const match = /filename="?([^";]+)"?/.exec(disposition);
  const filename = match?.[1]?.replace(/[\\/:*?"<>|\r\n]/g, '_') || '';
  return { stream: response.data, filename, contentType };
}
