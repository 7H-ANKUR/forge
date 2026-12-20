/**
 * Tree-sitter AST extractor for TypeScript, TSX, and JavaScript (ESM + CommonJS).
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { GraphSymbolInput, SymbolKind } from '@deepseek-ai/dsh-forge-memory-store'
import type { Node, Tree } from 'web-tree-sitter'
import type { SupportedCodeLanguage } from '../scanner/index.ts'
import {
  MAX_EVIDENCE_LENGTH,
  MAX_SIGNATURE_LENGTH,
  buildNodeSignature,
  countParseErrors,
  namedChildAt,
  namedChildrenOf,
  oneBasedEndLine,
  oneBasedStartLine,
  sanitizeSnippet,
  sha256Text,
  unquoteLiteral,
} from './ast-helpers.ts'
import type {
  ExtractedCall,
  ExtractedExport,
  ExtractedFileAst,
  ExtractedImport,
  ExtractedImportBinding,
  ExtractedInheritance,
} from './types.ts'

interface ScopeFrame {
  readonly qualifiedName: string
  readonly kind: 'class' | 'function'
}

function isExportedAncestor(node: Node): boolean {
  let cur: Node | null = node.parent
  while (cur) {
    if (cur.type === 'export_statement') return true
    if (cur.type === 'program' || cur.type === 'statement_block' || cur.type === 'class_body') break
    cur = cur.parent
  }
  return false
}

function hasDefaultExportModifier(node: Node): boolean {
  const parent = node.parent
  if (!parent || parent.type !== 'export_statement') return false
  for (let i = 0; i < parent.childCount; i += 1) {
    if (parent.child(i)?.type === 'default') return true
  }
  return false
}

function extractCalleeParts(callee: Node): { calleeName: string; calleeObject: string | null } | null {
  if (callee.type === 'identifier' || callee.type === 'property_identifier') {
    return { calleeName: callee.text, calleeObject: null }
  }
  if (callee.type === 'member_expression') {
    const objNode = callee.childForFieldName('object')
    const propNode = callee.childForFieldName('property')
    if (propNode) {
      return {
        calleeName: propNode.text,
        calleeObject: objNode ? objNode.text : null,
      }
    }
  }
  return null
}

function splitHeritageTarget(raw: string): { targetName: string; targetObject: string | null } {
  const stripped = raw.replace(/<[^>]*>$/u, '').trim()
  const dotIdx = stripped.lastIndexOf('.')
  if (dotIdx > 0 && dotIdx < stripped.length - 1) {
    return {
      targetObject: stripped.slice(0, dotIdx),
      targetName: stripped.slice(dotIdx + 1),
    }
  }
  return { targetName: stripped, targetObject: null }
}

function parseImportStatement(node: Node): ExtractedImport | null {
  const sourceNode = node.childForFieldName('source')
  if (!sourceNode) return null
  const sourceSpecifier = unquoteLiteral(sourceNode.text)
  if (!sourceSpecifier) return null

  const bindings: ExtractedImportBinding[] = []
  const clause = namedChildrenOf(node).find(child => child.type === 'import_clause')
  if (clause) {
    for (const child of namedChildrenOf(clause)) {
      if (child.type === 'identifier') {
        bindings.push({
          localName: child.text,
          importedName: 'default',
          isDefault: true,
          isNamespace: false,
        })
      } else if (child.type === 'namespace_import') {
        const aliasNode = namedChildrenOf(child).find(c => c.type === 'identifier')
        if (aliasNode) {
          bindings.push({
            localName: aliasNode.text,
            importedName: '*',
            isDefault: false,
            isNamespace: true,
          })
        }
      } else if (child.type === 'named_imports') {
        for (const spec of namedChildrenOf(child)) {
          if (spec.type !== 'import_specifier') continue
          const nameNode = spec.childForFieldName('name')
          const aliasNode = spec.childForFieldName('alias')
          const importedName = nameNode?.text ?? spec.text
          const localName = aliasNode?.text ?? importedName
          bindings.push({
            localName,
            importedName,
            isDefault: false,
            isNamespace: false,
          })
        }
      }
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

function countArguments(argsNode: Node | null): number {
  if (!argsNode) return 0
  return argsNode.namedChildren.length
}

function assignedVariableName(exprNode: Node): string | null {
  const parent = exprNode.parent
  if (!parent) return null
  if (parent.type === 'variable_declarator') {
    const lhs = parent.childForFieldName('name')
    return lhs?.type === 'identifier' ? lhs.text : null
  }
  if (parent.type === 'assignment_expression') {
    const lhs = parent.childForFieldName('left')
    return lhs?.type === 'identifier' ? lhs.text : null
  }
  return null
}

/** Extract symbols, imports, exports, calls, and inheritance relationships from a TS/TSX/JS AST. */
export function extractTsJsAst(
  tree: Tree,
  relativePath: string,
  language: Extract<SupportedCodeLanguage, 'typescript' | 'tsx' | 'javascript'>,
): ExtractedFileAst {
  const symbols: GraphSymbolInput[] = []
  const imports: ExtractedImport[] = []
  const exportsList: ExtractedExport[] = []
  const calls: ExtractedCall[] = []
  const inheritances: ExtractedInheritance[] = []

  const seenSymbolKeys = new Set<string>()
  const pushSymbol = (sym: GraphSymbolInput): void => {
    const key = `${sym.symbolType}\0${sym.qualifiedName}`
    if (seenSymbolKeys.has(key)) return
    seenSymbolKeys.add(key)
    symbols.push(sym)
  }

  const parseErrorCount = countParseErrors(tree.rootNode)
  const scopeStack: ScopeFrame[] = []

  const currentClassScope = (): ScopeFrame | undefined => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      const frame = scopeStack[i]
      if (frame?.kind === 'class') return frame
    }
    return undefined
  }

  const currentCallableScope = (): ScopeFrame | undefined => {
    for (let i = scopeStack.length - 1; i >= 0; i -= 1) {
      const frame = scopeStack[i]
      if (frame?.kind === 'function') return frame
    }
    return currentClassScope()
  }

  const visit = (node: Node): void => {
    if (node.type === 'import_statement') {
      const parsed = parseImportStatement(node)
      if (parsed) imports.push(parsed)
      return
    }

    if (node.type === 'export_statement') {
      const sourceNode = node.childForFieldName('source')
      const reexportSource = sourceNode ? unquoteLiteral(sourceNode.text) : null
      if (reexportSource) {
        const reexportBindings: ExtractedImportBinding[] = []
        const exportClause = namedChildrenOf(node).find(c => c.type === 'export_clause')
        const namespaceExport = namedChildrenOf(node).find(c => c.type === 'namespace_export')
        if (exportClause) {
          for (const spec of namedChildrenOf(exportClause)) {
            if (spec.type !== 'export_specifier') continue
            const origName = spec.childForFieldName('name')?.text ?? spec.text
            const exportedName = spec.childForFieldName('alias')?.text ?? origName
            reexportBindings.push({
              localName: exportedName,
              importedName: origName,
              isDefault: false,
              isNamespace: false,
            })
            exportsList.push({
              localName: origName,
              exportedName,
              reexportSource,
              isDefault: exportedName === 'default',
              isNamespaceReexport: false,
              startLine: oneBasedStartLine(node),
              endLine: oneBasedEndLine(node),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
          }
        } else if (namespaceExport || node.text.includes('*')) {
          const nsName = (namespaceExport ? namedChildrenOf(namespaceExport).find(c => c.type === 'identifier')?.text : undefined) ?? '*'
          exportsList.push({
            localName: '*',
            exportedName: nsName,
            reexportSource,
            isDefault: false,
            isNamespaceReexport: true,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
          })
        }
        imports.push({
          sourceSpecifier: reexportSource,
          bindings: reexportBindings,
          isDynamic: false,
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
        })
      } else {
        const exportClause = namedChildrenOf(node).find(c => c.type === 'export_clause')
        if (exportClause) {
          for (const spec of namedChildrenOf(exportClause)) {
            if (spec.type !== 'export_specifier') continue
            const localName = spec.childForFieldName('name')?.text ?? spec.text
            const exportedName = spec.childForFieldName('alias')?.text ?? localName
            exportsList.push({
              localName,
              exportedName,
              reexportSource: null,
              isDefault: exportedName === 'default',
              isNamespaceReexport: false,
              startLine: oneBasedStartLine(spec),
              endLine: oneBasedEndLine(spec),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
          }
        }
        if (node.children.some(c => c?.type === 'default')) {
          const valueNode = node.childForFieldName('value') ?? namedChildAt(node, 0)
          const localName = valueNode?.type === 'identifier' ? valueNode.text : null
          if (localName) {
            exportsList.push({
              localName,
              exportedName: 'default',
              reexportSource: null,
              isDefault: true,
              isNamespaceReexport: false,
              startLine: oneBasedStartLine(node),
              endLine: oneBasedEndLine(node),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
          }
        }
      }
      for (const child of namedChildrenOf(node)) visit(child)
      return
    }

    if (node.type === 'class_declaration' || node.type === 'abstract_class_declaration') {
      const nameNode = node.childForFieldName('name')
      const className = nameNode?.text
      if (className) {
        const exported = isExportedAncestor(node)
        pushSymbol({
          symbolType: 'class',
          name: className,
          qualifiedName: className,
          signature: buildNodeSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: exported,
          contentHash: sha256Text(node.text),
        })
        if (exported) {
          exportsList.push({
            localName: className,
            exportedName: hasDefaultExportModifier(node) ? 'default' : className,
            reexportSource: null,
            isDefault: hasDefaultExportModifier(node),
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text.split(/\r?\n/u)[0] ?? className, MAX_EVIDENCE_LENGTH),
          })
        }

        const heritage = namedChildrenOf(node).find(c => c.type === 'class_heritage')
        if (heritage) {
          for (const clause of namedChildrenOf(heritage)) {
            if (clause.type === 'extends_clause') {
              const targetNode = clause.childForFieldName('value') ?? namedChildAt(clause, 0)
              if (targetNode) {
                const { targetName, targetObject } = splitHeritageTarget(targetNode.text)
                if (targetName) {
                  inheritances.push({
                    classQualifiedName: className,
                    classSymbolType: 'class',
                    targetName,
                    targetObject,
                    relationshipType: 'INHERITS',
                    startLine: oneBasedStartLine(clause),
                    endLine: oneBasedEndLine(clause),
                    evidence: sanitizeSnippet(clause.text, MAX_EVIDENCE_LENGTH),
                  })
                }
              }
            } else if (clause.type === 'implements_clause') {
              for (const implNode of namedChildrenOf(clause)) {
                const { targetName, targetObject } = splitHeritageTarget(implNode.text)
                if (targetName) {
                  inheritances.push({
                    classQualifiedName: className,
                    classSymbolType: 'class',
                    targetName,
                    targetObject,
                    relationshipType: 'IMPLEMENTS',
                    startLine: oneBasedStartLine(implNode),
                    endLine: oneBasedEndLine(implNode),
                    evidence: sanitizeSnippet(clause.text, MAX_EVIDENCE_LENGTH),
                  })
                }
              }
            }
          }
        }

        scopeStack.push({ qualifiedName: className, kind: 'class' })
        for (const child of namedChildrenOf(node)) visit(child)
        scopeStack.pop()
        return
      }
    }

    if (node.type === 'interface_declaration') {
      const nameNode = node.childForFieldName('name')
      const ifaceName = nameNode?.text
      if (ifaceName) {
        const exported = isExportedAncestor(node)
        pushSymbol({
          symbolType: 'interface',
          name: ifaceName,
          qualifiedName: ifaceName,
          signature: buildNodeSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: exported,
          contentHash: sha256Text(node.text),
        })
        if (exported) {
          exportsList.push({
            localName: ifaceName,
            exportedName: ifaceName,
            reexportSource: null,
            isDefault: false,
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text.split(/\r?\n/u)[0] ?? ifaceName, MAX_EVIDENCE_LENGTH),
          })
        }
        const extClause = namedChildrenOf(node).find(c => c.type === 'extends_type_clause')
        if (extClause) {
          for (const targetNode of namedChildrenOf(extClause)) {
            const { targetName, targetObject } = splitHeritageTarget(targetNode.text)
            if (targetName) {
              inheritances.push({
                classQualifiedName: ifaceName,
                classSymbolType: 'interface',
                targetName,
                targetObject,
                relationshipType: 'INHERITS',
                startLine: oneBasedStartLine(targetNode),
                endLine: oneBasedEndLine(targetNode),
                evidence: sanitizeSnippet(extClause.text, MAX_EVIDENCE_LENGTH),
              })
            }
          }
        }
      }
      return
    }

    if (node.type === 'type_alias_declaration' || node.type === 'enum_declaration') {
      const symbolType: SymbolKind = node.type === 'enum_declaration' ? 'enum' : 'type'
      const nameNode = node.childForFieldName('name')
      const symName = nameNode?.text
      if (symName) {
        const exported = isExportedAncestor(node)
        pushSymbol({
          symbolType,
          name: symName,
          qualifiedName: symName,
          signature: buildNodeSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: exported,
          contentHash: sha256Text(node.text),
        })
        if (exported) {
          exportsList.push({
            localName: symName,
            exportedName: symName,
            reexportSource: null,
            isDefault: false,
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text.split(/\r?\n/u)[0] ?? symName, MAX_EVIDENCE_LENGTH),
          })
        }
      }
      return
    }

    if (node.type === 'method_definition') {
      const nameNode = node.childForFieldName('name')
      const methodName = nameNode?.text
      const enclosingClass = currentClassScope()
      if (methodName) {
        const qualifiedName = enclosingClass ? `${enclosingClass.qualifiedName}.${methodName}` : methodName
        pushSymbol({
          symbolType: 'method',
          name: methodName,
          qualifiedName,
          signature: buildNodeSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: false,
          contentHash: sha256Text(node.text),
        })
        scopeStack.push({ qualifiedName, kind: 'function' })
        for (const child of namedChildrenOf(node)) visit(child)
        scopeStack.pop()
        return
      }
    }

    if (node.type === 'function_declaration' || node.type === 'generator_function_declaration') {
      const nameNode = node.childForFieldName('name')
      const fnName = nameNode?.text
      if (fnName) {
        const parentFn = currentCallableScope()
        const qualifiedName = parentFn ? `${parentFn.qualifiedName}.${fnName}` : fnName
        const exported = isExportedAncestor(node)
        pushSymbol({
          symbolType: 'function',
          name: fnName,
          qualifiedName,
          signature: buildNodeSignature(node),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: exported,
          contentHash: sha256Text(node.text),
        })
        if (exported && !parentFn) {
          exportsList.push({
            localName: fnName,
            exportedName: hasDefaultExportModifier(node) ? 'default' : fnName,
            reexportSource: null,
            isDefault: hasDefaultExportModifier(node),
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(node.text.split(/\r?\n/u)[0] ?? fnName, MAX_EVIDENCE_LENGTH),
          })
        }
        scopeStack.push({ qualifiedName, kind: 'function' })
        for (const child of namedChildrenOf(node)) visit(child)
        scopeStack.pop()
        return
      }
    }

    if (node.type === 'variable_declarator') {
      const nameNode = node.childForFieldName('name')
      const valueNode = node.childForFieldName('value')
      const declParent = node.parent
      const topLevel =
        declParent?.parent?.type === 'program'
        || (declParent?.parent?.type === 'export_statement' && declParent.parent.parent?.type === 'program')
      const isFunctionValue =
        valueNode?.type === 'arrow_function' || valueNode?.type === 'function_expression' || valueNode?.type === 'function'

      if (nameNode?.type === 'identifier' && (isFunctionValue || topLevel)) {
        const symName = nameNode.text
        const parentFn = currentCallableScope()
        const qualifiedName = parentFn ? `${parentFn.qualifiedName}.${symName}` : symName
        const exported = declParent ? isExportedAncestor(declParent) : false
        const symbolType: SymbolKind = isFunctionValue ? 'function' : 'variable'
        const sigTarget = declParent ?? node

        pushSymbol({
          symbolType,
          name: symName,
          qualifiedName,
          signature: sanitizeSnippet(buildNodeSignature(sigTarget), MAX_SIGNATURE_LENGTH),
          startLine: oneBasedStartLine(node),
          endLine: oneBasedEndLine(node),
          startCol: node.startPosition.column,
          endCol: node.endPosition.column,
          isExported: exported,
          contentHash: sha256Text(node.text),
        })
        if (exported && !parentFn) {
          exportsList.push({
            localName: symName,
            exportedName: symName,
            reexportSource: null,
            isDefault: false,
            isNamespaceReexport: false,
            startLine: oneBasedStartLine(node),
            endLine: oneBasedEndLine(node),
            evidence: sanitizeSnippet(sigTarget.text.split(/\r?\n/u)[0] ?? symName, MAX_EVIDENCE_LENGTH),
          })
        }

        if (valueNode && isFunctionValue) {
          scopeStack.push({ qualifiedName, kind: 'function' })
          for (const child of namedChildrenOf(valueNode)) visit(child)
          scopeStack.pop()
          return
        }
      }
    }

    if (node.type === 'call_expression') {
      const fnNode = node.childForFieldName('function')
      const argsNode = node.childForFieldName('arguments')
      const firstArg = argsNode ? namedChildAt(argsNode, 0) : undefined
      if (fnNode) {
        if (fnNode.text === 'require' && firstArg?.type === 'string') {
          const spec = unquoteLiteral(firstArg.text)
          if (spec) {
            const bindings: ExtractedImportBinding[] = []
            if (node.parent?.type === 'variable_declarator') {
              const lhs = node.parent.childForFieldName('name')
              if (lhs?.type === 'identifier') {
                bindings.push({ localName: lhs.text, importedName: 'default', isDefault: true, isNamespace: false })
              } else if (lhs?.type === 'object_pattern') {
                for (const prop of namedChildrenOf(lhs)) {
                  if (prop.type === 'shorthand_property_identifier_pattern') {
                    bindings.push({ localName: prop.text, importedName: prop.text, isDefault: false, isNamespace: false })
                  } else if (prop.type === 'pair_pattern') {
                    const key = prop.childForFieldName('key')?.text
                    const val = prop.childForFieldName('value')?.text
                    if (key && val) {
                      bindings.push({ localName: val, importedName: key, isDefault: false, isNamespace: false })
                    }
                  }
                }
              }
            }
            imports.push({
              sourceSpecifier: spec,
              bindings,
              isDynamic: false,
              startLine: oneBasedStartLine(node),
              endLine: oneBasedEndLine(node),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
            return
          }
        }

        if (fnNode.type === 'import' && firstArg?.type === 'string') {
          const spec = unquoteLiteral(firstArg.text)
          if (spec) {
            imports.push({
              sourceSpecifier: spec,
              bindings: [],
              isDynamic: true,
              startLine: oneBasedStartLine(node),
              endLine: oneBasedEndLine(node),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
          }
        } else {
          const parts = extractCalleeParts(fnNode)
          if (parts) {
            const caller = currentCallableScope()
            calls.push({
              callerQualifiedName: caller?.qualifiedName ?? null,
              calleeName: parts.calleeName,
              calleeObject: parts.calleeObject,
              assignedToVariable: assignedVariableName(node),
              argumentsCount: countArguments(argsNode),
              isConstructor: false,
              startLine: oneBasedStartLine(node),
              endLine: oneBasedEndLine(node),
              evidence: sanitizeSnippet(node.text, MAX_EVIDENCE_LENGTH),
            })
          }
        }
      }
    }

    if (node.type === 'new_expression') {
      const ctorNode = node.childForFieldName('constructor')
      const argsNode = node.childForFieldName('arguments')
      if (ctorNode) {
        const parts = extractCalleeParts(ctorNode)
        if (parts) {
          const caller = currentCallableScope()
          calls.push({
            callerQualifiedName: caller?.qualifiedName ?? null,
            calleeName: parts.calleeName,
            calleeObject: parts.calleeObject,
            assignedToVariable: assignedVariableName(node),
            argumentsCount: countArguments(argsNode),
            isConstructor: true,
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
    language,
    symbols,
    imports,
    exports: exportsList,
    calls,
    inheritances,
    hasParseErrors: parseErrorCount > 0,
    parseErrorCount,
  }
}
