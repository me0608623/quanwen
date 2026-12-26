import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GuestChoices } from './guest-choices'

const enter = vi.fn<(role: 'surveyor' | 'respondent') => void>()

afterEach(() => {
  cleanup()
  enter.mockClear()
})

describe('GuestChoices', () => {
  it('renders exactly two named choices and dispatches surveyor then respondent only', () => {
    render(<GuestChoices busy={false} enter={enter} />)

    expect(screen.getAllByRole('button')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: '我想發問卷' }))
    expect(enter.mock.calls).toEqual([['surveyor']])

    fireEvent.click(screen.getByRole('button', { name: '我想填問卷' }))
    expect(enter.mock.calls).toEqual([['surveyor'], ['respondent']])
  })

  it('disables both choices when busy and never dispatches', () => {
    render(<GuestChoices busy enter={enter} />)

    const surveyor = screen.getByRole('button', { name: '我想發問卷' }) as HTMLButtonElement
    const respondent = screen.getByRole('button', { name: '我想填問卷' }) as HTMLButtonElement

    expect(surveyor.disabled).toBe(true)
    expect(respondent.disabled).toBe(true)

    fireEvent.click(surveyor)
    fireEvent.click(respondent)

    expect(enter).not.toHaveBeenCalled()
  })
})
