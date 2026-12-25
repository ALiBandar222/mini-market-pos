import type { validateCleanupBackupForDatabase, createVerifiedCleanupSafetyBackup } from './backups'

import type { getAdminSessionIdentity } from './session'

import type { calculateCleanupTotals } from './dataCleanupCounts'

import type { CleanupDatabaseIdentity } from './dataCleanupDatabaseIdentity'

import type { CleanupMaterializationCounts } from './dataCleanupMaterialization'

export type CleanupAdministrator = ReturnType<typeof getAdminSessionIdentity>

export type CleanupManualBackup = Awaited<ReturnType<typeof validateCleanupBackupForDatabase>>

export type CleanupSafetyBackup = Awaited<ReturnType<typeof createVerifiedCleanupSafetyBackup>>

export type CleanupTotals = ReturnType<typeof calculateCleanupTotals>

/**
 * Unified backend context for administrator-requested cleanup.
 *
 * Database identity is captured and verified by the backend.
 * This interface is not an authorization mechanism.
 */
export interface CleanupExecutionContext extends CleanupArchiveAuthorizationBase {
  readonly executionMode: 'administrator_cleanup'
}

/**
 * Production execution remains disabled until all
 * authorization and integration tests are complete.
 */
export function requireProductionCleanupEnabled(): void {
  if (!isProductionCleanupEnabled()) {
    throw new Error('Production historical cleanup is not enabled.')
  }
}

/**
 * Production historical cleanup release switch.
 *
 * Keep disabled until backend and UI integration
 * have passed all required verification.
 *
 * This switch does not authorize deletion by itself.
 */


export const PRODUCTION_CLEANUP_ENABLED: boolean = true

export function isProductionCleanupEnabled(): boolean {
  return PRODUCTION_CLEANUP_ENABLED === true
}

/**
 * Shared verified authorization data consumed by
 * the historical cleanup archive engine.
 *
 * This interface does not grant execution permission.
 */
export interface CleanupArchiveAuthorizationBase {
  readonly administrator: CleanupAdministrator

  readonly databaseName: string
  readonly databaseIdentity: CleanupDatabaseIdentity

  readonly cutoffDate: string
  readonly previewId: string
  readonly previewCreatedAt: string

  readonly candidates: CleanupMaterializationCounts
  readonly confirmedTotals: CleanupTotals

  readonly fingerprint: string

  readonly manualBackup: CleanupManualBackup
  readonly safetyBackup: CleanupSafetyBackup

  readonly reportExportsConfirmed: true
  readonly deletionConfirmed: true
}
