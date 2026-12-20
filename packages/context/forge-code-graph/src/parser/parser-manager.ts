/**
 * Pooled web-tree-sitter WASM runtime and Language cache with deterministic cleanup.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { Language, Parser, type Tree } from 'web-tree-sitter'
import { ForgeCodeGraphError } from '../error.ts'
import type { SupportedCodeLanguage } from '../scanner/index.ts'
import {
  CORE_TREE_SITTER_WASM,
  resolveLanguageWasmPath,
  resolveWasmFilePath,
} from './language-registry.ts'

/** Semver tag recorded in `index_versions` for parser invalidation tracking. */
export const PARSER_ENGINE_VERSION = 'forge-ts-wasm-0.25.10-v1'

let globalInitPromise: Promise<void> | undefined

/** Initialize `web-tree-sitter` runtime once per process/worker thread. */
async function ensureWebTreeSitterInitialized(explicitGrammarsDir?: string): Promise<void> {
  if (!globalInitPromise) {
    globalInitPromise = (async () => {
      const coreWasmPath = resolveWasmFilePath(CORE_TREE_SITTER_WASM, explicitGrammarsDir)
      await Parser.init({
        locateFile(scriptName: string) {
          if (scriptName === CORE_TREE_SITTER_WASM) return coreWasmPath
          return resolveWasmFilePath(scriptName, explicitGrammarsDir)
        },
      })
    })().catch((error: unknown) => {
      globalInitPromise = undefined
      if (error instanceof ForgeCodeGraphError) throw error
      throw new ForgeCodeGraphError('PARSER_INIT_FAILED', 'Failed to initialize web-tree-sitter WASM runtime', {
        cause: error,
      })
    })
  }
  await globalInitPromise
}

/**
 * Manages cached Tree-sitter `Language` grammars and reusable `Parser` instances per thread.
 * Ensures every parsed `Tree` is explicitly freed via `.delete()` to avoid WASM heap growth.
 */
export class TreeSitterParserManager {
  private readonly explicitGrammarsDir: string | undefined
  private readonly languages = new Map<SupportedCodeLanguage, Language>()
  private readonly parsers = new Map<SupportedCodeLanguage, Parser>()
  private readonly languageLoads = new Map<SupportedCodeLanguage, Promise<Language>>()
  private disposed = false

  constructor(options?: { grammarsDir?: string | undefined }) {
    this.explicitGrammarsDir = options?.grammarsDir
  }

  /** Warm up WASM core runtime cleanly before parsing files. */
  async init(): Promise<void> {
    if (this.disposed) {
      throw new ForgeCodeGraphError('PARSER_INIT_FAILED', 'Parser manager has already been disposed')
    }
    await ensureWebTreeSitterInitialized(this.explicitGrammarsDir)
  }

  /** Load and cache one compiled `.wasm` grammar for `language`. */
  async getLanguage(language: SupportedCodeLanguage): Promise<Language> {
    await this.init()
    const existing = this.languages.get(language)
    if (existing) return existing

    const inflight = this.languageLoads.get(language)
    if (inflight) return inflight

    const loadPromise = (async () => {
      const wasmPath = resolveLanguageWasmPath(language, this.explicitGrammarsDir)
      try {
        const lang = await Language.load(wasmPath)
        this.languages.set(language, lang)
        return lang
      } catch (error: unknown) {
        if (error instanceof ForgeCodeGraphError) throw error
        throw new ForgeCodeGraphError(
          'PARSER_INIT_FAILED',
          `Failed to load Tree-sitter grammar for "${language}" at ${wasmPath}`,
          { cause: error },
        )
      } finally {
        this.languageLoads.delete(language)
      }
    })()

    this.languageLoads.set(language, loadPromise)
    return loadPromise
  }

  /** Parse source text using a reusable parser for `language` and release the AST cleanly afterwards. */
  async withParsedTree<T>(
    language: SupportedCodeLanguage,
    sourceCode: string,
    fn: (tree: Tree) => T,
  ): Promise<T> {
    const grammar = await this.getLanguage(language)
    let parser = this.parsers.get(language)
    if (!parser) {
      parser = new Parser()
      parser.setLanguage(grammar)
      this.parsers.set(language, parser)
    }
    const tree = parser.parse(sourceCode)
    if (!tree) {
      throw new ForgeCodeGraphError('PARSE_FAILED', `Tree-sitter returned null tree for ${language}`)
    }
    try {
      return fn(tree)
    } finally {
      tree.delete()
    }
  }

  /** Delete all native WASM parser handles owned by this manager. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const parser of this.parsers.values()) {
      parser.delete()
    }
    this.parsers.clear()
    this.languages.clear()
  }
}
