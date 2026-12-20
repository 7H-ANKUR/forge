import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { Parser, Language } from 'web-tree-sitter'

const here = resolve(fileURLToPath(new URL('.', import.meta.url)))
const grammarsDir = resolve(here, '..', 'grammars')

function langForExt(relPath) {
  if (relPath.endsWith('.tsx')) return 'tsx'
  if (relPath.endsWith('.ts')) return 'typescript'
  if (relPath.endsWith('.js') || relPath.endsWith('.jsx')) return 'javascript'
  if (relPath.endsWith('.py')) return 'python'
  return null
}

function quickExtractFromTree(relPath, langName, rootNode, text) {
  const symbols = []
  const calls = []
  const imports = []

  const stack = [{ node: rootNode, parentName: null }]
  while (stack.length > 0) {
    const { node, parentName } = stack.pop()
    const type = node.type

    if (type === 'import_statement' || type === 'import_from_statement') {
      const modNode = node.childForFieldName('source') ?? node.childForFieldName('module_name')
      if (modNode) {
        const spec = text.slice(modNode.startIndex, modNode.endIndex).replace(/^['"]|['"]$/g, '')
        imports.push({ specifier: spec, line: node.startPosition.row + 1 })
      }
    }

    let nextParent = parentName
    if (
      type === 'function_declaration'
      || type === 'class_declaration'
      || type === 'interface_declaration'
      || type === 'method_definition'
      || type === 'function_definition'
      || type === 'class_definition'
    ) {
      const nameNode = node.childForFieldName('name')
      if (nameNode) {
        const symName = text.slice(nameNode.startIndex, nameNode.endIndex)
        const qualified = parentName ? `${parentName}.${symName}` : symName
        symbols.push({
          name: symName,
          qualifiedName: qualified,
          symbolType: type.includes('class')
            ? 'class'
            : type.includes('interface')
              ? 'interface'
              : type.includes('method')
                ? 'method'
                : 'function',
          startLine: node.startPosition.row + 1,
          endLine: node.endPosition.row + 1,
        })
        nextParent = qualified
      }
    } else if (type === 'call_expression' || type === 'call') {
      const fnNode = node.childForFieldName('function')
      if (fnNode) {
        const callee = text.slice(fnNode.startIndex, fnNode.endIndex)
        if (callee.length > 0 && callee.length <= 64) {
          calls.push({
            callerQualified: parentName,
            callee,
            line: node.startPosition.row + 1,
          })
        }
      }
    }

    for (let i = node.namedChildCount - 1; i >= 0; i -= 1) {
      const child = node.namedChild(i)
      if (child) stack.push({ node: child, parentName: nextParent })
    }
  }

  return { relPath, langName, symbols, calls, imports }
}

if (!isMainThread) {
  await Parser.init({
    locateFile: (name) => join(workerData.grammarsDir, name),
  })
  const parser = new Parser()
  const langs = {
    typescript: await Language.load(join(workerData.grammarsDir, 'tree-sitter-typescript.wasm')),
    tsx: await Language.load(join(workerData.grammarsDir, 'tree-sitter-tsx.wasm')),
    javascript: await Language.load(join(workerData.grammarsDir, 'tree-sitter-javascript.wasm')),
    python: await Language.load(join(workerData.grammarsDir, 'tree-sitter-python.wasm')),
  }

  parentPort?.on('message', (msg) => {
    const out = []
    for (const item of msg.files) {
      const text = readFileSync(item.absPath, 'utf8')
      const contentHash = createHash('sha256').update(text).digest('hex')
      const lang = langs[item.langName]
      parser.setLanguage(lang)
      const tree = parser.parse(text)
      if (tree) {
        const extracted = quickExtractFromTree(item.relPath, item.langName, tree.rootNode, text)
        out.push({
          ...extracted,
          contentHash,
          fileSize: Buffer.byteLength(text, 'utf8'),
          lineCount: text.split('\n').length,
          hasError: tree.rootNode.hasError,
        })
        tree.delete()
      }
    }
    parentPort?.postMessage({ batchId: msg.batchId, results: out })
  })
} else {
  const workRoot = mkdtempSync(join(tmpdir(), 'forge-s9-bench-'))
  try {
    // Generate ~50,000 lines across 240 files (TS, JS, Python) across modules
    const repoDir = join(workRoot, 'repo')
    const modules = ['auth', 'billing', 'catalog', 'orders', 'users', 'analytics']
    const files = []
    let totalLines = 0

    for (let m = 0; m < modules.length; m += 1) {
      const modName = modules[m]
      const modDir = join(repoDir, 'src', modName)
      mkdirSync(modDir, { recursive: true })
      for (let f = 0; f < 60; f += 1) {
        const prevMod = modules[(m + 5) % modules.length]
        const prevFile = `./helper_${f % 10}`
        const isPy = f % 3 === 2
        const isJs = f % 3 === 1
        let lines = []
        if (isPy) {
          lines.push(`from ..${prevMod}.service_${f % 5} import compute_value_${f % 5}`)
          lines.push(`import json`)
          lines.push('')
          lines.push(`class ${modName}Handler${f}:`)
          for (let fn = 0; fn < 18; fn += 1) {
            lines.push(`    def process_step_${fn}(self, item_id, payload):`)
            lines.push(`        base = compute_value_${f % 5}(item_id)`)
            lines.push(`        score = base + ${fn}`)
            lines.push(`        if score > 10:`)
            lines.push(`            return json.dumps({"id": item_id, "score": score})`)
            lines.push(`        return str(score)`)
            lines.push('')
          }
          lines.push(`def entry_${modName}_${f}(item_id):`)
          lines.push(`    handler = ${modName}Handler${f}()`)
          lines.push(`    return handler.process_step_0(item_id, {})`)
        } else if (isJs) {
          lines.push(`import { sharedUtil_${f % 5} } from './file_${(f + 1) % 60}.js'`)
          lines.push(`import pino from 'pino'`)
          lines.push('')
          lines.push(`export class ${modName}Service${f} {`)
          for (let fn = 0; fn < 20; fn += 1) {
            lines.push(`  handleTask${fn}(input) {`)
            lines.push(`    const next = sharedUtil_${f % 5}(input, ${fn})`)
            lines.push(`    const tag = String(next)`)
            lines.push(`    pino.info(tag)`)
            lines.push(`    return { ok: true, value: next, tag }`)
            lines.push(`  }`)
            lines.push('')
          }
          lines.push(`}`)
          lines.push(`export function run${modName}Js${f}(arg) {`)
          lines.push(`  return new ${modName}Service${f}().handleTask0(arg)`)
          lines.push(`}`)
        } else {
          lines.push(`import { helperFn_${f % 5} } from '${prevFile}'`)
          lines.push(`import express from 'express'`)
          lines.push('')
          lines.push(`export interface ${modName}Payload${f} { id: string; count: number }`)
          lines.push(`export class ${modName}Controller${f} {`)
          for (let fn = 0; fn < 25; fn += 1) {
            lines.push(`  executeOp${fn}(payload: ${modName}Payload${f}): number {`)
            lines.push(`    const res = helperFn_${f % 5}(payload.count + ${fn})`)
            lines.push(`    const adjusted = this.normalizeCount${f}(res)`)
            lines.push(`    return adjusted + payload.count`)
            lines.push(`  }`)
          }
          lines.push(`  normalizeCount${f}(v: number): number { return v * 2 }`)
          lines.push(`}`)
          lines.push(`export function helper_${f % 10}(n: number): number {`)
          lines.push(`  return n + 1`)
          lines.push(`}`)
        }
        const content = lines.join('\n')
        const ext = isPy ? 'py' : isJs ? 'js' : 'ts'
        const relPath = `src/${modName}/file_${f}.${ext}`
        const absPath = join(repoDir, relPath)
        writeFileSync(absPath, content, 'utf8')
        totalLines += lines.length
        files.push({ relPath, absPath, langName: langForExt(relPath) })
      }
    }

    const workerCount = Math.min(4, Math.max(1, availableParallelism() - 1))
    const workers = Array.from({ length: workerCount }, () => new Worker(fileURLToPath(import.meta.url), {
      workerData: { grammarsDir },
    }))

    const dbPath = join(workRoot, 'memory.sqlite')
    const db = new DatabaseSync(dbPath)
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE files (
        id TEXT PRIMARY KEY,
        relative_path TEXT UNIQUE NOT NULL,
        language TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        file_size INTEGER NOT NULL
      );
      CREATE TABLE symbols (
        id TEXT PRIMARY KEY,
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        qualified_name TEXT NOT NULL,
        symbol_type TEXT NOT NULL,
        start_line INTEGER NOT NULL,
        end_line INTEGER NOT NULL
      );
      CREATE TABLE external_modules (
        id TEXT PRIMARY KEY,
        specifier TEXT UNIQUE NOT NULL
      );
      CREATE TABLE graph_nodes (
        id TEXT PRIMARY KEY,
        node_kind TEXT NOT NULL,
        ref_id TEXT NOT NULL,
        label TEXT NOT NULL,
        file_id TEXT REFERENCES files(id) ON DELETE CASCADE
      );
      CREATE TABLE relationships (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        target_node_id TEXT NOT NULL REFERENCES graph_nodes(id) ON DELETE CASCADE,
        relationship_type TEXT NOT NULL,
        provenance TEXT NOT NULL,
        resolution_status TEXT NOT NULL,
        start_line INTEGER NOT NULL
      );
      CREATE INDEX idx_sym_name ON symbols(name);
      CREATE INDEX idx_rel_src ON relationships(source_node_id, relationship_type);
      CREATE INDEX idx_rel_tgt ON relationships(target_node_id, relationship_type);
    `)

    const insertFile = db.prepare('INSERT INTO files(id, relative_path, language, content_hash, file_size) VALUES (?, ?, ?, ?, ?)')
    const insertSym = db.prepare('INSERT INTO symbols(id, file_id, name, qualified_name, symbol_type, start_line, end_line) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertNode = db.prepare('INSERT OR IGNORE INTO graph_nodes(id, node_kind, ref_id, label, file_id) VALUES (?, ?, ?, ?, ?)')
    const insertExt = db.prepare('INSERT OR IGNORE INTO external_modules(id, specifier) VALUES (?, ?)')
    const insertRel = db.prepare('INSERT INTO relationships(source_node_id, target_node_id, relationship_type, provenance, resolution_status, start_line) VALUES (?, ?, ?, ?, ?, ?)')

    async function runWorkerParse(fileBatch) {
      const chunkSize = Math.ceil(fileBatch.length / workerCount)
      const promises = []
      for (let i = 0; i < workerCount; i += 1) {
        const slice = fileBatch.slice(i * chunkSize, (i + 1) * chunkSize)
        if (slice.length === 0) continue
        promises.push(new Promise((res) => {
          const w = workers[i]
          w.once('message', (msg) => res(msg.results))
          w.postMessage({ batchId: i, files: slice })
        }))
      }
      return (await Promise.all(promises)).flat()
    }

    // 1. Cold Index Benchmark
    const coldStart = performance.now()
    const extracted = await runWorkerParse(files)
    const parseDone = performance.now()

    let symbolCount = 0
    let relCount = 0
    db.exec('BEGIN IMMEDIATE')
    const extIds = new Set()
    const symIdByKey = new Map()
    for (const f of extracted) {
      const fileId = `f:${randomUUID()}`
      const fileNodeId = `node:${fileId}`
      insertFile.run(fileId, f.relPath, f.langName, f.contentHash, f.fileSize)
      insertNode.run(fileNodeId, 'file', fileId, f.relPath, fileId)
      for (const s of f.symbols) {
        const symId = `s:${randomUUID()}`
        const symNodeId = `node:${symId}`
        insertSym.run(symId, fileId, s.name, s.qualifiedName, s.symbolType, s.startLine, s.endLine)
        insertNode.run(symNodeId, 'symbol', symId, s.qualifiedName, fileId)
        insertRel.run(fileNodeId, symNodeId, 'DEFINES', 'EXTRACTED', 'exact', s.startLine)
        symIdByKey.set(`${f.relPath}::${s.qualifiedName}`, symNodeId)
        symIdByKey.set(s.name, symNodeId)
        symbolCount += 1
        relCount += 1
      }
    }
    for (const f of extracted) {
      const fileNodeId = symIdByKey.get(`FILE:${f.relPath}`) ?? (() => {
        const row = db.prepare('SELECT id FROM files WHERE relative_path = ?').get(f.relPath)
        const nid = `node:${row.id}`
        symIdByKey.set(`FILE:${f.relPath}`, nid)
        return nid
      })()
      for (const imp of f.imports) {
        const spec = imp.specifier
        if (!spec.startsWith('.')) {
          const extId = `ext:${spec}`
          const extNodeId = `node:${extId}`
          if (!extIds.has(extId)) {
            extIds.add(extId)
            insertExt.run(extId, spec)
            insertNode.run(extNodeId, 'external_module', extId, spec, null)
          }
          insertRel.run(fileNodeId, extNodeId, 'IMPORTS', 'EXTRACTED', 'exact', imp.line)
          relCount += 1
        }
      }
      for (const call of f.calls) {
        const callerNode = call.callerQualified
          ? symIdByKey.get(`${f.relPath}::${call.callerQualified}`) ?? fileNodeId
          : fileNodeId
        const cleanCallee = call.callee.split('.').pop()
        const targetNode = cleanCallee ? symIdByKey.get(cleanCallee) : undefined
        if (targetNode) {
          insertRel.run(callerNode, targetNode, 'CALLS', 'INFERRED', 'heuristic', call.line)
          relCount += 1
        }
      }
    }
    db.exec('COMMIT')
    const coldMs = performance.now() - coldStart

    // 2. Warm No-Change Scan Benchmark
    const warmStart = performance.now()
    const hashStmt = db.prepare('SELECT relative_path, content_hash FROM files')
    const stored = new Map(hashStmt.all().map(r => [r.relative_path, r.content_hash]))
    let unchanged = 0
    for (const f of files) {
      const h = createHash('sha256').update(readFileSync(f.absPath)).digest('hex')
      if (stored.get(f.relPath) === h) unchanged += 1
    }
    const warmMs = performance.now() - warmStart

    // 3. Incremental 5-file Update Benchmark
    const modifiedFiles = files.slice(0, 5)
    for (const mf of modifiedFiles) {
      writeFileSync(mf.absPath, `${readFileSync(mf.absPath, 'utf8')}\nexport function patchedFn(): number { return 42 }\n`)
    }
    const incStart = performance.now()
    const reExtracted = await runWorkerParse(modifiedFiles)
    db.exec('BEGIN IMMEDIATE')
    for (const f of reExtracted) {
      db.prepare('DELETE FROM files WHERE relative_path = ?').run(f.relPath)
      const fid = `f:${randomUUID()}`
      const fNode = `node:${fid}`
      insertFile.run(fid, f.relPath, f.langName, f.contentHash, f.fileSize)
      insertNode.run(fNode, 'file', fid, f.relPath, fid)
      for (const s of f.symbols) {
        const sid = `s:${randomUUID()}`
        const sNode = `node:${sid}`
        insertSym.run(sid, fid, s.name, s.qualifiedName, s.symbolType, s.startLine, s.endLine)
        insertNode.run(sNode, 'symbol', sid, s.qualifiedName, fid)
        insertRel.run(fNode, sNode, 'DEFINES', 'EXTRACTED', 'exact', s.startLine)
      }
    }
    db.exec('COMMIT')
    const incMs = performance.now() - incStart

    // 4. Recursive CTE Query Benchmark (30 trials for p50/p95)
    const sampleSym = db.prepare('SELECT id FROM symbols LIMIT 1').get()
    const sampleNode = `node:${sampleSym.id}`
    const impactStmt = db.prepare(`
      WITH RECURSIVE walk(node_id, depth, visited) AS (
        SELECT ?1, 0, ',' || ?1 || ','
        UNION ALL
        SELECT r.source_node_id, w.depth + 1, w.visited || r.source_node_id || ','
        FROM walk w
        JOIN relationships r ON r.target_node_id = w.node_id
        WHERE w.depth < 3 AND INSTR(w.visited, ',' || r.source_node_id || ',') = 0
      )
      SELECT DISTINCT node_id, depth FROM walk WHERE depth > 0 LIMIT 100
    `)
    const findStmt = db.prepare('SELECT id, name, qualified_name, start_line FROM symbols WHERE name LIKE ? LIMIT 50')
    const queryTimes = []
    for (let i = 0; i < 40; i += 1) {
      const qs = performance.now()
      impactStmt.all(sampleNode)
      findStmt.all('executeOp%')
      queryTimes.push(performance.now() - qs)
    }
    queryTimes.sort((a, b) => a - b)

    const mem = process.memoryUsage()
    db.close()
    const dbSizeBytes = statSync(dbPath).size

    await Promise.all(workers.map(w => w.terminate()))

    console.log(JSON.stringify({
      totalLines,
      filesIndexed: files.length,
      workerCount,
      symbolCount,
      relCount,
      coldParseMs: Number((parseDone - coldStart).toFixed(2)),
      coldTotalMs: Number(coldMs.toFixed(2)),
      linesPerSec: Math.round(totalLines / (coldMs / 1000)),
      warmScanUnchanged: unchanged,
      warmScanMs: Number(warmMs.toFixed(2)),
      incremental5FilesMs: Number(incMs.toFixed(2)),
      queryP50Ms: Number(queryTimes[Math.floor(queryTimes.length * 0.5)].toFixed(3)),
      queryP95Ms: Number(queryTimes[Math.floor(queryTimes.length * 0.95)].toFixed(3)),
      peakRssMB: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      dbSizeBytes,
    }, null, 2))
  } finally {
    rmSync(workRoot, { recursive: true, force: true })
  }
}
