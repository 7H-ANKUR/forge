/**
 * Cross-file deterministic symbol & edge resolver producing strict EXTRACTED / INFERRED edges.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { basename, posix } from 'node:path'
import type {
  GraphRelationshipInput,
  GraphSymbolInput,
  NodeEndpointRef,
} from '@deepseek-ai/dsh-forge-memory-store'
import type { ExtractedExport, ExtractedFileAst } from '../extractor/types.ts'
import type { SupportedCodeLanguage } from '../scanner/index.ts'
import { resolveModuleSpecifier, type TsconfigPathsConfig } from './module-resolver.ts'

export interface IndexedFileSymbols {
  readonly relativePath: string
  readonly language: SupportedCodeLanguage
  readonly symbols: readonly GraphSymbolInput[]
  readonly exports?: readonly ExtractedExport[]
}

export interface ProjectResolutionSnapshot {
  readonly knownFiles: ReadonlySet<string>
  readonly filesByPath: ReadonlyMap<string, IndexedFileSymbols>
  readonly tsconfig: TsconfigPathsConfig
}

interface ExportLookupResult {
  readonly fileRelativePath: string
  readonly symbol: GraphSymbolInput
  readonly viaReexport: boolean
}

const MAX_REEXPORT_HOPS = 4

function isTestFilePath(relativePath: string): boolean {
  const base = basename(relativePath).toLowerCase()
  const norm = relativePath.toLowerCase()
  return (
    norm.includes('/tests/')
    || norm.includes('/__tests__/')
    || norm.startsWith('tests/')
    || /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(base)
    || /^test_.*\.py$/i.test(base)
    || /_test\.py$/i.test(base)
  )
}

function stripTestSuffix(fileName: string): string {
  return fileName
    .replace(/\.(?:test|spec)\.[cm]?[jt]sx?$/i, '')
    .replace(/^test_/i, '')
    .replace(/_test\.py$/i, '')
    .replace(/\.[^.]+$/u, '')
    .toLowerCase()
}

function isNoiseCallee(name: string): boolean {
  return (
    name === 'log'
    || name === 'warn'
    || name === 'error'
    || name === 'info'
    || name === 'debug'
    || name === 'map'
    || name === 'filter'
    || name === 'forEach'
    || name === 'reduce'
    || name === 'push'
    || name === 'pop'
    || name === 'join'
    || name === 'slice'
    || name === 'trim'
    || name === 'toString'
    || name === 'print'
    || name === 'len'
    || name === 'str'
    || name === 'int'
    || name === 'bool'
    || name === 'dict'
    || name === 'list'
    || name === 'set'
    || name === 'append'
    || name === 'get'
    || name === 'keys'
    || name === 'values'
    || name === 'entries'
    || name === 'Boolean'
    || name === 'Number'
    || name === 'String'
    || name === 'Array'
    || name === 'Promise'
  )
}

function symbolEndpoint(fileRelativePath: string, symbol: GraphSymbolInput): NodeEndpointRef {
  return {
    kind: 'symbol',
    fileRelativePath,
    symbolType: symbol.symbolType,
    qualifiedName: symbol.qualifiedName,
  }
}

function resolveExportedSymbol(
  fileRelativePath: string,
  exportedName: string,
  snapshot: ProjectResolutionSnapshot,
  depth = 0,
  visited = new Set<string>(),
): ExportLookupResult | null {
  if (depth > MAX_REEXPORT_HOPS) return null
  const visitKey = `${fileRelativePath}\0${exportedName}`
  if (visited.has(visitKey)) return null
  visited.add(visitKey)

  const fileEntry = snapshot.filesByPath.get(fileRelativePath)
  if (!fileEntry) return null

  const direct = fileEntry.symbols.find(s =>
    exportedName === 'default' ? s.isExported : s.name === exportedName || s.qualifiedName === exportedName,
  )
  if (direct) {
    return { fileRelativePath, symbol: direct, viaReexport: depth > 0 }
  }

  for (const exp of fileEntry.exports ?? []) {
    if (!exp.reexportSource) continue
    if (exp.exportedName !== exportedName && !exp.isNamespaceReexport) continue

    const targetMod = resolveModuleSpecifier(
      fileEntry.language,
      fileRelativePath,
      exp.reexportSource,
      snapshot.knownFiles,
      snapshot.tsconfig,
    )
    if (targetMod.kind !== 'file') continue
    const nextLookupName = exp.isNamespaceReexport ? exportedName : exp.localName ?? exportedName
    const nested = resolveExportedSymbol(targetMod.relativePath, nextLookupName, snapshot, depth + 1, visited)
    if (nested) return { ...nested, viaReexport: true }
  }

  return null
}

/**
 * Resolve all outgoing relationships (`IMPORTS`, `CALLS`, `INHERITS`, `IMPLEMENTS`, `TESTS`)
 * for one extracted source file against the project snapshot.
 */
