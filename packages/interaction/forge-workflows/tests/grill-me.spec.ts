import { describe, expect, it } from 'vitest'
import { GrillMeSession, detectContradictions } from '../src/index.ts'

describe('Phase 7.3 — /grill-me workflow', () => {
  it('detects contradictory assumptions and asks strictly one question at a time', () => {
    const request = 'Build a fast offline-only app with live cloud sync and persistent history using no storage'
    const contradictions = detectContradictions(request)
    expect(contradictions.map(c => c.id)).toContain('offline-vs-live-cloud')
    expect(contradictions.map(c => c.id)).toContain('no-storage-vs-persistent')

    const session = new GrillMeSession(request)
    let state = session.getState()
    expect(state.finalizedSpec).toBeNull()
    expect(state.currentQuestion?.kind).toBe('contradiction')

    let steps = 0
    while (state.currentQuestion !== null && steps < 10) {
      // Strictly one active question per turn.
      expect(typeof state.currentQuestion.prompt).toBe('string')
      state = session.answer(`Resolved answer ${steps + 1}`)
      steps += 1
    }

    expect(state.finalizedSpec).not.toBeNull()
    expect(state.finalizedSpec?.resolvedContradictions).toContain('offline-vs-live-cloud')
    expect(state.finalizedSpec?.scope.length).toBeGreaterThan(0)
    expect(state.finalizedSpec?.acceptanceCriteria.length).toBeGreaterThan(0)
  })
})
