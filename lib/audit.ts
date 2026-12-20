import { Timestamp, addDoc, collection } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Audit log types
 */
export type AuditAction =
  | 'USER_SIGNUP'
  | 'USER_LOGIN'
  | 'USER_LOGOUT'
  | 'USER_DELETE'
  | 'EMAIL_VERIFIED'
  | 'EMAIL_VERIFY_FAILED'
  | 'GENERATE_TP'
  | 'GENERATE_SOAL'
  | 'KOREKSI_CREATE'
  | 'KOREKSI_UPDATE'
  | 'KOREKSI_FINALIZE'
  | 'REKAP_EXPORT'
  | 'MASTER_DATA_IMPORT'
  | 'MASTER_DATA_UPDATE'
  | 'TEMPLATE_CREATE'
  | 'TEMPLATE_UPDATE'
  | 'TEMPLATE_DELETE';

export interface AuditLog {
  timestamp: Timestamp;
  userId: string;
  action: AuditAction;
  status: 'success' | 'failure';
  resourceType: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  errorMessage?: string;
  metadata?: Record<string, any>;
}

/**
 * Firestore tidak menerima nilai undefined.
 * Fungsi ini membuang field undefined secara rekursif (termasuk di dalam metadata).
 */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Timestamp)) {
    const result: Record<string, any> = {};
    for (const [key, val] of Object.entries(value as Record<string, any>)) {
      if (val !== undefined) {
        result[key] = stripUndefined(val);
      }
    }
    return result as T;
  }
  return value;
}

/**
 * Log audit event
 * Should be called from server-side code only
 */
export async function logAudit(
  userId: string,
  action: AuditAction,
  status: 'success' | 'failure',
  resourceType: string,
  options?: {
    resourceId?: string;
    ipAddress?: string;
    userAgent?: string;
    errorMessage?: string;
    metadata?: Record<string, any>;
  }
): Promise<void> {
  try {
    const auditLog: AuditLog = {
      timestamp: Timestamp.now(),
      userId,
      action,
      status,
      resourceType,
      resourceId: options?.resourceId,
      ipAddress: options?.ipAddress,
      userAgent: options?.userAgent,
      errorMessage: options?.errorMessage,
      metadata: options?.metadata,
    };

    // Log to console (for development/monitoring)
    const logLevel = status === 'success' ? 'info' : 'warn';
    console[logLevel as 'info' | 'warn'](
      `[AUDIT] ${action} (${status}) by user ${userId}`,
      auditLog
    );

    // Log to Firestore audit collection (undefined dibersihkan dulu)
    await addDoc(collection(db, 'audit_logs'), stripUndefined(auditLog));
  } catch (error) {
    // Log error but don't throw - don't break main flow if audit fails
    console.error('Failed to log audit event:', error);
  }
}

/**
 * Server-side audit logging for API endpoints
 * Use in try-catch blocks
 */
export async function logAuditFromServer(
  request: any,
  userId: string,
  action: AuditAction,
  status: 'success' | 'failure',
  resourceType: string,
  options?: {
    resourceId?: string;
    errorMessage?: string;
    metadata?: Record<string, any>;
  }
): Promise<void> {
  const ipAddress = request.headers.get('x-forwarded-for') ||
                    request.headers.get('x-real-ip') ||
                    request.ip ||
                    'unknown';

  const userAgent = request.headers.get('user-agent') || 'unknown';

  await logAudit(userId, action, status, resourceType, {
    ...options,
    ipAddress,
    userAgent,
  });
}