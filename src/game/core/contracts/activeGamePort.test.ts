import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createActiveGamePort } from './activeGamePort'
import { useJiananGame } from '../../variants/jianan/jiananGame'

describe('ActiveGamePort', () => {
  it('reads state from the currently selected engine without rebuilding consumers', () => {
    const first = useJiananGame()
    const second = useJiananGame()
    first.phase.value = 'drawing'
    second.phase.value = 'thinking'
    first.currentPlayer.value = 1
    second.currentPlayer.value = 3
    const current = shallowRef(first)
    const active = createActiveGamePort(() => current.value)

    expect(active.phase.value).toBe('drawing')
    expect(active.currentPlayer.value).toBe(1)

    current.value = second
    expect(active.phase.value).toBe('thinking')
    expect(active.currentPlayer.value).toBe(3)
  })

  it('delegates actions at call time and preserves their arguments', () => {
    const first = useJiananGame()
    const second = useJiananGame()
    const firstDiscard = vi.spyOn(first, 'userDiscard').mockImplementation(() => {})
    const secondDiscard = vi.spyOn(second, 'userDiscard').mockImplementation(() => {})
    let current = first
    const active = createActiveGamePort(() => current)

    active.userDiscard(4)
    expect(firstDiscard).toHaveBeenCalledWith(4)
    expect(secondDiscard).not.toHaveBeenCalled()

    current = second
    active.userDiscard(7)
    expect(secondDiscard).toHaveBeenCalledWith(7)
    expect(firstDiscard).toHaveBeenCalledTimes(1)
  })

  it('only exposes the shared production contract', () => {
    const active = createActiveGamePort(() => useJiananGame())
    expect(active).not.toHaveProperty('debugPreviewKong')
    expect(active).not.toHaveProperty('humanController')
    expect(active).toHaveProperty('startGame')
    expect(active).toHaveProperty('players')
  })
})
