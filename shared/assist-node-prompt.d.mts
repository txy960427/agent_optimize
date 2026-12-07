export function readNodePromptOverride(
  storage: { getItem(key: string): string | null } | null | undefined,
  nodeId: string,
): { system: string; userTemplate: string } | undefined;
