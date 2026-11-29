import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { NodeBadge } from '../NodeBadge'

describe('Node identity badges', () => {
  it('keeps each named node color stable after filtering, reordering and remounting', () => {
    const view = render(
      <>
        <NodeBadge nodeId='primary-1' />
        <NodeBadge nodeId='replica-1' />
      </>
    )
    const primaryStyle = screen.getByText('primary-1').getAttribute('style')
    const replicaStyle = screen.getByText('replica-1').getAttribute('style')
    expect(primaryStyle).toBeTruthy()
    expect(replicaStyle).not.toEqual(primaryStyle)

    view.rerender(
      <>
        <NodeBadge nodeId='replica-1' />
        <NodeBadge nodeId='primary-1' />
      </>
    )
    expect(screen.getByText('primary-1')).toHaveAttribute('style', primaryStyle)
    expect(screen.getByText('replica-1')).toHaveAttribute('style', replicaStyle)
    view.rerender(<NodeBadge nodeId='primary-1' />)
    expect(screen.getByText('primary-1')).toHaveAttribute('style', primaryStyle)
    view.unmount()
    render(<NodeBadge nodeId='primary-1' />)
    expect(screen.getByText('primary-1')).toHaveAttribute('style', primaryStyle)
  })

  it('labels an unrecorded source explicitly without assigning a node color', () => {
    render(<NodeBadge nodeId={null} />)
    const badge = screen.getByText('Node not recorded')
    expect(badge).toBeVisible()
    expect(badge).not.toHaveAttribute('style')
  })

  it('preserves a full long node ID and allows it to wrap', () => {
    const name =
      'production-shenzhen-replica-application-log-archive-node-000000001'
    render(<NodeBadge nodeId={name} />)
    const badge = screen.getByText(name)
    expect(badge).toBeVisible()
    expect(badge).toHaveAttribute('title', name)
    expect(badge).toHaveClass('whitespace-normal', 'break-all')
    expect(badge).not.toHaveClass('truncate')
  })
})
