/**
 * Deterministic task classifier and capability requirement builder (zero LLM calls).
 * @module @deepseek-ai/dsh-forge-model-router
 */

import type { ForgeTaskClass, RouteSelectionRequest, TaskRequirements } from './types.ts'

interface ClassificationRule {
  readonly taskClass: ForgeTaskClass
  readonly pattern: RegExp
}

const CLASSIFICATION_RULES: readonly ClassificationRule[] = [
  {
    taskClass: 'debugging',
    pattern: /\b(?:debug|bug|error|exception|stack\s*trace|crash|failing|failure|fix\s+test|regression|timeout|enoent|eperm)\b/i,
  },
  {
    taskClass: 'code_review',
    pattern: /\b(?:review|audit|pr\s+diff|pull\s+request|code\s+smell|security\s+review|critique|inspect\s+diff)\b/i,
  },
  {
    taskClass: 'complex_reasoning',
    pattern: /\b(?:prove|theorem|algorithmic|complexity\s+analysis|distributed\s+consensus|formal|trade-?offs?|deep\s+analysis|derive)\b/i,
  },
  {
    taskClass: 'planning',
    pattern: /\b(?:plan|roadmap|architecture|design\s+doc|milestone|breakdown|strategy|spec|migration\s+plan)\b/i,
  },
  {
    taskClass: 'documentation',
    pattern: /\b(?:document|docs?|readme|jsdoc|changelog|comment|guide|explain\s+api|tutorial|docstring)\b/i,
  },
  {
    taskClass: 'research',
    pattern: /\b(?:research|compare|investigate|survey|benchmark|evaluate|find\s+alternatives|explore|literature)\b/i,
  },
  {
    taskClass: 'tool_execution',
    pattern: /\b(?:run\s+command|execute|shell|terminal|deploy|install|build|compile|run\s+tests?|call\s+tool|mcp)\b/i,
  },
  {
    taskClass: 'code_generation',
    pattern: /\b(?:implement|write|create|generate|refactor|scaffold|add\s+feature|build\s+function|code|patch)\b/i,
  },
]

const STRUCTURED_OUTPUT_RE = /\b(?:json\s+schema|strict\s+json|structured\s+output|valid\s+json|return\s+json|yaml\s+schema)\b/i

/** Deterministically classify a prompt into one of the eight FORGE task classes. */
export function classifyTaskPrompt(prompt: string, options?: { hasTools?: boolean | undefined }): ForgeTaskClass {
  const clean = prompt.trim()
  if (clean.length > 0) {
    for (const rule of CLASSIFICATION_RULES) {
      if (rule.pattern.test(clean)) return rule.taskClass
    }
  }
  if (options?.hasTools) return 'tool_execution'
  return 'code_generation'
}

const DEFAULT_TOOLS_REQUIRED_TASKS = new Set<ForgeTaskClass>([
  'tool_execution',
  'debugging',
  'code_generation',
])

/** Build explicit capability requirements from a routing request and task class. */
export function deriveTaskRequirements(request: RouteSelectionRequest): TaskRequirements {
  const taskClass = request.taskClass ?? classifyTaskPrompt(request.prompt, { hasTools: request.hasTools })
  const override = request.requiredCapabilities

  const baseInputTokens = Math.max(0, Math.trunc(request.estimatedInputTokens ?? 0))
  const defaultMinContext = baseInputTokens > 0 ? Math.ceil(baseInputTokens * 1.15) : 0

  const inferredTools = Boolean(request.hasTools) || DEFAULT_TOOLS_REQUIRED_TASKS.has(taskClass)
  const inferredStructured = Boolean(request.expectsStructuredOutput) || STRUCTURED_OUTPUT_RE.test(request.prompt)
  const inferredVision = Boolean(request.hasImages)
  const inferredReasoning = taskClass === 'complex_reasoning'

  return {
    taskClass,
    requiresTools: override?.requiresTools ?? inferredTools,
    requiresStructuredOutput: override?.requiresStructuredOutput ?? inferredStructured,
    requiresVision: override?.requiresVision ?? inferredVision,
    requiresReasoning: override?.requiresReasoning ?? inferredReasoning,
    minContextTokens: override?.minContextTokens ?? defaultMinContext,
    localOnly: override?.localOnly ?? false,
  }
}
