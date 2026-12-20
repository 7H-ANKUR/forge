/**
 * Offline WASM grammar locator for web-tree-sitter across dev, test, CLI, and packaged Electron.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ForgeCodeGraphError } from '../error.ts'
import type { SupportedCodeLanguage } from '../scanner/index.ts'

/** File names bundled offline under `grammars/`. */
export const GRAMMAR_FILENAMES: Readonly<Record<SupportedCodeLanguage, string>> = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm',
}

/** Core runtime WASM file required by `web-tree-sitter`. */
export const CORE_TREE_SITTER_WASM = 'tree-sitter.wasm'

function candidateGrammarDirs(explicitDir?: string): string[] {
  const dirs: string[] = []
  if (explicitDir) dirs.push(resolve(explicitDir))
  const envDir = process.env.FORGE_CODE_GRAPH_GRAMMARS_DIR
  if (envDir) dirs.push(resolve(envDir))

  const processWithResources = process as NodeJS.Process & { resourcesPath?: string }
  if (typeof processWithResources.resourcesPath === 'string' && processWithResources.resourcesPath.length > 0) {
    dirs.push(join(processWithResources.resourcesPath, 'grammars'))
  }

  dirs.push(resolve(import.meta.dirname, '../grammars'))
  dirs.push(resolve(import.meta.dirname, '../../grammars'))
  dirs.push(resolve(import.meta.dirname, '../../../grammars'))
  dirs.push(resolve(import.meta.dirname, '../../node_modules/tree-sitter-wasms/out'))
  dirs.push(resolve(import.meta.dirname, '../../node_modules/web-tree-sitter'))
  return dirs
}

/** Resolve directory containing `tree-sitter.wasm` and language grammar `.wasm` files. */
export function resolveGrammarsDirectory(explicitDir?: string): string {
  for (const dir of candidateGrammarDirs(explicitDir)) {
    if (existsSync(join(dir, CORE_TREE_SITTER_WASM)) && existsSync(join(dir, GRAMMAR_FILENAMES.typescript))) {
      return dir
    }
  }
  throw new ForgeCodeGraphError(
    'GRAMMAR_MISSING',
    `Unable to locate offline Tree-sitter WASM grammars (${CORE_TREE_SITTER_WASM}, ${GRAMMAR_FILENAMES.typescript})`,
  )
}

/** Resolve full path to `tree-sitter.wasm` or a specific language `.wasm` file. */
export function resolveWasmFilePath(fileName: string, explicitDir?: string): string {
  const checked = candidateGrammarDirs(explicitDir)
  for (const dir of checked) {
    const candidate = join(dir, fileName)
    if (existsSync(candidate)) return candidate
  }
  throw new ForgeCodeGraphError(
    'GRAMMAR_MISSING',
    `Missing offline Tree-sitter WASM file "${fileName}" (checked: ${checked.join(', ')})`,
  )
}

/** Resolve full path to the grammar `.wasm` for one supported code language. */
export function resolveLanguageWasmPath(language: SupportedCodeLanguage, explicitDir?: string): string {
  const fileName = GRAMMAR_FILENAMES[language]
  return resolveWasmFilePath(fileName, explicitDir)
}
