import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'

const here = resolve(fileURLToPath(new URL('.', import.meta.url)))
const grammarsDir = resolve(here, '..', 'grammars')

async function runCoreChecks(modeLabel) {
  const start = performance.now()
  const { DatabaseSync } = await import('node:sqlite')
  const tempRoot = mkdtempSync(join(tmpdir(), 'forge-s3-'))
  const dbPath = join(tempRoot, 'memory.sqlite')

  try {
    const db = new DatabaseSync(dbPath)
    db.exec('PRAGMA journal_mode = WAL;')
    db.exec('PRAGMA foreign_keys = ON;')
    const modeRow = db.prepare('PRAGMA journal_mode').get()
    const fkRow = db.prepare('PRAGMA foreign_keys').get()

    db.exec(`
      CREATE TABLE graph_nodes (
        id TEXT PRIMARY KEY,
        node_kind TEXT NOT NULL
      );
      CREATE TABLE relationships (
        source_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        target_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        relationship_type TEXT NOT NULL
      );
      INSERT INTO graph_nodes VALUES ('n1', 'file'), ('n2', 'file'), ('ext:express', 'external_module');
      INSERT INTO relationships VALUES ('n1', 'n2', 'IMPORTS'), ('n2', 'ext:express', 'IMPORTS');
    `)
    const cteRows = db.prepare(`
      WITH RECURSIVE walk(id, depth) AS (
        SELECT 'n1', 0
        UNION ALL
        SELECT r.target_node_id, w.depth + 1
        FROM walk w
        JOIN relationships r ON r.source_node_id = w.id
        WHERE w.depth < 3
      )
      SELECT id, depth FROM walk ORDER BY depth ASC, id ASC
    `).all()
    db.close()

    const { Parser, Language } = await import('web-tree-sitter')
    await Parser.init({
      locateFile: (scriptName) => {
        const candidate = join(grammarsDir, scriptName)
        return existsSync(candidate) ? candidate : scriptName
      },
    })

    const parser = new Parser()
    const tsLang = await Language.load(join(grammarsDir, 'tree-sitter-typescript.wasm'))
    const tsxLang = await Language.load(join(grammarsDir, 'tree-sitter-tsx.wasm'))
    const jsLang = await Language.load(join(grammarsDir, 'tree-sitter-javascript.wasm'))
    const pyLang = await Language.load(join(grammarsDir, 'tree-sitter-python.wasm'))

    parser.setLanguage(tsLang)
    const tsTree = parser.parse('export class AuthService extends BaseService { login(): boolean { return true } }')
    const tsOk = tsTree !== null && tsTree.rootNode.type === 'program' && !tsTree.rootNode.hasError
    tsTree?.delete()

    parser.setLanguage(tsxLang)
    const tsxTree = parser.parse('export const Button = () => <button type="button">OK</button>')
    const tsxOk = tsxTree !== null && tsxTree.rootNode.type === 'program' && !tsxTree.rootNode.hasError
    tsxTree?.delete()

    parser.setLanguage(jsLang)
    const jsTree = parser.parse('const express = require("express"); export function ping() { return 1 }')
    const jsOk = jsTree !== null && jsTree.rootNode.type === 'program' && !jsTree.rootNode.hasError
    jsTree?.delete()

    parser.setLanguage(pyLang)
    const pyTree = parser.parse('from auth import verify\nclass User:\n    def check(self):\n        return verify()\n')
    const pyOk = pyTree !== null && pyTree.rootNode.type === 'module' && !pyTree.rootNode.hasError
    pyTree?.delete()

    // Error handling check on malformed syntax and missing grammar
    parser.setLanguage(tsLang)
    const brokenTree = parser.parse('export function broken( { return ;;;')
    const malformedRecovered = brokenTree !== null && brokenTree.rootNode.hasError
    brokenTree?.delete()

    let missingRejected = false
    try {
      await Language.load(join(grammarsDir, 'nonexistent-grammar.wasm'))
    } catch {
      missingRejected = true
    }

    parser.delete()

    // Test worker_threads + web-tree-sitter in worker if invoked from main thread
    let workerResult = null
    if (isMainThread) {
      workerResult = await new Promise((resolveWorker, rejectWorker) => {
        const w = new Worker(fileURLToPath(import.meta.url), {
          workerData: { grammarsDir },
        })
        w.once('message', resolveWorker)
        w.once('error', rejectWorker)
      })
    }

    const result = {
      mode: modeLabel,
      nodeVersion: process.version,
      electronVersion: process.versions.electron ?? null,
      platform: process.platform,
      arch: process.arch,
      sqliteJournalMode: modeRow?.journal_mode ?? null,
      sqliteForeignKeys: fkRow?.foreign_keys ?? null,
      cteHopCount: cteRows.length,
      tsOk,
      tsxOk,
      jsOk,
      pyOk,
      malformedRecovered,
      missingRejected,
      workerResult,
      elapsedMs: Number((performance.now() - start).toFixed(2)),
    }
    return result
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

if (!isMainThread) {
  const { Parser, Language } = await import('web-tree-sitter')
  await Parser.init({
    locateFile: (scriptName) => join(workerData.grammarsDir, scriptName),
  })
  const parser = new Parser()
  const py = await Language.load(join(workerData.grammarsDir, 'tree-sitter-python.wasm'))
  parser.setLanguage(py)
  const tree = parser.parse('def hello(x):\n    return x + 1\n')
  const ok = tree !== null && !tree.rootNode.hasError && tree.rootNode.firstChild?.type === 'function_definition'
  tree?.delete()
  parser.delete()
  parentPort?.postMessage({ workerThreadOk: ok, nodeVersion: process.version })
} else if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) {
  const { writeFileSync } = await import('node:fs')
  const require = createRequire(import.meta.url)
  const { app } = require('electron')
  const outIdx = process.argv.indexOf('--out')
  const outFile = outIdx >= 0 ? process.argv[outIdx + 1] : undefined
  const logStep = (step) => {
    if (outFile) writeFileSync(outFile, JSON.stringify({ step }, null, 2), 'utf8')
  }
  logStep('waiting-app-ready')
  void app.whenReady().then(async () => {
    try {
      logStep('running-core-checks')
      const report = await runCoreChecks('electron-main-process')
      const json = JSON.stringify(report, null, 2)
      if (outFile) writeFileSync(outFile, json, 'utf8')
      console.log(json)
      app.exit(0)
    } catch (err) {
      const msg = err instanceof Error ? err.stack ?? err.message : String(err)
      if (outFile) writeFileSync(outFile, JSON.stringify({ error: msg }, null, 2), 'utf8')
      console.error(msg)
      app.exit(1)
    }
  })
} else {
  const mode = process.versions.electron ? 'electron-run-as-node' : 'node-standalone'
  const report = await runCoreChecks(mode)
  console.log(JSON.stringify(report, null, 2))
}
