import type { AssistCheck } from "@agent-optimize/shared/assist-verdict.mjs";

const verdictLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};

/** 逐条展示判定节点的每条检查结论（模型逐条输出、代码汇总后的原始明细）。 */
export function AssistChecksList({ checks }: { checks?: AssistCheck[] | null }) {
  if (!checks?.length) return null;
  return (
    <ul className="pt-assist-checks">
      {checks.map((check) => (
        <li
          key={check.id}
          className={`pt-assist-check pt-assist-check-${check.verdict}`}
        >
          <span className="pt-assist-check-name">{check.label}</span>
          <span className="pt-assist-check-verdict">
            {verdictLabels[check.verdict] ?? check.verdict}
          </span>
          <span className="pt-assist-check-note">{check.note}</span>
        </li>
      ))}
    </ul>
  );
}
