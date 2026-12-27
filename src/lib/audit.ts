import { DatabaseSync } from "node:sqlite";
import { newId, nowIso } from "./db";

export function logAudit(
  db: DatabaseSync,
  params: {
    branchId: string;
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    oldValues?: unknown;
    newValues?: unknown;
    reason?: string | null;
  }
) {
  db.prepare(
    `INSERT INTO audit_logs (
      id, branch_id, actor_id, action, entity_type, entity_id,
      old_values_json, new_values_json, reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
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