export function resolveFileRelationships(
  ast: ExtractedFileAst,
  snapshot: ProjectResolutionSnapshot,
  globalSymbolsByName: ReadonlyMap<string, ReadonlyArray<{ fileRelativePath: string; symbol: GraphSymbolInput }>>,
): GraphRelationshipInput[] {
  const relationships: GraphRelationshipInput[] = []
  const fileSymbols = ast.symbols

  const localCallableByQualified = new Map<string, GraphSymbolInput>()
  const localByName = new Map<string, GraphSymbolInput[]>()
  const methodsByClass = new Map<string, Map<string, GraphSymbolInput>>()

  for (const sym of fileSymbols) {
    localCallableByQualified.set(sym.qualifiedName, sym)
    const list = localByName.get(sym.name)
    if (list) list.push(sym)
    else localByName.set(sym.name, [sym])

    if (sym.symbolType === 'method' && sym.qualifiedName.includes('.')) {
      const [clsName, methodName] = sym.qualifiedName.split('.', 2)
      if (clsName && methodName) {
        let clsMap = methodsByClass.get(clsName)
        if (!clsMap) {
          clsMap = new Map()
          methodsByClass.set(clsName, clsMap)
        }
        clsMap.set(methodName, sym)
      }
    }
  }

  // Track imported symbol aliases (`localName -> resolved file & symbol`) + namespace imports (`localName -> fileRelativePath`)
  const importedSymbols = new Map<string, ExportLookupResult>()
  const namespaceImportedFiles = new Map<string, string>()
  const importedLocalFiles = new Set<string>()
  const emittedImportEdges = new Set<string>()

  for (const imp of ast.imports) {
    const targetMod = resolveModuleSpecifier(
      ast.language,
      ast.relativePath,
      imp.sourceSpecifier,
      snapshot.knownFiles,
      snapshot.tsconfig,
    )

    if (targetMod.kind === 'file') {
      importedLocalFiles.add(targetMod.relativePath)
      const dedupeKey = `file:${targetMod.relativePath}`
      if (!emittedImportEdges.has(dedupeKey)) {
        emittedImportEdges.add(dedupeKey)
        relationships.push({
          source: { kind: 'file', relativePath: ast.relativePath },
          target: { kind: 'file', relativePath: targetMod.relativePath },
          relationshipType: 'IMPORTS',
          edgeOrigin: 'EXTRACTED',
          resolutionStatus: 'exact',
          confidence: 1.0,
          evidence: imp.evidence,
          sourceFileRelativePath: ast.relativePath,
          startLine: imp.startLine,
          endLine: imp.endLine,
        })
      }

      for (const binding of imp.bindings) {
        if (binding.isNamespace) {
          namespaceImportedFiles.set(binding.localName, targetMod.relativePath)
          continue
        }
        const resolved = resolveExportedSymbol(targetMod.relativePath, binding.importedName, snapshot)
        if (resolved) {
          importedSymbols.set(binding.localName, resolved)
        }
      }
    } else {
      const dedupeKey = `ext:${targetMod.ecosystem}:${targetMod.moduleName}`
      if (!emittedImportEdges.has(dedupeKey)) {
        emittedImportEdges.add(dedupeKey)
        relationships.push({
          source: { kind: 'file', relativePath: ast.relativePath },
          target: {
            kind: 'external_module',
            moduleName: targetMod.moduleName,
            ecosystem: targetMod.ecosystem,
          },
          relationshipType: 'IMPORTS',
          edgeOrigin: 'EXTRACTED',
          resolutionStatus: targetMod.ecosystem === 'unresolved-local' ? 'unresolved' : 'exact',
          confidence: targetMod.ecosystem === 'unresolved-local' ? 0.5 : 1.0,
          evidence: imp.evidence,
          sourceFileRelativePath: ast.relativePath,
          startLine: imp.startLine,
          endLine: imp.endLine,
        })
      }
    }
  }

  // Track simple local variable -> instantiated class bindings per caller scope (e.g., `const guard = new SessionGuard()`)
  const inferredVarTypeByCaller = new Map<string, Map<string, ExportLookupResult>>()
  for (const call of ast.calls) {
    if (!call.callerQualifiedName) continue
    if (call.isConstructor || /^[A-Z]/.test(call.calleeName)) {
      const clsMatch =
        importedSymbols.get(call.calleeName)
        ?? (() => {
          const localCls = localByName.get(call.calleeName)?.find(s => s.symbolType === 'class')
          return localCls ? { fileRelativePath: ast.relativePath, symbol: localCls, viaReexport: false } : null
        })()
      if (clsMatch && clsMatch.symbol.symbolType === 'class' && call.assignedToVariable) {
        let map = inferredVarTypeByCaller.get(call.callerQualifiedName)
        if (!map) {
          map = new Map()
          inferredVarTypeByCaller.set(call.callerQualifiedName, map)
        }
        map.set(call.assignedToVariable, clsMatch)
      }
    }
  }

  // Resolve inheritance (`INHERITS` / `IMPLEMENTS`)
  for (const inh of ast.inheritances) {
    const classSym = localCallableByQualified.get(inh.classQualifiedName)
    if (!classSym) continue
    const sourceRef = symbolEndpoint(ast.relativePath, classSym)

    let target: ExportLookupResult | null = null
    const nsPath = inh.targetObject ? namespaceImportedFiles.get(inh.targetObject) : undefined
    if (nsPath !== undefined) {
      target = resolveExportedSymbol(nsPath, inh.targetName, snapshot)
    } else if (importedSymbols.has(inh.targetName)) {
      target = importedSymbols.get(inh.targetName) ?? null
    } else {
      const localTarget = localByName.get(inh.targetName)?.find(
        s => s.symbolType === 'class' || s.symbolType === 'interface',
      )
      if (localTarget) {
        target = { fileRelativePath: ast.relativePath, symbol: localTarget, viaReexport: false }
      }
    }

    if (target) {
      relationships.push({
        source: sourceRef,
        target: symbolEndpoint(target.fileRelativePath, target.symbol),
        relationshipType: inh.relationshipType,
        edgeOrigin: target.viaReexport ? 'INFERRED' : 'EXTRACTED',
        resolutionStatus: 'exact',
        confidence: target.viaReexport ? 0.92 : 1.0,
        evidence: inh.evidence,
        sourceFileRelativePath: ast.relativePath,
        startLine: inh.startLine,
        endLine: inh.endLine,
      })
    } else {
      const globalCandidates = (globalSymbolsByName.get(inh.targetName) ?? []).filter(
        c => c.symbol.symbolType === 'class' || c.symbol.symbolType === 'interface',
      )
      const only = globalCandidates[0]
      if (globalCandidates.length === 1 && only) {
        relationships.push({
          source: sourceRef,
          target: symbolEndpoint(only.fileRelativePath, only.symbol),
          relationshipType: inh.relationshipType,
          edgeOrigin: 'INFERRED',
          resolutionStatus: 'heuristic',
          confidence: 0.6,
          evidence: inh.evidence,
          sourceFileRelativePath: ast.relativePath,
          startLine: inh.startLine,
          endLine: inh.endLine,
        })
      }
    }
  }

  // Resolve function/method calls (`CALLS`)
  const emittedCalls = new Set<string>()
  for (const call of ast.calls) {
    if (isNoiseCallee(call.calleeName)) continue
    const callerSym = call.callerQualifiedName
      ? localCallableByQualified.get(call.callerQualifiedName)
      : undefined
    const sourceRef: NodeEndpointRef = callerSym
      ? symbolEndpoint(ast.relativePath, callerSym)
      : { kind: 'file', relativePath: ast.relativePath }

    let resolvedTarget: ExportLookupResult | null = null
    let origin: 'EXTRACTED' | 'INFERRED' = 'EXTRACTED'
    let resolutionStatus: 'exact' | 'heuristic' | 'ambiguous' = 'exact'
    let confidence = 1.0

    if (!call.calleeObject) {
      const imported = importedSymbols.get(call.calleeName)
      if (imported) {
        resolvedTarget = imported
        origin = imported.viaReexport ? 'INFERRED' : 'EXTRACTED'
        confidence = imported.viaReexport ? 0.9 : 1.0
      } else {
        const locals = localByName.get(call.calleeName)
        const onlyLocal = locals?.[0]
        if (locals && locals.length === 1 && onlyLocal) {
          resolvedTarget = { fileRelativePath: ast.relativePath, symbol: onlyLocal, viaReexport: false }
        }
      }
    } else {
      // Namespace import call: `ns.helper()`
      const nsFile = namespaceImportedFiles.get(call.calleeObject)
      if (nsFile !== undefined) {
        const nsTarget = resolveExportedSymbol(nsFile, call.calleeName, snapshot)
        if (nsTarget) {
          resolvedTarget = nsTarget
          origin = nsTarget.viaReexport ? 'INFERRED' : 'EXTRACTED'
          confidence = 0.95
        }
      }

      // `this.method()` or `self.method()` inside a class method
      if (!resolvedTarget && (call.calleeObject === 'this' || call.calleeObject === 'self') && call.callerQualifiedName?.includes('.')) {
        const className = call.callerQualifiedName.split('.', 1)[0]
        const methodSym = className ? methodsByClass.get(className)?.get(call.calleeName) : undefined
        if (methodSym) {
          resolvedTarget = { fileRelativePath: ast.relativePath, symbol: methodSym, viaReexport: false }
          origin = 'INFERRED'
          confidence = 0.95
        }
      }

      // Local instance variable method dispatch: `svc.authenticate(...)`
      if (!resolvedTarget && call.callerQualifiedName) {
        const inferredClass = inferredVarTypeByCaller.get(call.callerQualifiedName)?.get(call.calleeObject)
        if (inferredClass) {
          const targetFile = snapshot.filesByPath.get(inferredClass.fileRelativePath)
          const methodSym = targetFile?.symbols.find(
            s => s.symbolType === 'method' && s.qualifiedName === `${inferredClass.symbol.name}.${call.calleeName}`,
          )
          if (methodSym) {
            resolvedTarget = { fileRelativePath: inferredClass.fileRelativePath, symbol: methodSym, viaReexport: false }
            origin = 'INFERRED'
            confidence = 0.88
          }
        }
      }
    }

    if (!resolvedTarget && !call.calleeObject) {
      const globalMatches = (globalSymbolsByName.get(call.calleeName) ?? []).filter(
        c => c.fileRelativePath !== ast.relativePath,
      )
      const onlyGlobal = globalMatches[0]
      if (globalMatches.length === 1 && onlyGlobal) {
        resolvedTarget = {
          fileRelativePath: onlyGlobal.fileRelativePath,
          symbol: onlyGlobal.symbol,
          viaReexport: false,
        }
        origin = 'INFERRED'
        resolutionStatus = 'heuristic'
        confidence = 0.55
      } else if (globalMatches.length > 1 && globalMatches.length <= 3) {
        for (const match of globalMatches) {
          const edgeKey = `${call.callerQualifiedName ?? '<file>'}=>${match.fileRelativePath}:${match.symbol.qualifiedName}`
          if (emittedCalls.has(edgeKey)) continue
          emittedCalls.add(edgeKey)
          relationships.push({
            source: sourceRef,
            target: symbolEndpoint(match.fileRelativePath, match.symbol),
            relationshipType: 'CALLS',
            edgeOrigin: 'INFERRED',
            resolutionStatus: 'ambiguous',
            confidence: 0.35,
            evidence: call.evidence,
            sourceFileRelativePath: ast.relativePath,
            startLine: call.startLine,
            endLine: call.endLine,
          })
        }
        continue
      }
    }

    if (resolvedTarget) {
      const edgeKey = `${call.callerQualifiedName ?? '<file>'}=>${resolvedTarget.fileRelativePath}:${resolvedTarget.symbol.qualifiedName}`
      if (emittedCalls.has(edgeKey)) continue
      emittedCalls.add(edgeKey)
      relationships.push({
        source: sourceRef,
        target: symbolEndpoint(resolvedTarget.fileRelativePath, resolvedTarget.symbol),
        relationshipType: 'CALLS',
        edgeOrigin: origin,
        resolutionStatus,
        confidence,
        evidence: call.evidence,
        sourceFileRelativePath: ast.relativePath,
        startLine: call.startLine,
        endLine: call.endLine,
      })
    }
  }

  // Test association heuristics (`TESTS` edges from test files to imported/matching implementation files)
  if (isTestFilePath(ast.relativePath)) {
    const emittedTests = new Set<string>()
    for (const targetFile of importedLocalFiles) {
      if (isTestFilePath(targetFile)) continue
      emittedTests.add(targetFile)
      relationships.push({
        source: { kind: 'file', relativePath: ast.relativePath },
        target: { kind: 'file', relativePath: targetFile },
        relationshipType: 'TESTS',
        edgeOrigin: 'INFERRED',
        resolutionStatus: 'heuristic',
        confidence: 0.85,
        evidence: `test imports ${posix.basename(targetFile)}`,
        sourceFileRelativePath: ast.relativePath,
        startLine: 1,
        endLine: 1,
      })
    }

    const testStem = stripTestSuffix(basename(ast.relativePath))
    if (testStem) {
      for (const candidatePath of snapshot.knownFiles) {
        if (emittedTests.has(candidatePath) || isTestFilePath(candidatePath)) continue
        if (stripTestSuffix(basename(candidatePath)) === testStem) {
          relationships.push({
            source: { kind: 'file', relativePath: ast.relativePath },
            target: { kind: 'file', relativePath: candidatePath },
            relationshipType: 'TESTS',
            edgeOrigin: 'INFERRED',
            resolutionStatus: 'heuristic',
            confidence: 0.6,
            evidence: `filename match (${basename(ast.relativePath)} -> ${basename(candidatePath)})`,
            sourceFileRelativePath: ast.relativePath,
            startLine: 1,
            endLine: 1,
          })
          break
        }
      }
    }
  }

  return relationships
}

/** Build global symbol lookup map used by cross-file heuristic fallback. */
export function buildGlobalSymbolMap(
  filesByPath: ReadonlyMap<string, IndexedFileSymbols>,
): Map<string, Array<{ fileRelativePath: string; symbol: GraphSymbolInput }>> {
  const map = new Map<string, Array<{ fileRelativePath: string; symbol: GraphSymbolInput }>>()
  for (const [relativePath, entry] of filesByPath) {
    for (const sym of entry.symbols) {
      const list = map.get(sym.name)
      if (list) list.push({ fileRelativePath: relativePath, symbol: sym })
      else map.set(sym.name, [{ fileRelativePath: relativePath, symbol: sym }])
    }
  }
  return map
}
