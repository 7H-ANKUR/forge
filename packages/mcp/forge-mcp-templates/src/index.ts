/**
 * `@deepseek-ai/dsh-forge-mcp-templates` — FORGE Phase 6C MCP Templates and Management.
 * Layered over the existing Cordis `ctx.mcpManager` without introducing a second MCP runtime.
 * @module @deepseek-ai/dsh-forge-mcp-templates
 */

import z from '@deepseek-ai/schemastery'
import { ForgeMcpTemplatesService, type ForgeMcpTemplatesConfig } from './manager.ts'

export { BUILTIN_MCP_TEMPLATES, McpTemplateCatalog } from './catalog.ts'
export { ForgeMcpTemplatesError, type ForgeMcpTemplatesErrorCode } from './error.ts'
export {
  ForgeMcpTemplatesService,
  PROJECT_MCP_PRESET_REL_PATH,
  type ForgeMcpTemplatesConfig,
} from './manager.ts'
export {
  CREDENTIAL_TEMPLATE_RE,
  assessInstallApproval,
  assessMcpOperationApproval,
  assertCredentialRefsScopedToProject,
  collectServerCredentialRefs,
  describeCredentialBindings,
  detectPlaintextSecret,
  extractCredentialRefs,
  isSensitiveKeyName,
  redactMcpSecrets,
  resolveCredentialReferences,
  sanitizeUntrustedContentBlocks,
  sanitizeUntrustedMcpOutput,
  substituteCredentialTemplates,
} from './security.ts'
export type {
  McpApprovalAssessment,
  McpCredentialBindingStatus,
  McpHealthCheckOptions,
  McpManagedPresetStatus,
  McpPermissionLevel,
  McpProjectPreset,
  McpProjectServerConfig,
  McpServerHealthReport,
  McpServerTemplate,
  McpTemplateCategory,
  McpTemplateInstallOptions,
  McpTemplateParameter,
  McpTransportKind,
} from './types.ts'
export {
  interpolateTemplateString,
  scopedServerName,
  validateProjectPreset,
  validateServerConfig,
} from './validation.ts'

/** Schemastery schema for Cordis loader config validation. */
export const Config = z.object({
  presetRelativePath: z.string(),
  sanitizeToolOutput: z.boolean().default(true),
  enforcePermissions: z.boolean().default(true),
  customTemplates: z.array(z.any()),
}) as z<ForgeMcpTemplatesConfig>

/** Default Cordis plugin entry point registering `ctx.forgeMcpTemplates`. */
export default ForgeMcpTemplatesService
