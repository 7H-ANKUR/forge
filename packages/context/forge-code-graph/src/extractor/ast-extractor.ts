/**
 * Language-agnostic AST extractor entry point dispatching TS/TSX/JS and Python extractors.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import type { TreeSitterParserManager } from '../parser/parser-manager.ts'
import type { SupportedCodeLanguage } from '../scanner/index.ts'
import { extractPythonAst } from './python-extractor.ts'
import { extractTsJsAst } from './ts-js-extractor.ts'
import type { ExtractedFileAst } from './types.ts'

export interface ExtractSourceInput {
  relativePath: string
  language: SupportedCodeLanguage
  sourceCode: string
}

/** Parse and extract structured AST entities & relationships from one source file. */
export async function extractAstFromSource(
  parserManager: TreeSitterParserManager,
  input: ExtractSourceInput,
): Promise<ExtractedFileAst> {
  return parserManager.withParsedTree(input.language, input.sourceCode, (tree) => {
    if (input.language === 'python') {
      return extractPythonAst(tree, input.relativePath)
    }
    return extractTsJsAst(tree, input.relativePath, input.language)
  })
}
