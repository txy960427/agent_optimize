// 通用 Trace 语义解析入口：构建后先做结构校验，再交给详情接口与阅读投影。
import { validateSemanticModel } from "@agent-optimize/shared/trace-semantic.mjs";
import { buildSemanticModel } from "./build.mjs";

export function parseSemanticTrace(observations, options = {}) {
  const model = buildSemanticModel(observations, options);
  const check = validateSemanticModel(model);
  if (!check.ok) {
    model.diagnostics.push({
      code: "validation_failed",
      message: check.errors.join("；"),
      errors: check.errors,
    });
    model.completeness = { complete: false, reasons: [...model.completeness.reasons, ...check.errors] };
  }
  return model;
}

export { buildSemanticModel };
