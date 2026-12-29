import { D1Database, D1PreparedStatement, newId, nowIso } from "./db";

export interface AuditLogParams {
  branchId: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  oldValues?: unknown;
  newValues?: unknown;
  reason?: string | null;
}

export function buildAuditStatement(
  db: D1Database,
  params: AuditLogParams
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_logs (
        id, branch_id, actor_id, action, entity_type, entity_id,
        old_values_json, new_values_json, reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      newId("aud"),
      params.branchId,
      params.actorId,
      params.action,
      params.entityType,
      params.entityId,
      params.oldValues !== undefined ? JSON.stringify(params.oldValues) : null,
      params.newValues !== undefined ? JSON.stringify(params.newValues) : null,
      params.reason ?? null,
      nowIso()
    );
}

export async function logAudit(db: D1Database, params: AuditLogParams): Promise<void> {
  await buildAuditStatement(db, params).run();
}
