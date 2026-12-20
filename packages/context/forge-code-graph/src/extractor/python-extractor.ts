/**
 * Tree-sitter AST extractor for Python modules (`def`, `async def`, `class`, imports, calls).
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { GraphSymbolInput } from '@deepseek-ai/dsh-forge-memory-store'
import type { Node, Tree } from 'web-tree-sitter'
import {
  MAX_EVIDENCE_LENGTH,
  countParseErrors,
  namedChildAt,
  namedChildrenOf,
  oneBasedEndLine,
  oneBasedStartLine,
  sanitizeSnippet,
  sha256Text,
} from './ast-helpers.ts'
import type {
  ExtractedCall,
  ExtractedExport,
  ExtractedFileAst,
  ExtractedImport,
  ExtractedImportBinding,
  ExtractedInheritance,
} from './types.ts'

interface PythonScopeFrame {
  readonly qualifiedName: string
  readonly kind: 'class' | 'function'
}

function buildPythonSignature(node: Node): string {
  const firstLine = node.text.split(/\r?\n/u)[0] ?? node.text
  return sanitizeSnippet(firstLine, 200)
}

function parsePythonCallee(fnNode: Node): { calleeName: string; calleeObject: string | null } | null {
  if (fnNode.type === 'identifier') {
    return { calleeName: fnNode.text, calleeObject: null }
  }
  if (fnNode.type === 'attribute') {
    const obj = fnNode.childForFieldName('object')
    const attr = fnNode.childForFieldName('attribute')
    if (attr) {
      return {
        calleeName: attr.text,
        calleeObject: obj ? obj.text : null,
      }
    }
  }
  return null
}

function splitSuperclassExpr(raw: string): { targetName: string; targetObject: string | null } | null {
  const cleaned = raw.replace(/\[.*\]$/u, '').trim()
  if (!cleaned || cleaned.includes('=')) return null
  const dot = cleaned.lastIndexOf('.')
  if (dot > 0 && dot < cleaned.length - 1) {
    return {
      targetObject: cleaned.slice(0, dot),
      targetName: cleaned.slice(dot + 1),
    }
  }
  return { targetName: cleaned, targetObject: null }
}

function parseImportStatement(node: Node): ExtractedImport[] {
  const out: ExtractedImport[] = []
  for (const child of namedChildrenOf(node)) {
    if (child.type === 'dotted_name') {
      const modName = child.text.trim()
      if (!modName) continue
      const topLocal = modName.split('.')[0] ?? modName
      out.push({
        sourceSpecifier: modName,
        bindings: [{ localName: topLocal, importedName: '*', isDefault: false, isNamespace: true }],
        isDynamic: false,
        startLine: oneBasedStartLine(node),
        endLine: oneBasedEndLine(node),
        evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
      })
    } else if (child.type === 'aliased_import') {
      const nameNode = child.childForFieldName('name')
      const aliasNode = child.childForFieldName('alias')
      const modName = nameNode?.text.trim()
      const localName = aliasNode?.text.trim()
      if (modName && localName) {
        out.push({
          sourceSpecifier: modName,
          bindings: [{ localName, importedName: '*', isDefault: false, isNamespace: true }],
          isDynamic: false,
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
        })
      }
    }
  }
  return out
}

function parseImportFromStatement(node: Node): ExtractedImport | null {
  const moduleNode = node.childForFieldName('module_name')
  let sourceSpecifier = moduleNode?.text.trim() ?? ''

  const namedNodes = namedChildrenOf(node)
  const relImportNode = namedNodes.find(c => c.type === 'relative_import')
  if (relImportNode) {
    sourceSpecifier = relImportNode.text.trim()
  }
  if (!sourceSpecifier) return null

  const bindings: ExtractedImportBinding[] = []
  for (const child of namedNodes) {
    if (child === moduleNode || child === relImportNode) continue
    if (child.type === 'dotted_name') {
      const sym = child.text.trim()
      if (sym) bindings.push({ localName: sym, importedName: sym, isDefault: false, isNamespace: false })
    } else if (child.type === 'aliased_import') {
      const importedName = child.childForFieldName('name')?.text.trim()
      const localName = child.childForFieldName('alias')?.text.trim()
      if (importedName && localName) {
        bindings.push({ localName, importedName, isDefault: false, isNamespace: false })
      }
    } else if (child.type === 'wildcard_import') {
      bindings.push({ localName: '*', importedName: '*', isDefault: false, isNamespace: true })
    }
  }

  return {
    sourceSpecifier,
    bindings,
    isDynamic: false,
    startLine: oneBasedStartLine(node),
    endLine: oneBasedEndLine(node),
    evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
  }
}

/** Extract Python classes, functions/methods, module constants, imports, calls, and inheritance. */
export function extractPythonAst(tree: Tree, relativePath: string): ExtractedFileAst {
  const symbols: GraphSymbolInput[] = []
  const imports: ExtractedImport[] = []
  const exportsList: ExtractedExport[] = []
  const calls: ExtractedCall[] = []
  const inheritances: ExtractedInheritance[] = []

  const seenSymbols = new Set<string>()
  const pushSymbol = (sym: GraphSymbolInput): void => {
    const key = `${sym.symbolType}\0${sym.qualifiedName}`
    if (seenSymbols.has(key)) return
    seenSymbols.add(key)
    symbols.push(sym)
  }

  const parseErrorCount = countParseErrors(tree.rootNode)
  const scopeStack: PythonScopeFrame[] = []

  const currentClassScope = (): PythonScopeFrame | undefined => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      const frame = scopeStack[i]
      if (frame?.kind === 'class') return frame
    }
    return undefined
  }

  const currentCallableScope = (): PythonScopeFrame | undefined => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      const frame = scopeStack[i]
      if (frame?.kind === 'function') return frame
    }
    return currentClassScope()
  }

  const visit = (node: Node): void => {
    if (node.type === 'decorated_definition') {
      const defNode = node.childForFieldName('definition')
      if (defNode) visit(defNode)
      return
    }

    if (node.type === 'import_statement') {
      imports.push(...parseImportStatement(node))
      return
    }

    if (node.type === 'import_from_statement') {
      const imp = parseImportFromStatement(node)
      if (imp) imports.push(imp)
      return
    }

    if (node.type === 'class_definition') {
      const nameNode = node.childForFieldName('name')
      const className = nameNode?.text
      if (className) {
        const isPublic = !className.startsWith('_')
        pushSymbol({
          symbolType: 'class',
          name: className,
          qualifiedName: className,
          signature: buildPythonSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: isPublic,
          contentHash: sha256Text(node.text),
        })
        if (isPublic) {
          exportsList.push({
            localName: className,
            exportedName: className,
            reexportSource: null,
            isDefault: false,
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: buildPythonSignature(node),
          })
        }

        const supers = node.childForFieldName('superclasses')
        if (supers) {
          for (const baseNode of namedChildrenOf(supers)) {
            const parsed = splitSuperclassExpr(baseNode.text)
            if (parsed) {
              inheritances.push({
                classQualifiedName: className,
                classSymbolType: 'class',
                targetName: parsed.targetName,
                targetObject: parsed.targetObject,
                relationshipType: 'INHERITS',
                startLine: oneBasedStartLine(baseNode),
                endLine: oneBasedEndLine(baseNode),
                evidence: sanitizeSnippet(supers.text, MAX_EVIDENCE_LENGTH),
              })
            }
          }
        }

        scopeStack.push({ qualifiedName: className, kind: 'class' })
        const body = node.childForFieldName('body')
        if (body) visit(body)
        scopeStack.pop()
        return
      }
    }

    if (node.type === 'function_definition') {
      const nameNode = node.childForFieldName('name')
      const fnName = nameNode?.text
      if (fnName) {
        const enclosingClass = currentClassScope()
        const parentCallable = scopeStack[scopeStack.length - 1]
        const isMethod = enclosingClass !== undefined && parentCallable?.kind === 'class'
        const qualifiedName = parentCallable ? `${parentCallable.qualifiedName}.${fnName}` : fnName
        const isTopLevelPublic = scopeStack.length === 0 && !fnName.startsWith('_')

        pushSymbol({
          symbolType: isMethod ? 'method' : 'function',
          name: fnName,
          qualifiedName,
          signature: buildPythonSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: isTopLevelPublic,
          contentHash: sha256Text(node.text),
        })
        if (isTopLevelPublic) {
          exportsList.push({
            localName: fnName,
            exportedName: fnName,
            reexportSource: null,
            isDefault: false,
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: buildPythonSignature(node),
          })
        }

        scopeStack.push({ qualifiedName, kind: 'function' })
        const body = node.childForFieldName('body')
        if (body) visit(body)
        scopeStack.pop()
        return
      }
    }

    if (node.type === 'expression_statement' && scopeStack.length === 0) {
      const assign = namedChildAt(node, 0)
      if (assign?.type === 'assignment') {
        const left = assign.childForFieldName('left')
        if (left?.type === 'identifier' && !left.text.startsWith('_')) {
          const symName = left.text
          pushSymbol({
            symbolType: 'variable',
            name: symName,
            qualifiedName: symName,
            signature: buildPythonSignature(assign),
            startLine: oneBasedStartLine(assign),
            endLine: oneBasedEndLine(assign),
            startCol: assign.startPosition.column,
            endCol: assign.endPosition.column,
            isExported: true,
            contentHash: sha256Text(assign.text),
          })
        }
      }
    }

    if (node.type === 'call') {
      const fnNode = node.childForFieldName('function')
      const argsNode = node.childForFieldName('arguments')
      if (fnNode) {
        const parts = parsePythonCallee(fnNode)
        if (parts) {
          const caller = currentCallableScope()
          const assignLeft = node.parent?.type === 'assignment' ? node.parent.childForFieldName('left') : null
          const assignedToVariable = assignLeft?.type === 'identifier' ? assignLeft.text : null
          calls.push({
            callerQualifiedName: caller?.qualifiedName ?? null,
            calleeName: parts.calleeName,
            calleeObject: parts.calleeObject,
            assignedToVariable,
            argumentsCount: argsNode ? argsNode.namedChildren.length : 0,
            isConstructor: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
          })
        }
      }
    }

    for (const child of namedChildrenOf(node)) {
      visit(child)
    }
  }

  visit(tree.rootNode)

  return {
    relativePath,
    language: 'python',
    symbols,
    imports,
    exports: exportsList,
    calls,
    inheritances,
    hasParseErrors: parseErrorCount > 0,
    parseErrorCount,
  }
}
