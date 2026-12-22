/**
 * SQLite schema constants, database opener, WAL configuration, and permission hardening.
 * @module @deepseek-ai/dsh-forge-memory-store
 */

import { constants, mkdirSync, openSync, closeSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ForgeMemoryStoreError } from './error.ts'
import { applyMigrations } from './migrations.ts'
import type { MemoryJournalMode } from './types.ts'

/** SQLite `PRAGMA application_id` identifying a FORGE project memory store (`"FMEM"`). */
export const FORGE_MEMORY_APPLICATION_ID = 0x464D454D

/** Current schema version for `memory.sqlite`. */
export const FORGE_MEMORY_SCHEMA_VERSION = 2

const DIR_MODE = 0o700
const FILE_MODE = 0o600

function ensureOwnerOnlyFile(dbPath: string): boolean {
  if (dbPath === ':memory:' || dbPath.startsWith('file:')) return false
  mkdirSync(dirname(dbPath), { recursive: true, mode: DIR_MODE })
  try {
    const fd = openSync(dbPath, constants.O_CREAT | constants.O_EXCL | constants.O_RDWR, FILE_MODE)
    closeSync(fd)
    return true
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
      return false
    }
    throw error
  }
}

function querySingleValue(db: DatabaseSync, sql: string): string | number | undefined {
  const row = db.prepare(sql).get() as Record<string, string | number | undefined> | undefined
  if (!row) return undefined
  const firstKey = Object.keys(row)[0]
  return firstKey !== undefined ? row[firstKey] : undefined
}

/**
 * Open (and initialize/migrate if needed) a FORGE project `memory.sqlite` database.
 */
export function openProjectMemoryDatabase(
  dbPath: string,
  options?: {
    journalMode?: MemoryJournalMode
    readOnly?: boolean
  },
): DatabaseSync {
  const readOnly = options?.readOnly ?? false
  const journalMode = options?.journalMode ?? 'wal'
  const isMemory = dbPath === ':memory:' || dbPath.startsWith('file:')

  let createdFresh = false
  if (!readOnly && !isMemory) {
    createdFresh = ensureOwnerOnlyFile(dbPath)
    if (!createdFresh && statSync(dbPath).size === 0) {
      createdFresh = true
    }
  }

  let db: DatabaseSync
  try {
    db = new DatabaseSync(dbPath, { readOnly, timeout: 5000 })
  } catch (error: unknown) {
    throw new ForgeMemoryStoreError('CORRUPT_DATABASE', `Failed to open SQLite store at ${dbPath}`, { cause: error })
  }

  try {
    db.exec('PRAGMA busy_timeout = 5000;')
    db.exec('PRAGMA foreign_keys = ON;')
    db.exec('PRAGMA recursive_triggers = ON;')

    if (!readOnly) {
      if (!isMemory) {
        db.exec(`PRAGMA journal_mode = ${journalMode};`)
      }
      db.exec('PRAGMA synchronous = NORMAL;')
    }

    const existingAppId = Number(querySingleValue(db, 'PRAGMA application_id;') ?? 0)
    const tableCount = Number(
      querySingleValue(db, 'SELECT COUNT(*) AS count FROM sqlite_master WHERE type = \'table\';') ?? 0,
    )

    if (!createdFresh && tableCount > 0 && existingAppId !== FORGE_MEMORY_APPLICATION_ID) {
      throw new ForgeMemoryStoreError(
        'FOREIGN_DATABASE',
        `Refusing to open non-FORGE SQLite database at ${dbPath} (application_id=${existingAppId})`,
      )
    }

    if (!readOnly) {
      const quickCheck = String(querySingleValue(db, 'PRAGMA integrity_check(1);') ?? '')
      if (quickCheck.toLowerCase() !== 'ok') {
        throw new ForgeMemoryStoreError(
          'CORRUPT_DATABASE',
          `SQLite integrity check failed for ${dbPath}: ${quickCheck}`,
        )
      }
      if (existingAppId !== FORGE_MEMORY_APPLICATION_ID) {
        db.exec(`PRAGMA application_id = ${FORGE_MEMORY_APPLICATION_ID};`)
      }
      applyMigrations(db)
    }

    return db
  } catch (error: unknown) {
    try {
      db.close()
    } catch (_closeErr: unknown) {
      // Closing after an initialization failure preserves the root schema/corruption error.
    }
    if (error instanceof ForgeMemoryStoreError) throw error
    throw new ForgeMemoryStoreError('CORRUPT_DATABASE', `SQLite validation failed for ${dbPath}`, { cause: error })
  }
}
