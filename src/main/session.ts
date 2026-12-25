import { randomUUID } from 'node:crypto'

export type UserRole = 'admin' | 'cashier'

export interface UserSession {
  userId: string
  fullName: string
  username: string
  role: UserRole
}

interface StoredSession extends UserSession {
  lastActivityAt: number
  sessionId: string
}

const SESSION_TIMEOUT_MS = 30 * 60 * 1000

const sessions = new Map<number, StoredSession>()

export function createSession(windowId: number, session: UserSession): void {
  sessions.set(windowId, {
    ...session,
    lastActivityAt: Date.now(),
    sessionId: randomUUID()
  })
}

export function getSession(windowId: number): UserSession | undefined {
  const session = sessions.get(windowId)

  if (!session) return undefined

  if (Date.now() - session.lastActivityAt >= SESSION_TIMEOUT_MS) {
    sessions.delete(windowId)
    return undefined
  }

  return {
    userId: session.userId,
    fullName: session.fullName,
    username: session.username,
    role: session.role
  }
}

export function requireRole(windowId: number, role: UserRole): UserSession {
  const session = sessions.get(windowId)

  if (!session || session.role !== role) {
    throw new Error('Unauthorized access.')
  }

  // Expire inactive sessions.
  if (Date.now() - session.lastActivityAt >= SESSION_TIMEOUT_MS) {
    sessions.delete(windowId)
    throw new Error('Session expired. Please log in again.')
  }

  // Refresh activity after successful authorization.
  session.lastActivityAt = Date.now()

  return {
    userId: session.userId,
    fullName: session.fullName,
    username: session.username,
    role: session.role
  }
}

// Internal identity for sensitive administrator operations.
// Never expose the session identifier through renderer IPC.
export function getAdminSessionIdentity(windowId: number): {
  userId: string
  sessionId: string
} {
  const admin = requireRole(windowId, 'admin')
  const session = sessions.get(windowId)

  if (!session || session.userId !== admin.userId) {
    throw new Error('Administrator session is unavailable.')
  }

  return {
    userId: admin.userId,
    sessionId: session.sessionId
  }
}

export function clearSession(windowId: number): void {
  sessions.delete(windowId)
}

// Immediately revoke every active session belonging to a user.
export function clearSessionsForUser(userId: string): void {
  for (const [windowId, session] of sessions.entries()) {
    if (session.userId === userId) {
      sessions.delete(windowId)
    }
  }
}
