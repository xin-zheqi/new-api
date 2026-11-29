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
import { Fragment, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatTimestamp } from '@/lib/format'

import type { UpstreamRiskRecord } from './types'

export function UpstreamRiskTable(props: {
  records: UpstreamRiskRecord[]
  downloading: boolean
  onDownload: (record: UpstreamRiskRecord) => void
}) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState<number | null>(null)
  return (
    <div className='overflow-hidden rounded-lg border'>
      <Table className='min-w-[1080px]'>
        <TableHeader>
          <TableRow>
            <TableHead>{t('Time')}</TableHead>
            <TableHead>{t('User')}</TableHead>
            <TableHead>{t('Token')}</TableHead>
            <TableHead>{t('Channel')}</TableHead>
            <TableHead>{t('Model')}</TableHead>
            <TableHead>{t('Status')}</TableHead>
            <TableHead>{t('Request ID')}</TableHead>
            <TableHead>{t('Actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.records.map((row) => (
            <Fragment key={row.id}>
              <TableRow>
                <TableCell className='whitespace-nowrap'>
                  {formatTimestamp(row.created_at)}
                </TableCell>
                <TableCell>
                  <div className='max-w-36 truncate'>{row.username || '—'}</div>
                </TableCell>
                <TableCell>
                  <div className='max-w-36 truncate'>
                    {row.token_name || '—'}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='max-w-36 truncate'>
                    {row.channel_name || '—'}
                  </div>
                  <div className='text-muted-foreground text-xs'>
                    #{row.channel_id}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='max-w-44 truncate' title={row.model_name}>
                    {row.model_name || '—'}
                  </div>
                  <div className='text-muted-foreground max-w-44 truncate text-xs'>
                    {row.endpoint}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant='destructive'>
                    {row.status_code === 0 ? 'WebSocket' : row.status_code}
                  </Badge>
                  {!row.capture_complete && (
                    <div className='mt-1'>
                      <Badge variant='outline'>{t('Incomplete capture')}</Badge>
                    </div>
                  )}
                  <div className='text-muted-foreground mt-1 text-xs'>
                    {row.error_code}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='max-w-40 truncate font-mono text-xs'>
                    {row.request_id || '—'}
                  </div>
                  <div className='text-muted-foreground text-xs'>
                    {row.client_ip}
                  </div>
                </TableCell>
                <TableCell>
                  <div className='flex gap-1'>
                    <Button
                      size='sm'
                      variant='ghost'
                      aria-expanded={expanded === row.id}
                      aria-controls={`response-${row.id}`}
                      onClick={() =>
                        setExpanded(expanded === row.id ? null : row.id)
                      }
                    >
                      {t('Response')}
                    </Button>
                    <Button
                      size='sm'
                      variant='outline'
                      disabled={props.downloading}
                      onClick={() => props.onDownload(row)}
                    >
                      {t('Download TXT')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
              {expanded === row.id && (
                <TableRow id={`response-${row.id}`}>
                  <TableCell colSpan={8}>
                    <pre className='bg-muted max-h-48 max-w-full overflow-auto rounded-md p-3 text-xs break-all whitespace-pre-wrap'>
                      {row.error_message || '—'}
                    </pre>
                  </TableCell>
                </TableRow>
              )}
            </Fragment>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
