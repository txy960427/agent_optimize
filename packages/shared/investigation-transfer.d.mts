export const INVESTIGATION_SCHEMA_VERSION: 1;

export function exportInvestigationBundle(investigations: unknown[]): {
  schemaVersion: 1;
  exportedAt: string;
  investigations: Record<string, unknown>[];
};

export function parseInvestigationBundle(text: string): {
  schemaVersion: 1;
  investigations: Record<string, unknown>[];
  droppedEmbeddedTrace: boolean;
};

/** 单条排查的净化副本：去掉原文与密钥字段（递归），供本地缓存复用。 */
export function sanitizeInvestigation<T>(investigation: T): T;
