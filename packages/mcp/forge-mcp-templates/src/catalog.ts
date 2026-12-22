/**
 * Built-in curated MCP server templates and discovery catalog.
 * Templates never embed plaintext credentials; secret inputs use `${credential:REF}`.
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import { ForgeMcpTemplatesError } from './error.ts'
import type { McpServerTemplate, McpTemplateCategory } from './types.ts'

/** Built-in curated templates ready to install into per-project presets. */
export const BUILTIN_MCP_TEMPLATES: readonly McpServerTemplate[] = [
  {
    id: 'filesystem',
    displayName: 'Filesystem MCP',
    description: 'Local workspace file access scoped to an explicitly selected directory.',
    category: 'filesystem',
    tags: ['files', 'local', 'stdio', 'workspace'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '{{rootPath}}'],
    cwd: '{{rootPath}}',
    requiredCredentials: [],
    parameters: [
      {
        name: 'rootPath',
        label: 'Allowed directory',
        description: 'Absolute or project-relative root directory exposed to the server.',
        required: true,
      },
    ],
    permissionLevel: 'workspace-write',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'github',
    displayName: 'GitHub MCP',
    description: 'GitHub repositories, pull requests, issues, and code search via Streamable HTTP.',
    category: 'source-control',
    tags: ['git', 'github', 'pr', 'issues', 'http'],
    transport: 'streamable-http',
    url: 'https://api.githubcopilot.com/mcp/',
    headers: {
      Authorization: 'Bearer ${credential:GITHUB_TOKEN}',
    },
    requiredCredentials: ['GITHUB_TOKEN'],
    parameters: [],
    permissionLevel: 'workspace-write',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'postgres',
    displayName: 'PostgreSQL MCP',
    description: 'Database inspection and query execution backed by a credential-referenced DSN.',
    category: 'database',
    tags: ['sql', 'postgres', 'database', 'stdio'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres'],
    env: {
      DATABASE_URL: '${credential:POSTGRES_URL}',
    },
    requiredCredentials: ['POSTGRES_URL'],
    parameters: [],
    permissionLevel: 'read-only',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'sqlite',
    displayName: 'SQLite MCP',
    description: 'Local SQLite database inspection scoped to one database file path.',
    category: 'database',
    tags: ['sql', 'sqlite', 'database', 'local'],
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-sqlite', '--db-path', '{{dbPath}}'],
    requiredCredentials: [],
    parameters: [
      {
        name: 'dbPath',
        label: 'Database path',
        description: 'Path to the SQLite database file.',
        required: true,
      },
    ],
    permissionLevel: 'read-only',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'fetch',
    displayName: 'Web Fetch MCP',
    description: 'Fetches public HTTP(S) web pages and converts content for model consumption.',
    category: 'web',
    tags: ['http', 'fetch', 'web', 'docs'],
    transport: 'stdio',
    command: 'uvx',
    args: ['mcp-server-fetch'],
    requiredCredentials: [],
    parameters: [],
    permissionLevel: 'read-only',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'playwright',
    displayName: 'Playwright MCP',
    description: 'Browser automation and UI verification through Playwright.',
    category: 'browser',
    tags: ['browser', 'automation', 'ui', 'testing'],
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    requiredCredentials: [],
    parameters: [],
    permissionLevel: 'privileged',
    toolLoading: 'on-demand',
    startupTimeoutMs: 45_000,
    trustedOutput: false,
  },
  {
    id: 'custom-stdio',
    displayName: 'Custom Stdio Server',
    description: 'Generic local MCP server launched over stdio without shell interpolation.',
    category: 'custom',
    tags: ['custom', 'stdio', 'local'],
    transport: 'stdio',
    command: '{{command}}',
    args: [],
    requiredCredentials: [],
    parameters: [
      {
        name: 'command',
        label: 'Executable',
        description: 'Executable binary to spawn directly without a shell.',
        required: true,
      },
    ],
    permissionLevel: 'privileged',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
  {
    id: 'custom-http',
    displayName: 'Custom Streamable HTTP Server',
    description: 'Generic remote MCP server connected via Streamable HTTP.',
    category: 'custom',
    tags: ['custom', 'http', 'remote'],
    transport: 'streamable-http',
    url: '{{url}}',
    requiredCredentials: [],
    parameters: [
      {
        name: 'url',
        label: 'Endpoint URL',
        description: 'HTTPS or HTTP MCP endpoint URL without embedded credentials.',
        required: true,
      },
    ],
    permissionLevel: 'read-only',
    toolLoading: 'on-demand',
    startupTimeoutMs: 30_000,
    trustedOutput: false,
  },
]

const TEMPLATE_ID_RE = /^[a-z0-9][a-z0-9_-]*$/

/** Mutable discovery catalog seeded with {@link BUILTIN_MCP_TEMPLATES}. */
export class McpTemplateCatalog {
  private readonly templates = new Map<string, McpServerTemplate>()

  constructor(initial: readonly McpServerTemplate[] = BUILTIN_MCP_TEMPLATES) {
    for (const template of initial) {
      this.register(template)
    }
  }

  /** Register a new custom template or throw on invalid shape. */
  register(template: McpServerTemplate): void {
    if (!TEMPLATE_ID_RE.test(template.id)) {
      throw new ForgeMcpTemplatesError(
        'INVALID_TEMPLATE',
        `Template id "${template.id}" must match ${String(TEMPLATE_ID_RE)}`,
      )
    }
    const runtimeTransport: string = template.transport
    if (runtimeTransport !== 'stdio' && runtimeTransport !== 'streamable-http') {
      throw new ForgeMcpTemplatesError(
        'INVALID_TEMPLATE',
        `Template "${template.id}" has unsupported transport "${runtimeTransport}"`,
      )
    }
    const runtimeTrusted: unknown = template.trustedOutput
    if (runtimeTrusted !== false) {
      throw new ForgeMcpTemplatesError(
        'INVALID_TEMPLATE',
        `Template "${template.id}" must set trustedOutput: false`,
      )
    }
    this.templates.set(template.id, template)
  }

  /** List all registered templates in insertion order. */
  list(): McpServerTemplate[] {
    return [...this.templates.values()]
  }

  /** Retrieve one template by id, or `undefined` if absent. */
  get(id: string): McpServerTemplate | undefined {
    return this.templates.get(id)
  }

  /** Retrieve one template by id, throwing `TEMPLATE_NOT_FOUND` if absent. */
  require(id: string): McpServerTemplate {
    const template = this.templates.get(id)
    if (!template) {
      throw new ForgeMcpTemplatesError('TEMPLATE_NOT_FOUND', `Unknown MCP server template "${id}"`)
    }
    return template
  }

  /** Search templates by free-text query and optional category filter. */
  search(query: string = '', category?: McpTemplateCategory): McpServerTemplate[] {
    const q = query.trim().toLowerCase()
    return this.list().filter((tpl) => {
      if (category !== undefined && tpl.category !== category) return false
      if (!q) return true
      const haystack = [tpl.id, tpl.displayName, tpl.description, tpl.category, ...tpl.tags]
        .join(' ')
        .toLowerCase()
      return haystack.includes(q)
    })
  }
}
