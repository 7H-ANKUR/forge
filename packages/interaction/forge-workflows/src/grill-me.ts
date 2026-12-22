/**
 * Native `/grill-me` interactive requirement discovery state machine.
 * Asks strictly ONE question at a time, flags ambiguous terms and contradictory
 * assumptions, clarifies scope/constraints, and emits a finalized specification
 * only when open questions and contradictions are resolved.
 * @module @deepseek-ai/dsh-forge-workflows
 */

import { ForgeWorkflowError } from './error.ts'

export interface GrillQuestion {
  readonly id: string
  readonly kind: 'ambiguity' | 'contradiction' | 'scope' | 'constraint' | 'acceptance'
  readonly prompt: string
}

export interface GrillContradiction {
  readonly id: string
  readonly summary: string
}

export interface FinalizedSpecification {
  readonly initialRequest: string
  readonly scope: string
  readonly constraints: string
  readonly acceptanceCriteria: string
  readonly resolvedContradictions: readonly string[]
  readonly answers: Readonly<Record<string, string>>
  readonly finalizedAt: number
}

export interface GrillSessionState {
  readonly initialRequest: string
  readonly contradictions: readonly GrillContradiction[]
  readonly currentQuestion: GrillQuestion | null
  readonly remainingQuestions: number
  readonly answers: Readonly<Record<string, string>>
  readonly finalizedSpec: FinalizedSpecification | null
}

const CONTRADICTION_RULES: ReadonlyArray<{ readonly id: string; readonly a: RegExp; readonly b: RegExp; readonly summary: string }> = [
  {
    id: 'offline-vs-live-cloud',
    a: /\b(?:offline[- ]only|no internet|air[- ]gapped|local[- ]only)\b/i,
    b: /\b(?:live cloud|real[- ]time sync|remote api|online oauth)\b/i,
    summary: 'Prompt asks for both offline-only operation and live remote/cloud connectivity.',
  },
  {
    id: 'no-storage-vs-persistent',
    a: /\b(?:stateless|no storage|no database|nothing persisted)\b/i,
    b: /\b(?:persistent|remember across restarts|history|audit log|resume later)\b/i,
    summary: 'Prompt asks for both stateless/no storage and persistent history across restarts.',
  },
  {
    id: 'auto-no-approval-vs-strict-approval',
    a: /\b(?:fully autonomous|zero prompts|no user approval|never ask)\b/i,
    b: /\b(?:require approval|human[- ]in[- ]the[- ]loop|ask before|strict permissions)\b/i,
    summary: 'Prompt asks for both zero approval prompts and mandatory human approval checkpoints.',
  },
  {
    id: 'no-deps-vs-external-framework',
    a: /\b(?:zero dependencies|no external packages|stdlib only)\b/i,
    b: /\b(?:playwright|react|postgres|redis|electron)\b/i,
    summary: 'Prompt asks for both zero dependencies and an external framework/runtime.',
  },
]

const AMBIGUOUS_TERMS_RE = /\b(?:fast|scalable|clean|modern|simple|better|secure|smart|soon|nice|flexible|robust)\b/i

/** Detect contradictory assumptions inside a requirement statement. */
export function detectContradictions(text: string): GrillContradiction[] {
  const hits: GrillContradiction[] = []
  for (const rule of CONTRADICTION_RULES) {
    if (rule.a.test(text) && rule.b.test(text)) {
      hits.push({ id: rule.id, summary: rule.summary })
    }
  }
  return hits
}

/** Stateful one-question-at-a-time requirement discovery session. */
export class GrillMeSession {
  private readonly initialRequest: string
  private readonly contradictions: GrillContradiction[]
  private readonly queue: GrillQuestion[] = []
  private readonly answers: Record<string, string> = {}
  private finalizedSpec: FinalizedSpecification | null = null

  constructor(initialRequest: string) {
    const trimmed = initialRequest.trim()
    if (!trimmed) {
      throw new ForgeWorkflowError('INVALID_INPUT', 'Initial request for /grill-me must be non-empty.')
    }
    this.initialRequest = trimmed
    this.contradictions = detectContradictions(trimmed)

    for (const c of this.contradictions) {
      this.queue.push({
        id: `contradiction:${c.id}`,
        kind: 'contradiction',
        prompt: `Contradiction detected — ${c.summary} Which requirement takes precedence?`,
      })
    }

    if (AMBIGUOUS_TERMS_RE.test(trimmed)) {
      const match = AMBIGUOUS_TERMS_RE.exec(trimmed)?.[0] ?? 'requirement'
      this.queue.push({
        id: 'ambiguity:terms',
        kind: 'ambiguity',
        prompt: `You mentioned "${match}". What concrete, measurable threshold defines success for that?`,
      })
    }

    this.queue.push(
      {
        id: 'scope',
        kind: 'scope',
        prompt: 'What is explicitly in scope and out of scope for this milestone?',
      },
      {
        id: 'constraints',
        kind: 'constraint',
        prompt: 'What non-negotiable constraints apply (security, permissions, compatibility, performance)?',
      },
      {
        id: 'acceptance',
        kind: 'acceptance',
        prompt: 'What exact verification check or test output proves this is done?',
      },
    )
  }

  /** Return the single next unanswered question (never dumps multiple questions at once). */
  getCurrentQuestion(): GrillQuestion | null {
    return this.queue[0] ?? null
  }

  /** Record the answer to the current question and advance to the next single question or finalize. */
  answer(response: string): GrillSessionState {
    const current = this.queue[0]
    if (!current) {
      return this.getState()
    }
    const trimmed = response.trim()
    if (!trimmed) {
      throw new ForgeWorkflowError('INVALID_INPUT', 'Answer cannot be empty.')
    }
    this.answers[current.id] = trimmed
    this.queue.shift()

    if (this.queue.length === 0) {
      this.finalizedSpec = {
        initialRequest: this.initialRequest,
        scope: this.answers.scope ?? '',
        constraints: this.answers.constraints ?? '',
        acceptanceCriteria: this.answers.acceptance ?? '',
        resolvedContradictions: this.contradictions.map(c => c.id),
        answers: { ...this.answers },
        finalizedAt: Date.now(),
      }
    }
    return this.getState()
  }

  /** Snapshot current discovery progress and finalized spec (if ready). */
  getState(): GrillSessionState {
    return {
      initialRequest: this.initialRequest,
      contradictions: [...this.contradictions],
      currentQuestion: this.queue[0] ?? null,
      remainingQuestions: this.queue.length,
      answers: { ...this.answers },
      finalizedSpec: this.finalizedSpec,
    }
  }
}
