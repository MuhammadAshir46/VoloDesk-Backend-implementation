/**
 * @file src/core/audit/audit-writer.ts
 * @description Centralized transactional AuditWriter requiring an active Prisma transaction client.
 */

import { Prisma } from '@prisma/client';
import { sanitizeAuditValue } from './sanitize.js';

export interface AuditInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  correlationId: string;
  oldValues?: unknown;
  newValues?: unknown;
  projectId?: string | null;
}

export class AuditWriter {
  async record(tx: Prisma.TransactionClient, input: AuditInput): Promise<void> {
    const oldValues = input.oldValues !== undefined ? sanitizeAuditValue(input.oldValues) : null;
    const newValues = input.newValues !== undefined ? sanitizeAuditValue(input.newValues) : null;

    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        correlationId: input.correlationId,
        oldValues: oldValues === null ? Prisma.DbNull : (oldValues as Prisma.InputJsonValue),
        newValues: newValues === null ? Prisma.DbNull : (newValues as Prisma.InputJsonValue),
        projectId: input.projectId ?? null,
      },
    });
  }
}

export const auditWriter = new AuditWriter();
