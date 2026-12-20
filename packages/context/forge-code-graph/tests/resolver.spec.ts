import { afterAll, describe, expect, it } from 'vitest'
import { extractAstFromSource } from '../src/extractor/index.ts'
import { TreeSitterParserManager } from '../src/parser/index.ts'
import {
  buildGlobalSymbolMap,
  resolveFileRelationships,
  resolveModuleSpecifier,
  type IndexedFileSymbols,
} from '../src/resolver/index.ts'

const manager = new TreeSitterParserManager()

afterAll(() => {
  manager.dispose()
})

describe('forge-code-graph deterministic symbol & module resolver', () => {
  it('resolves relative TS/JS/Python imports, tsconfig paths, re-export chains, calls, inheritance, and tests', async () => {
    const authAst = await extractAstFromSource(manager, {
      relativePath: 'src/core/auth.ts',
      language: 'typescript',
      sourceCode: `
export class BaseVerifier {
  check(): boolean { return true }
}
export function verifySecret(secret: string): boolean {
  return secret.length > 0
}
`,
    })

    const barrelAst = await extractAstFromSource(manager, {
      relativePath: 'src/core/index.ts',
      language: 'typescript',
      sourceCode: `
export { verifySecret, BaseVerifier } from './auth.js'
`,
    })

    const handlerAst = await extractAstFromSource(manager, {
      relativePath: 'src/api/login.ts',
      language: 'typescript',
      sourceCode: `
import express from 'express'
import { verifySecret, BaseVerifier } from '@core/index'

export class LoginVerifier extends BaseVerifier {
  run(secret: string): boolean {
    return verifySecret(secret)
  }
}

export function handleLogin(secret: string): boolean {
  const verifier = new LoginVerifier()
  return verifier.run(secret)
}
`,
    })

    const testAst = await extractAstFromSource(manager, {
      relativePath: 'tests/login.spec.ts',
      language: 'typescript',
      sourceCode: `
import { handleLogin } from '../src/api/login'
export function testLogin(): boolean {
  return handleLogin('abc')
}
`,
    })

    const files = [authAst, barrelAst, handlerAst, testAst]
    const knownFiles = new Set(files.map(f => f.relativePath))
    const filesByPath = new Map<string, IndexedFileSymbols>()
    for (const f of files) {
      filesByPath.set(f.relativePath, f)
    }

    const snapshot = {
      knownFiles,
      filesByPath,
      tsconfig: {
        baseUrl: '',
        mappings: [{ prefix: '@core/', suffix: '', targets: ['src/core/*'] }],
      },
    }
    const globalMap = buildGlobalSymbolMap(filesByPath)

    const handlerRels = resolveFileRelationships(handlerAst, snapshot, globalMap)
    expect(handlerRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'IMPORTS',
        edgeOrigin: 'EXTRACTED',
        resolutionStatus: 'exact',
        target: { kind: 'external_module', moduleName: 'express', ecosystem: 'npm' },
      }),
    )
    expect(handlerRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'IMPORTS',
        edgeOrigin: 'EXTRACTED',
        resolutionStatus: 'exact',
        target: { kind: 'file', relativePath: 'src/core/index.ts' },
      }),
    )
    expect(handlerRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'INHERITS',
        edgeOrigin: 'INFERRED',
        source: {
          kind: 'symbol',
          fileRelativePath: 'src/api/login.ts',
          symbolType: 'class',
          qualifiedName: 'LoginVerifier',
        },
        target: {
          kind: 'symbol',
          fileRelativePath: 'src/core/auth.ts',
          symbolType: 'class',
          qualifiedName: 'BaseVerifier',
        },
      }),
    )
    expect(handlerRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'CALLS',
        edgeOrigin: 'INFERRED',
        resolutionStatus: 'exact',
        source: {
          kind: 'symbol',
          fileRelativePath: 'src/api/login.ts',
          symbolType: 'method',
          qualifiedName: 'LoginVerifier.run',
        },
        target: {
          kind: 'symbol',
          fileRelativePath: 'src/core/auth.ts',
          symbolType: 'function',
          qualifiedName: 'verifySecret',
        },
      }),
    )
    expect(handlerRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'CALLS',
        edgeOrigin: 'INFERRED',
        resolutionStatus: 'exact',
        source: {
          kind: 'symbol',
          fileRelativePath: 'src/api/login.ts',
          symbolType: 'function',
          qualifiedName: 'handleLogin',
        },
        target: {
          kind: 'symbol',
          fileRelativePath: 'src/api/login.ts',
          symbolType: 'method',
          qualifiedName: 'LoginVerifier.run',
        },
      }),
    )

    const testRels = resolveFileRelationships(testAst, snapshot, globalMap)
    expect(testRels).toContainEqual(
      expect.objectContaining({
        relationshipType: 'TESTS',
        edgeOrigin: 'INFERRED',
        resolutionStatus: 'heuristic',
        target: { kind: 'file', relativePath: 'src/api/login.ts' },
      }),
    )

    const pyKnown = new Set(['app/__init__.py', 'app/core/security.py', 'app/api/routes.py'])
    expect(resolveModuleSpecifier('python', 'app/api/routes.py', '..core.security', pyKnown)).toEqual({
      kind: 'file',
      relativePath: 'app/core/security.py',
    })
    expect(resolveModuleSpecifier('python', 'app/api/routes.py', 'fastapi', pyKnown)).toEqual({
      kind: 'external_module',
      moduleName: 'fastapi',
      ecosystem: 'pypi',
    })
  })
})
