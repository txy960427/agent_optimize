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
