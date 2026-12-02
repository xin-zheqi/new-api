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
import { render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { RichContent } from '../rich-content'

const renderer = vi.hoisted(() => ({ loaded: false }))
vi.mock('@/components/ui/markdown', () => {
  renderer.loaded = true
  return { Markdown: (props: { children: string }) => <p>{props.children}</p> }
})

test('HTML stays sanitized without loading the Markdown renderer until the content mode changes', async () => {
  const view = render(
    <RichContent
      mode='html'
      content='<h1>Welcome</h1><script>unsafe()</script>'
    />
  )
  expect(screen.getByRole('heading', { name: 'Welcome' })).toBeVisible()
  expect(view.container.querySelector('script')).toBeNull()
  expect(renderer.loaded).toBe(false)

  view.rerender(<RichContent content='Service announcement' />)
  expect(await screen.findByText('Service announcement')).toBeVisible()
  expect(renderer.loaded).toBe(true)
})
