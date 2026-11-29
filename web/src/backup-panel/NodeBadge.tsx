import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'

export function NodeBadge(props: { nodeId?: string | null }) {
  const { t } = useTranslation()
  if (!props.nodeId) {
    return (
      <Badge
        variant='secondary'
        className='h-auto max-w-56 rounded-md px-2 py-1 text-xs! whitespace-normal'
      >
        {t('Node not recorded')}
      </Badge>
    )
  }

  // Derive the color from the complete ID, never from list order or local state.
  let hash = 2166136261
  for (let index = 0; index < props.nodeId.length; index++) {
    hash = Math.imul(hash ^ props.nodeId.charCodeAt(index), 16777619) >>> 0
  }
  const style = { '--node-hue': hash % 360 } as CSSProperties
  return (
    <Badge
      variant='outline'
      className='panel-node h-auto max-w-56 rounded-md px-2 py-1 font-mono text-xs! break-all whitespace-normal'
      style={style}
      title={props.nodeId}
    >
      {props.nodeId}
    </Badge>
  )
}
