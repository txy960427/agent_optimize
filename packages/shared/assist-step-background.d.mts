export type StepBackgroundTask = { text: string; sourcePath?: string };
export type StepBackgroundOutput = {
  empty: boolean;
  text: string;
  decisions: Array<{ name: string; argsText: string }>;
};
export type StepBackground = {
  task: StepBackgroundTask | null;
  stepOutput: StepBackgroundOutput;
  priorStepCount: number;
  earlierTurnCount: number;
};
export function summarizeStepBackground(input?: {
  inputBreakdown?: unknown;
  stepOutput?: unknown;
}): StepBackground;
export function formatStepBackgroundJson(stepBackground?: unknown): string;
export const STEP_BACKGROUND_USER_SECTION: string;
export function withStepBackground<T extends object>(
  materials?: T,
  stepBackground?: StepBackground,
): T & { stepBackground: StepBackground };
