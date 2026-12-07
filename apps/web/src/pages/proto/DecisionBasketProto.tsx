import { useMemo, useState } from "react";
import { ArrowLeft, Sparkles, Check, Trash2, Star } from "lucide-react";
import { Button } from "../../components/ui";
import "../../styles/decision-basket-proto.css";

type Cost = "low" | "mid" | "high";
type Role = "primary" | "alt" | "insufficient";

type Candidate = {
  id: string;
  object: string;
  objectId: string;
  role: Role;
  cost: Cost;
  summary: string;
  why: string;
  evidenceId: string;
  missing?: string;
};

type Evidence = {
  id: string;
  title: string;
  body: string;
};

const ISSUE =
  "用户要打开当前选中患者的扫描，实际开了 Viewer；应打开扫描应用或明确阶段限制。";

const LOCATION = "步骤 3 · 打开扫描相关工具调用";

const PATH_SKETCH = [
  { id: "D1", label: "输入三标准", state: "pass" as const },
  { id: "D2", label: "模型选择/判断", state: "fail" as const },
  { id: "P", label: "低成本旁路：Prompt", state: "suggest" as const },
  { id: "M", label: "模型门禁（多样本）", state: "hold" as const },
];

const EVIDENCE: Evidence[] = [
  {
    id: "e1",
    title: "用户请求",
    body: "执行错误，你说你打开的是扫描，实际开启的是Viewer",
  },
  {
    id: "e2",
    title: "模型写出的动作意图（摘要）",
    body: "准备为患者李四打开扫描相关应用；随后调用了打开 Viewer 的能力，并向用户解释检查已进入后处理阶段。",
  },
  {
    id: "e3",
    title: "工具/环境反馈（摘要）",
    body: "系统提示：当前处于后处理阶段，仅扫描中阶段允许打开 Exam/扫描类操作。Viewer 可打开。",
  },
  {
    id: "e4",
    title: "Skill/说明里的口径（摘录）",
    body: "「扫描」「阅片/Viewer」「Exam」在说明中出现，但未用一句话区分用户口中的「打开扫描」应对应哪一个应用。",
  },
];

const MOCK_CANDIDATES: Candidate[] = [
  {
    id: "c-prompt",
    object: "Prompt",
    objectId: "prompt",
    role: "primary",
    cost: "low",
    summary: "先澄清「扫描 / Viewer / Exam」口径，并要求先核对阶段再选应用。",
    why: "D1 可见输入大体齐全，但说明未强制区分三个应用；改说明可低成本验证。",
    evidenceId: "e4",
  },
  {
    id: "c-skill",
    object: "Skill",
    objectId: "skill",
    role: "alt",
    cost: "low",
    summary: "智能感知/打开流程 Skill 未约束「用户说扫描时禁止默默改开 Viewer」。",
    why: "若步骤说明已要求先查阶段再选应用，则更偏向 Skill 步骤问题。",
    evidenceId: "e2",
  },
  {
    id: "c-model",
    object: "模型（待多样本）",
    objectId: "model",
    role: "alt",
    cost: "high",
    summary: "在说明已清晰时仍选错应用，才考虑模型侧；单次不足以训练/换模。",
    why: "当前只有一条争议轨迹；先做 Prompt 对照，再决定是否升级为模型假设。",
    evidenceId: "e2",
    missing: "至少 2–3 条同类「扫描 vs Viewer」对照任务",
  },
];

const COST_LABEL: Record<Cost, string> = {
  low: "低成本",
  mid: "中成本",
  high: "高成本",
};

const ROLE_LABEL: Record<Role, string> = {
  primary: "主候选",
  alt: "并列",
  insufficient: "证据不足",
};

type Props = { go: (path: string) => void };

