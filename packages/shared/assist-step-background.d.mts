type StepBackgroundTask = { text: string; sourcePath?: string };
type StepBackgroundOutput = {
  empty: boolean;
  text: string;
  decisions: Array<{ name: string; argsText: string }>;
};
type StepBackground = {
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
export function withStepBackground<T extends object>(
  materials?: T,
  stepBackground?: StepBackground,
): T & { stepBackground: StepBackground };
