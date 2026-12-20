/** Human-readable display formatting for canonical FORGE skill identifiers. */

const DISPLAY_TOKENS: Readonly<Record<string, string>> = {
  ai: 'AI',
  api: 'API',
  ui: 'UI',
  ux: 'UX',
  sql: 'SQL',
  dag: 'DAG',
  dags: 'DAGs',
  llm: 'LLM',
  llms: 'LLMs',
  rag: 'RAG',
  ci: 'CI',
  cd: 'CD',
  css: 'CSS',
  html: 'HTML',
  cli: 'CLI',
  mcp: 'MCP',
  sdk: 'SDK',
  jwt: 'JWT',
  xss: 'XSS',
  oauth: 'OAuth',
  graphql: 'GraphQL',
  rest: 'REST',
  aws: 'AWS',
  gcp: 'GCP',
  k8s: 'K8s',
  ts: 'TypeScript',
  js: 'JavaScript',
  db: 'DB',
  orm: 'ORM',
  rpc: 'RPC',
  http: 'HTTP',
  https: 'HTTPS',
  tls: 'TLS',
  ssh: 'SSH',
  tdd: 'TDD',
  e2e: 'E2E',
  fts5: 'FTS5',
  nextjs: 'Next.js',
  nodejs: 'Node.js',
  fastapi: 'FastAPI',
  postgresql: 'PostgreSQL',
  optimize: 'Optimization',
}

function formatToken(word: string): string {
  const lower = word.toLowerCase()
  const known = DISPLAY_TOKENS[lower]
  if (known !== undefined) return known
  return word.length === 0 ? '' : `${word.charAt(0).toUpperCase()}${word.slice(1)}`
}

/**
 * Convert machine-readable skill identifiers (e.g. `ai-engineer`,
 * `agent-orchestration-improve-agent`, `agent-orchestration-multi-agent-optimize`)
 * into clean human-readable titles while preserving the canonical ID separately.
 */
export function formatSkillDisplayName(canonicalName: string): string {
  const cleaned = canonicalName.startsWith('forge-')
    ? canonicalName.slice('forge-'.length)
    : canonicalName

  if (cleaned.startsWith('agent-orchestration-multi-agent-')) {
    const rest = cleaned.slice('agent-orchestration-multi-agent-'.length)
    const tail = rest.split('-').filter(Boolean).map(formatToken).join(' ')
    return tail === '' ? 'Multi-Agent Orchestration' : `Multi-Agent ${tail}`
  }

  if (cleaned.startsWith('agent-orchestration-')) {
    const rest = cleaned.slice('agent-orchestration-'.length)
    const tail = rest.split('-').filter(Boolean).map(formatToken).join(' ')
    return tail === '' ? 'Agent Orchestration' : `Agent Orchestration — ${tail}`
  }

  return cleaned.split('-').filter(Boolean).map(formatToken).join(' ')
}

/** Derive a concise, clean category label from tags when present. */
export function formatSkillCategory(tags: readonly string[]): string | null {
  const first = tags.find(t => t.trim() !== '')
  if (first === undefined) return null
  return formatSkillDisplayName(first)
}
