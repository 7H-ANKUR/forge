import { afterAll, describe, expect, it } from 'vitest'
import { TreeSitterParserManager } from '../src/parser/index.ts'
import { extractAstFromSource } from '../src/extractor/index.ts'

const manager = new TreeSitterParserManager()

afterAll(() => {
  manager.dispose()
})

describe('forge-code-graph Tree-sitter AST extraction', () => {
  it('extracts TypeScript classes, interfaces, methods, functions, imports, calls, and secret scrubbing', async () => {
    const source = `
import { z } from 'zod'
import { validateToken as checkTok } from './token'

const HARDCODED_SECRET = "sk-proj-secret1234567890abcdef"

export interface Authenticator {
  authenticate(token: string): boolean
}

export class SessionGuard extends BaseGuard implements Authenticator {
  authenticate(token: string): boolean {
    const res = checkTok(token)
    return Boolean(res)
  }
}

export async function loginHandler(token: string): Promise<boolean> {
  const guard = new SessionGuard()
  return guard.authenticate(token)
}
`
    const extracted = await extractAstFromSource(manager, {
      relativePath: 'src/auth.ts',
      language: 'typescript',
      sourceCode: source,
    })

    expect(extracted.hasParseErrors).toBe(false)
    const names = extracted.symbols.map(s => `${s.symbolType}:${s.qualifiedName}`)
    expect(names).toContain('variable:HARDCODED_SECRET')
    expect(names).toContain('interface:Authenticator')
    expect(names).toContain('class:SessionGuard')
    expect(names).toContain('method:SessionGuard.authenticate')
    expect(names).toContain('function:loginHandler')

    const secretVar = extracted.symbols.find(s => s.name === 'HARDCODED_SECRET')
    expect(secretVar?.signature).toContain('[REDACTED_SECRET]')
    expect(secretVar?.signature).not.toContain('sk-proj-')

    expect(extracted.imports.map(i => i.sourceSpecifier)).toEqual(['zod', './token'])
    expect(extracted.imports[1]?.bindings).toEqual([
      { localName: 'checkTok', importedName: 'validateToken', isDefault: false, isNamespace: false },
    ])

    expect(extracted.inheritances).toEqual([
      expect.objectContaining({
        classQualifiedName: 'SessionGuard',
        targetName: 'BaseGuard',
        relationshipType: 'INHERITS',
      }),
      expect.objectContaining({
        classQualifiedName: 'SessionGuard',
        targetName: 'Authenticator',
        relationshipType: 'IMPLEMENTS',
      }),
    ])

    const calls = extracted.calls.map(c => `${c.callerQualifiedName}->${c.calleeName}`)
    expect(calls).toContain('SessionGuard.authenticate->checkTok')
    expect(calls).toContain('loginHandler->SessionGuard')
    expect(calls).toContain('loginHandler->authenticate')
  })

  it('extracts TSX React components and CommonJS require imports cleanly', async () => {
    const tsxSource = `
import React from 'react'
export const Panel = ({ title }: { title: string }) => {
  return <section><h1>{title}</h1></section>
}
`
    const tsxAst = await extractAstFromSource(manager, {
      relativePath: 'src/Panel.tsx',
      language: 'tsx',
      sourceCode: tsxSource,
    })
    expect(tsxAst.hasParseErrors).toBe(false)
    expect(tsxAst.symbols.map(s => s.qualifiedName)).toContain('Panel')

    const cjsSource = `
const path = require('node:path')
const { helper } = require('./util')
function run() {
  return path.join('a', helper())
}
`
    const jsAst = await extractAstFromSource(manager, {
      relativePath: 'scripts/run.cjs',
      language: 'javascript',
      sourceCode: cjsSource,
    })
    expect(jsAst.hasParseErrors).toBe(false)
    expect(jsAst.imports.map(i => i.sourceSpecifier)).toEqual(['node:path', './util'])
    expect(jsAst.calls.map(c => `${c.callerQualifiedName}->${c.calleeName}`)).toContain('run->helper')
  })

  it('extracts Python classes, methods, relative imports, inheritance, and calls', async () => {
    const pySource = `
from .auth import verify_secret
import os as operating_system

MAX_RETRIES = 3

class AuthService(BaseService):
    async def authenticate(self, token: str) -> bool:
        return verify_secret(token)

def run_check():
    svc = AuthService()
    return svc.authenticate("tok")
`
    const pyAst = await extractAstFromSource(manager, {
      relativePath: 'app/service.py',
      language: 'python',
      sourceCode: pySource,
    })
    expect(pyAst.hasParseErrors).toBe(false)
    expect(pyAst.symbols.map(s => `${s.symbolType}:${s.qualifiedName}`)).toEqual(
      expect.arrayContaining([
        'variable:MAX_RETRIES',
        'class:AuthService',
        'method:AuthService.authenticate',
        'function:run_check',
      ]),
    )
    expect(pyAst.imports.map(i => i.sourceSpecifier)).toEqual(['.auth', 'os'])
    expect(pyAst.inheritances[0]).toEqual(
      expect.objectContaining({
        classQualifiedName: 'AuthService',
        targetName: 'BaseService',
        relationshipType: 'INHERITS',
      }),
    )
    expect(pyAst.calls.map(c => `${c.callerQualifiedName}->${c.calleeName}`)).toEqual(
      expect.arrayContaining([
        'AuthService.authenticate->verify_secret',
        'run_check->AuthService',
        'run_check->authenticate',
      ]),
    )
  })

  it('recovers cleanly from malformed syntax while flagging parseErrorCount', async () => {
    const brokenTs = `
export function validBefore() { return 1 }
export function brokenFn( { return ;;;
export function validAfter() { return validBefore() }
`
    const ast = await extractAstFromSource(manager, {
      relativePath: 'src/broken.ts',
      language: 'typescript',
      sourceCode: brokenTs,
    })
    expect(ast.hasParseErrors).toBe(true)
    expect(ast.parseErrorCount).toBeGreaterThan(0)
    expect(ast.symbols.map(s => s.qualifiedName)).toEqual(
      expect.arrayContaining(['validBefore', 'validAfter']),
    )
  })
})
