import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PacePanel } from './pace-panel'

const trend = [2, 2, 2, 2, 2, 2, 2, 99]
const items = [
  { eligibleCount: 12, totalAnswers: 11, blankCount: 1 },
  { eligibleCount: 12, totalAnswers: 8, blankCount: 4 },
]

describe('PacePanel', () => {
  it('shows estimated days when active', () => {
    render(
      <PacePanel trend={trend.map((count) => ({ count }))} total={30} target={50} items={items} active={true} />,
    )
    expect(screen.getByText(/預估約 10 天/)).toBeTruthy()
    expect(screen.getByText(/第 2 題 漏答 4 \/ 12/)).toBeTruthy()
  })

  it('suppresses forecast when paused', () => {
    render(
      <PacePanel trend={trend.map((count) => ({ count }))} total={30} target={50} items={items} active={false} />,
    )
    expect(screen.queryByText(/預估約/)).toBeNull()
  })
})
