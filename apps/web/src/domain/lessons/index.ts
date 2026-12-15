import type { Lesson } from "./types";
import { runtime } from "./runtime";
import { locate } from "./locate";
import { context } from "./context";
import { decisions } from "./decisions";
import { verify } from "./verify";
import { caseWalk } from "./case";
import { harnessOverview } from "./harness-overview";
import { harnessContext } from "./harness-context";
import { harnessTools } from "./harness-tools";
import { modelSelection } from "./model-selection";
import { modelTraining } from "./model-training";
import { modelRl } from "./model-rl";
import { environment } from "./environment";
import { observation } from "./observation";
import { supervision } from "./supervision";
import { personalization } from "./personalization";
import { personalizationPlatform } from "./personalization-platform";
import { evaluation } from "./evaluation";
import { benchmark } from "./benchmark";
import { evaluationLoop } from "./evaluation-loop";
import { conclusion } from "./conclusion";

export type { Section } from "./types";

export const lessons: Lesson[] = [
  runtime,
  locate,
  context,
  decisions,
  verify,
  caseWalk,
  harnessOverview,
  harnessContext,
  harnessTools,
  modelSelection,
  modelTraining,
  modelRl,
  environment,
  observation,
  supervision,
  personalization,
  personalizationPlatform,
  evaluation,
  benchmark,
  evaluationLoop,
  conclusion,
];
