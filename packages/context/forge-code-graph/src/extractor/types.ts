/**
 * AST extraction intermediate contracts before cross-file symbol resolution.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { GraphSymbolInput, SymbolKind } from '@deepseek-ai/dsh-forge-memory-store'
import type { SupportedCodeLanguage } from '../scanner/index.ts'

export interface ExtractedImportBinding {
  localName: string
  importedName: string
  isDefault: boolean
  isNamespace: boolean
}

export interface ExtractedImport {
  sourceSpecifier: string
  bindings: ExtractedImportBinding[]
  isDynamic: boolean
  startLine: number
  endLine: number
  evidence: string
}

export interface ExtractedExport {
  localName: string | null
  exportedName: string
  reexportSource: string | null
  isDefault: boolean
  isNamespaceReexport: boolean
  startLine: number
  endLine: number
  evidence: string
}

export interface ExtractedCall {
  callerQualifiedName: string | null
  calleeName: string
  calleeObject: string | null
  assignedToVariable?: string | null
  argumentsCount: number
  isConstructor: boolean
  startLine: number
  endLine: number
  evidence: string
}

export interface ExtractedInheritance {
  classQualifiedName: string
  classSymbolType: SymbolKind
  targetName: string
  targetObject: string | null
  relationshipType: 'INHERITS' | 'IMPLEMENTS'
  startLine: number
  endLine: number
  evidence: string
}

export interface ExtractedFileAst {
  relativePath: string
  language: SupportedCodeLanguage
  symbols: GraphSymbolInput[]
  imports: ExtractedImport[]
  exports: ExtractedExport[]
  calls: ExtractedCall[]
  inheritances: ExtractedInheritance[]
  hasParseErrors: boolean
  parseErrorCount: number
}
