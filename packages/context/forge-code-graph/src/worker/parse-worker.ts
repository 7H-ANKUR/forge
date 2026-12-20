/**
 * Background Node worker_threads parser worker.
 * Performs file reading, Tree-sitter WASM parsing, AST extraction, and secret scrubbing ONLY.
 * Never opens or writes SQLite directly.
 * @module @deepseek-ai/dsh-forge-code-graph
 */

import { readFileSync } from 'node:fs'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { extractAstFromSource } from '../extractor/ast-extractor.ts'
import type { ExtractedFileAst } from '../extractor/types.ts'
import { TreeSitterParserManager } from '../parser/parser-manager.ts'
import type { SupportedCodeLanguage } from '../scanner/file-walker.ts'

export interface WorkerParseFileJob {
  readonly relativePath: string
  readonly absolutePath: string
  readonly language: SupportedCodeLanguage
}

export interface WorkerParseRequest {
  readonly type: 'parse'
  readonly requestId: string
  readonly files: readonly WorkerParseFileJob[]
}

export interface WorkerShutdownRequest {
  readonly type: 'shutdown'
}

export type WorkerControlMessage = WorkerParseRequest | WorkerShutdownRequest

export interface WorkerParseItemResult {
  readonly relativePath: string
  readonly ok: boolean
  readonly ast?: ExtractedFileAst
  readonly errorMessage?: string
}

export interface WorkerParseResponse {
  readonly requestId: string
  readonly results: WorkerParseItemResult[]
}

interface ParseWorkerInitData {
  readonly grammarsDir?: string | undefined
}

async function handleWorkerMessage(
  parserManager: TreeSitterParserManager,
  port: NonNullable<typeof parentPort>,
  msg: WorkerControlMessage,
): Promise<void> {
  if (msg.type === 'shutdown') {
    parserManager.dispose()
    port.close()
    return
  }

  const results: WorkerParseItemResult[] = []
  for (const file of msg.files) {
    try {
      const sourceCode = readFileSync(file.absolutePath, 'utf8')
      const ast = await extractAstFromSource(parserManager, {
        relativePath: file.relativePath,
        language: file.language,
        sourceCode,
      })
      results.push({ relativePath: file.relativePath, ok: true, ast })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      results.push({ relativePath: file.relativePath, ok: false, errorMessage: message })
    }
  }

  const response: WorkerParseResponse = {
    requestId: msg.requestId,
    results,
  }
  port.postMessage(response)
}

if (!isMainThread && parentPort) {
  const initData = (workerData ?? {}) as ParseWorkerInitData
  const parserManager = new TreeSitterParserManager({ grammarsDir: initData.grammarsDir })
  const port = parentPort

  port.on('message', (msg: WorkerControlMessage) => {
    void handleWorkerMessage(parserManager, port, msg)
  })
}
