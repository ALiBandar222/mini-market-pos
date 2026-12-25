
import { randomUUID } from 'node:crypto'

import type {
  CleanupAdministrator,
  CleanupTotals
} from './dataCleanupAuthorization'

import {
  requireMatchingCleanupDatabaseIdentity,
  type CleanupDatabaseIdentity
} from './dataCleanupDatabaseIdentity'

const PREVIEW_MAX_AGE_MS = 15 * 60 * 1000

interface CleanupPreviewAuthorization {
  readonly previewId: string
  readonly administrator: CleanupAdministrator
  readonly databaseIdentity: CleanupDatabaseIdentity
  readonly cutoffDate: string
  readonly createdAt: number
  readonly totals: CleanupTotals
  readonly fingerprint: string
}

const previews = new Map<
  string,
  CleanupPreviewAuthorization
>()

function removeExpiredPreviews(): void {
  const now = Date.now()

  for (const [id, preview] of previews) {
    if (
      now < preview.createdAt ||
      now - preview.createdAt >= PREVIEW_MAX_AGE_MS
    ) {
      previews.delete(id)
    }
  }
}

function isValidFingerprint(
  fingerprint: unknown
): fingerprint is string {
  return (
    typeof fingerprint === 'string' &&
    /^[a-f0-9]{64}$/.test(fingerprint)
  )
}

export function registerCleanupPreview(
  administrator: CleanupAdministrator,
  databaseIdentity: CleanupDatabaseIdentity,
  cutoffDate: string,
  totals: CleanupTotals,
  fingerprint: string
) {
  removeExpiredPreviews()

  if (
    !databaseIdentity ||
    typeof databaseIdentity.databaseName !== 'string' ||
    !databaseIdentity.databaseName
  ) {
    throw new Error('Verified database identity is required.')
  }

  if (!isValidFingerprint(fingerprint)) {
    throw new Error(
      'A valid cleanup fingerprint is required.'
    )
  }

  if (!totals.hasEligibleRecords) {
    throw new Error(
      'No eligible historical records were found.'
    )
  }

  for (const [id, preview] of previews) {
    if (
      preview.administrator.sessionId ===
      administrator.sessionId
    ) {
      previews.delete(id)
    }
  }

  const previewId = randomUUID()
  const createdAt = Date.now()

  const preview: CleanupPreviewAuthorization = {
    previewId,
    administrator: { ...administrator },
    databaseIdentity: { ...databaseIdentity },
    cutoffDate,
    createdAt,
    totals: { ...totals },
    fingerprint
  }

  previews.set(previewId, preview)

  return {
    previewId,
    createdAt: new Date(createdAt).toISOString(),
    expiresAt: new Date(
      createdAt + PREVIEW_MAX_AGE_MS
    ).toISOString()
  }
}

export function requireCleanupPreview(
  previewId: string,
  administrator: CleanupAdministrator,
  actualDatabaseIdentity: CleanupDatabaseIdentity,
  cutoffDate: string
): CleanupPreviewAuthorization {
  removeExpiredPreviews()

  const preview = previews.get(previewId)

  if (
    !preview ||
    preview.administrator.userId !== administrator.userId ||
    preview.administrator.sessionId !== administrator.sessionId ||
    preview.cutoffDate !== cutoffDate
  ) {
    throw new Error(
      'Cleanup preview is invalid or expired. Generate a new preview.'
    )
  }

  requireMatchingCleanupDatabaseIdentity(
    preview.databaseIdentity,
    actualDatabaseIdentity
  )

  return {
    ...preview,
    administrator: { ...preview.administrator },
    databaseIdentity: { ...preview.databaseIdentity },
    totals: { ...preview.totals }
  }
}

export function requireMatchingCleanupFingerprint(
  previewId: string,
  administrator: CleanupAdministrator,
  actualDatabaseIdentity: CleanupDatabaseIdentity,
  cutoffDate: string,
  currentFingerprint: string
): CleanupPreviewAuthorization {
  const preview = requireCleanupPreview(
    previewId,
    administrator,
    actualDatabaseIdentity,
    cutoffDate
  )

  if (
    !isValidFingerprint(currentFingerprint) ||
    preview.fingerprint !== currentFingerprint
  ) {
    previews.delete(previewId)

    throw new Error(
      'Historical data has changed since the cleanup preview. ' +
      'Generate a new preview before continuing.'
    )
  }

  return preview
}

export function consumeMatchingCleanupPreview(
  previewId: string,
  administrator: CleanupAdministrator,
  actualDatabaseIdentity: CleanupDatabaseIdentity,
  cutoffDate: string,
  currentFingerprint: string
): CleanupPreviewAuthorization {
  const preview = requireMatchingCleanupFingerprint(
    previewId,
    administrator,
    actualDatabaseIdentity,
    cutoffDate,
    currentFingerprint
  )

  previews.delete(previewId)

  return preview
}

export function clearCleanupPreviewsForSession(
  sessionId: string
): void {
  for (const [id, preview] of previews) {
    if (
      preview.administrator.sessionId === sessionId
    ) {
      previews.delete(id)
    }
  }
}
