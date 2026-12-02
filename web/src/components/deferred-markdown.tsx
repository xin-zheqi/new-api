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
import { Component, useEffect, useState, type ReactNode } from 'react'

import type { Markdown } from '@/components/ui/markdown'
import { cn } from '@/lib/utils'

type Renderer = typeof Markdown
let readyRenderer: Renderer | undefined
let pendingRenderer: Promise<Renderer> | undefined

// A formatted homepage and an open notification share one download. Later
// mounts use it synchronously. A failed download can be retried on re-entry.
function loadRenderer() {
  pendingRenderer ??= import('@/components/ui/markdown')
    .then((module) => {
      readyRenderer = module.Markdown
      return module.Markdown
    })
    .catch((error: unknown) => {
      pendingRenderer = undefined
      throw error
    })
  return pendingRenderer
}

type MarkdownBoundaryProps = {
  children: ReactNode
  fallback: ReactNode
}

type MarkdownBoundaryState = {
  hasError: boolean
}

// Keep navigation and the original text available if a stale client cannot fetch the renderer.
class MarkdownBoundary extends Component<
  MarkdownBoundaryProps,
  MarkdownBoundaryState
> {
  state: MarkdownBoundaryState = { hasError: false }

  static getDerivedStateFromError(): MarkdownBoundaryState {
    return { hasError: true }
  }

  render() {
    if (this.state.hasError) return this.props.fallback
    return this.props.children
  }
}

export function DeferredMarkdown(props: {
  children: string
  className?: string
  breaks?: boolean
}) {
  // undefined: loading; null: failed. Do not suspend the containing page
  // or hold a finished download behind a Suspense fallback transition.
  const [Renderer, setRenderer] = useState<Renderer | null | undefined>(
    () => readyRenderer
  )
  useEffect(() => {
    if (Renderer !== undefined) return
    let active = true
    void loadRenderer().then(
      (render) => {
        if (active) setRenderer(() => render)
      },
      () => {
        if (active) setRenderer(null)
      }
    )
    return () => {
      active = false
    }
  }, [Renderer])

  if (Renderer === undefined) {
    return <div className='min-h-12' aria-busy='true' />
  }
  const fallback = (
    <p className={cn('whitespace-pre-wrap', props.className)}>
      {props.children}
    </p>
  )
  if (Renderer === null) return fallback
  return (
    <MarkdownBoundary fallback={fallback}>
      <Renderer className={props.className} breaks={props.breaks}>
        {props.children}
      </Renderer>
    </MarkdownBoundary>
  )
}