export function DecisionBasketProto({ go }: Props) {
  const [phase, setPhase] = useState<"idle" | "loading" | "ready">("idle");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [focusEvidence, setFocusEvidence] = useState("e1");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(false);

  const evidence = useMemo(
    () => EVIDENCE.find((item) => item.id === focusEvidence) ?? EVIDENCE[0],
    [focusEvidence],
  );

  function generate() {
    setSaved(false);
    setPhase("loading");
    setCandidates([]);
    window.setTimeout(() => {
      setCandidates(MOCK_CANDIDATES.map((item) => ({ ...item })));
      setFocusEvidence("e4");
      setPhase("ready");
    }, 900);
  }

  function setPrimary(id: string) {
    setCandidates((list) =>
      list.map((item) => ({
        ...item,
        role:
          item.id === id
            ? "primary"
            : item.role === "insufficient"
              ? "insufficient"
              : "alt",
      })),
    );
  }

  function remove(id: string) {
    setCandidates((list) => list.filter((item) => item.id !== id));
  }

  function addInsufficient() {
    setCandidates((list) => {
      if (list.some((item) => item.role === "insufficient")) return list;
      return [
        ...list,
        {
          id: "c-gap",
          object: "证据不足",
          objectId: "pending",
          role: "insufficient",
          cost: "low",
          summary: "关键步骤完整工具入参/返回原文不足，暂不钉死对象。",
          why: "可见摘要能支持方向，但还缺可引用的原始 observation。",
          evidenceId: "e3",
          missing: "步骤 3 工具调用原始 input/output",
        },
      ];
    });
    setFocusEvidence("e3");
  }

  function save() {
    setSaved(true);
  }

  return (
    <main id="main" tabIndex={-1} className="dbp">
      <header className="dbp-head">
        <div>
          <p className="dbp-kicker">本地原型 · 不写入排查记录</p>
          <h1>优化方向 · 候选篮（方案乙草稿）</h1>
          <p>
            已定位：{LOCATION}
            <span className="dbp-dot">·</span>
            打开 <code>#/proto/decision-b</code> 即可反复试
          </p>
        </div>
        <div className="dbp-head-actions">
          <Button variant="ghost" onClick={() => go("/cases")}>
            <ArrowLeft size={14} />
            返回实操
          </Button>
          <Button
            onClick={generate}
            disabled={phase === "loading"}
          >
            <Sparkles size={14} />
            {phase === "loading" ? "生成中…" : phase === "ready" ? "重新生成" : "生成优化方向"}
          </Button>
        </div>
      </header>

      <section className="dbp-issue" aria-label="问题与预期">
        <h2>问题与预期</h2>
        <p>{ISSUE}</p>
      </section>

      <div className="dbp-grid">
        <aside className="dbp-map" aria-label="路径摘要">
          <h2>路径摘要</h2>
          <p className="dbp-note">只读小地图。默认不靠点树作答。</p>
          <ol>
            {PATH_SKETCH.map((node) => (
              <li key={node.id} className={`is-${node.state}`}>
                <strong>{node.id}</strong>
                <span>{node.label}</span>
              </li>
            ))}
          </ol>
          <p className="dbp-note">
            第二版可在此提供「逐步复核」。本原型故意不做。
          </p>
        </aside>

        <section className="dbp-basket" aria-label="候选篮">
          <header>
            <h2>候选篮</h2>
            {phase === "ready" && (
              <button type="button" className="dbp-text-btn" onClick={addInsufficient}>
                加上「证据不足」
              </button>
            )}
          </header>

          {phase === "idle" && (
            <div className="dbp-empty">
              <p>点右上角「生成优化方向」。模拟 LLM 一次给出主/备候选（含 Prompt 低成本项）。</p>
            </div>
          )}
          {phase === "loading" && (
            <div className="dbp-empty" role="status">
              <p>正在根据关键步骤摘要与问题与预期生成候选…</p>
            </div>
          )}
          {phase === "ready" && (
            <ul className="dbp-list">
              {candidates.map((item) => (
                <li
                  key={item.id}
                  className={`dbp-card role-${item.role} ${
                    focusEvidence === item.evidenceId ? "is-focus" : ""
                  }`}
                >
                  <div className="dbp-card-top">
                    <span className={`dbp-role is-${item.role}`}>
                      {ROLE_LABEL[item.role]}
                    </span>
                    <strong>{item.object}</strong>
                    <em className={`dbp-cost is-${item.cost}`}>
                      {COST_LABEL[item.cost]}
                    </em>
                  </div>
                  <p>{item.summary}</p>
                  <p className="dbp-why">{item.why}</p>
                  {item.missing && (
                    <p className="dbp-missing">缺证：{item.missing}</p>
                  )}
                  <div className="dbp-card-actions">
                    <button
                      type="button"
                      onClick={() => setFocusEvidence(item.evidenceId)}
                    >
                      看依据
                    </button>
                    {item.role !== "primary" && item.role !== "insufficient" && (
                      <button type="button" onClick={() => setPrimary(item.id)}>
                        <Star size={12} />
                        设为主候选
                      </button>
                    )}
                    <button type="button" onClick={() => remove(item.id)}>
                      <Trash2 size={12} />
                      移除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {phase === "ready" && (
            <footer className="dbp-save">
              <label>
                验证计划（可改）
                <textarea
                  rows={2}
                  value={
                    note ||
                    "先改 Prompt 区分扫描/Viewer/Exam，用同一会话任务对照；未改善再考虑 Skill；暂不训练/换模。"
                  }
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <Button onClick={save}>
                <Check size={14} />
                采纳当前候选篮（原型演示）
              </Button>
              {saved && (
                <p className="dbp-saved" role="status">
                  已演示保存。正式接入后才会写入 investigation。
                </p>
              )}
            </footer>
          )}
        </section>

        <aside className="dbp-evidence" aria-label="依据预览">
          <h2>依据预览</h2>
          <div className="dbp-evidence-tabs" role="tablist">
            {EVIDENCE.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={evidence.id === item.id}
                className={evidence.id === item.id ? "is-active" : ""}
                onClick={() => setFocusEvidence(item.id)}
              >
                {item.title}
              </button>
            ))}
          </div>
          <article>
            <h3>{evidence.title}</h3>
            <pre>{evidence.body}</pre>
          </article>
          <p className="dbp-note">
            正式版这里接 Trace 原文引用；点候选「看依据」只切换右栏，不用弹窗读长文。
          </p>
        </aside>
      </div>
    </main>
  );
}
