import { ArrowLeft, ChevronRight, GitBranch } from "lucide-react";
import type { Investigation } from "../../domain/data";
import { practiceState } from "../../domain/practice";
import { useTrace } from "../../api/realData";
import { Button, Empty } from "../../components/ui";
import { Findings } from "./Workbench";
import { PracticeDecision } from "./PracticeDecision";
import { TraceTimeline } from "./TraceTimeline";

type Props = {
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  onLearn: (course: string) => void;
  saved: "saved" | "saving" | "error";
  notify: (message: string) => void;
};

// Route state only: timeline reading, SOP decisions and findings each own their UI.
export function Workbench(props: Props) {
  const { trace, error, retry } = useTrace(props.inv.traceId);
  if (props.inv.stage >= 4) return <Findings {...props} />;
  if (error)
    return (
      <main id="main" className="pt-cases">
        <Empty title="无法读取 Trace">
          {error}
          <Button onClick={retry}>重试</Button>
        </Empty>
      </main>
    );
  if (!trace)
    return (
      <main id="main" className="pt-loading" role="status">
        <GitBranch className="pt-spin" />
        正在读取运行记录与父子关系…
      </main>
    );

  const { inv, update, go, saved } = props;
  const stale =
    !!inv.sourceFingerprint &&
    inv.sourceFingerprint !== trace.source.fingerprint;
  if (inv.stage < 2 || inv.reviewRequired || stale)
    return <TraceTimeline {...props} trace={trace} />;

  const practice = practiceState(inv);
  const sessionQuery = new URLSearchParams(
    trace.sessionId
      ? { session: trace.sessionId, trace: trace.id }
      : { trace: trace.id },
  );
  return (
    <main id="main" tabIndex={-1} className="pt-work">
      <nav className="pt-work-nav" aria-label="实操流程">
        <button onClick={() => go("/cases?" + sessionQuery)}>
          <ArrowLeft size={13} />
          会话与 Trace
        </button>
        <span>/</span>
        <button
          onClick={() =>
            update({ stage: 1, practice: { ...practice, pane: "confirm" } })
          }
        >
          运行拆解与定位
        </button>
        <ChevronRight size={13} />
        <span className="current">优化方向排查</span>
        <span className="pt-save-state">
          {saved === "error"
            ? "保存失败"
            : saved === "saving"
              ? "保存中…"
              : "已保存到本机"}
        </span>
      </nav>
      <PracticeDecision {...props} trace={trace} />
    </main>
  );
}
