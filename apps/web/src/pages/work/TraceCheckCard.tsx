// 时间线页确认卡：点开步骤后「确认这里是偏差起点」整块表单与动作按钮。
// 自 TraceTimeline.tsx 移出（等级 4 · 阶段 3 步骤 3.2C，只移动不改写）；
// props 与块内引用同名，块内除整体去一层缩进外零改写，
// 由 tmp/tcc-proof.mjs 块级原文证明与冒烟（tt-golden-capture --verify）钉死。
import type { Investigation, Observation, StepCheck, TimelineState } from "../../domain/data";
import { Button } from "../../components/ui";

type Props = {
  /** 辅助定位/排查记录里已有的问题与预期；不含确认卡里正在打的草稿。 */
  externalBrief: string;
  check: StepCheck;
  writeCheck: (change: Partial<StepCheck>) => void;
  modelOptions: { model: Observation }[];
  chosen: Observation | undefined;
  setModelChoice: (value: string) => void;
  nav: (changes: Partial<TimelineState>, fields?: Partial<Investigation>) => void;
  confirm: (mode?: "llm" | "manual") => void;
  error: string;
};

export function TraceCheckCard({
  externalBrief,
  check,
  writeCheck,
  modelOptions,
  chosen,
  setModelChoice,
  nav,
  confirm,
  error,
}: Props) {
  return (
    <section className="tw-check">
      <h3>确认这里是偏差起点</h3>
      {externalBrief ? (
        <p className="tw-check-expected">
          <span>问题与预期</span>
          <em title={externalBrief}>{externalBrief}</em>
        </p>
      ) : (
        <label>
          问题与预期
          <textarea
            aria-label="问题与预期"
            rows={2}
            value={check.expected}
            onChange={(event) =>
              writeCheck({ expected: event.target.value })
            }
            placeholder="左上辅助定位未填时，在这里补：哪里不对，期望怎样"
          />
        </label>
      )}
      {check.verdict === "unknown" ? (
        <label>
          缺少的信息
          <textarea
            aria-label="缺少的信息"
            rows={2}
            value={check.missing}
            onChange={(event) =>
              writeCheck({ missing: event.target.value })
            }
          />
        </label>
      ) : null}
      {check.verdict !== "unknown" && modelOptions.length > 1 && (
        <label>
          这一步有多次模型调用
          <select
            aria-label="关联模型调用"
            value={chosen?.id ?? ""}
            onChange={(event) =>
              setModelChoice(event.target.value)
            }
          >
            <option value="">请选择这一步的调用</option>
            {modelOptions.map((option) => (
              <option
                key={option.model.id}
                value={option.model.id}
              >
                {option.model.name} ·{" "}
                {option.model.id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      )}
      {check.verdict !== "unknown" && !modelOptions.length && (
        <p>当前没有关联决策模型，确认后直接检查执行与流程。</p>
      )}
      <div className="tw-check-actions">
        <div className="tw-check-actions-left">
          <button
            type="button"
            className="tw-check-dismiss"
            onClick={() => nav({ checking: undefined })}
          >
            收起
          </button>
          {check.verdict !== "unknown" && (
            <button
              type="button"
              className="tw-check-dismiss"
              onClick={() => writeCheck({ verdict: "unknown" })}
            >
              证据不足
            </button>
          )}
        </div>
        <div className="tw-check-actions-main">
          {check.verdict === "unknown" ? (
            <>
              <Button
                variant="secondary"
                onClick={() => writeCheck({ verdict: "no" })}
              >
                改回确认偏差
              </Button>
              <Button onClick={() => confirm()}>记录缺口</Button>
            </>
          ) : (
            <>
              <Button onClick={() => confirm("llm")}>
                从此开始AI辅助核对
              </Button>
              <Button
                variant="secondary"
                onClick={() => confirm("manual")}
              >
                从此开始人工核对
              </Button>
            </>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
