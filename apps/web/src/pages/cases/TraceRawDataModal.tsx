// 原始数据速览弹窗：基础信息 / 埋点构成 / ERROR 明细 / 原始 Langfuse 结构时间线 / 下载 JSON。
// 自 SessionCases.tsx 原样搬出（等级 4 · 只移动不改写），仅包一层组件壳。

import { Database } from "lucide-react";
import { localTime, sourceQuery, type RealTrace } from "../../api/realData";
import { apiUrl } from "../../api/base";
import { Badge, Button, Modal } from "../../components/ui";
import { observationBreakdown } from "../../domain/display-extract";
import { clockText, obsLabel, obsTree } from "./session-cases-format";

export function TraceRawDataModal({ trace }: { trace: RealTrace }) {
  return (
                      <div className="pt-raw-entry">
                        <Modal
                          title="原始数据速览"
                          description="基础信息、埋点构成、ERROR 明细与原始 Langfuse 结构时间线；判断是否需要下钻时查看。"
                          trigger={
                            <Button variant="secondary">
                              <Database size={13} />
                              原始数据速览
                            </Button>
                          }
                        >
                          <div className="pt-raw-dialog">
                            {/* ① 基础信息 */}
                            <section className="pt-raw-section">
                              <h4>基础信息</h4>
                              <dl className="pt-raw-meta">
                                <div className="wide">
                                  <dt>Trace ID</dt>
                                  <dd>
                                    <code>{trace.id}</code>
                                  </dd>
                                </div>
                                <div className="wide">
                                  <dt>Session</dt>
                                  <dd>
                                    <code>{trace.sessionId || "未记录"}</code>
                                  </dd>
                                </div>
                                <div>
                                  <dt>用户 ID</dt>
                                  <dd>
                                    <code>{trace.userId || "未记录"}</code>
                                  </dd>
                                </div>
                                <div>
                                  <dt>开始时间</dt>
                                  <dd>{localTime(trace.startTime, true)}</dd>
                                </div>
                                <div>
                                  <dt>耗时</dt>
                                  <dd>
                                    {trace.duration == null
                                      ? "未记录"
                                      : trace.duration.toFixed(3) + " s"}
                                  </dd>
                                </div>
                                <div>
                                  <dt>模型调用</dt>
                                  <dd>{trace.generationCount} 次</dd>
                                </div>
                                <div>
                                  <dt>埋点数</dt>
                                  <dd>{trace.observations.length} 个</dd>
                                </div>
                                <div>
                                  <dt>运行名称</dt>
                                  <dd>{trace.name || "未记录"}</dd>
                                </div>
                              </dl>
                            </section>
                            {/* ② 埋点构成（从预览正文移入） */}
                            <section className="pt-raw-section">
                              <h4>埋点构成 · {trace.observations.length} 个</h4>
                              <p className="pt-raw-note">
                                每个埋点是运行内部一个环节的原始记录，不等于对话轮次或步骤。
                              </p>
                              <div className="pt-obs-breakdown">
                                {(() => {
                                  const rows = observationBreakdown(
                                    trace.observations,
                                  );
                                  const max = Math.max(
                                    ...rows.map((r) => r.count),
                                    1,
                                  );
                                  return rows.map((row) => (
                                    <div className="pt-obs-row" key={row.key}>
                                      <span className="pt-obs-label">
                                        {row.label}
                                      </span>
                                      <span className="pt-obs-bar">
                                        <i
                                          style={{
                                            width:
                                              Math.max(
                                                (row.count / max) * 100,
                                                4,
                                              ) + "%",
                                          }}
                                        />
                                      </span>
                                      <span className="pt-obs-count">
                                        {row.count}
                                      </span>
                                      <span className="pt-obs-hint">
                                        {row.hint}
                                      </span>
                                    </div>
                                  ));
                                })()}
                              </div>
                            </section>
                            {/* ③ ERROR 明细 */}
                            <section className="pt-raw-section">
                              <h4>
                                ERROR 明细
                                {trace.errorCount > 0 && (
                                  <em className="pt-raw-count">
                                    {trace.errorCount}
                                  </em>
                                )}
                              </h4>
                              {trace.observations.some(
                                (o) => o.level === "ERROR",
                              ) ? (
                                <div className="pt-raw-errors">
                                  {trace.observations
                                    .filter((o) => o.level === "ERROR")
                                    .map((o) => (
                                      <p key={o.id}>
                                        <Badge tone="red">
                                          {obsLabel(o.type)}
                                        </Badge>
                                        <strong>{o.name}</strong>
                                        <span className="pt-raw-error-time">
                                          {clockText(o.startTime)}
                                        </span>
                                        <span>
                                          {o.statusMessage ||
                                            "未记录错误信息，下载原始JSON查看。"}
                                        </span>
                                      </p>
                                    ))}
                                </div>
                              ) : (
                                <p className="pt-raw-clean">
                                  未记录 ERROR。业务结果是否符合预期仍需人工核对。
                                </p>
                              )}
                            </section>
                            {/* ④ 原始 Langfuse 结构时间线：按父子嵌套 + 时间排序 */}
                            <section className="pt-raw-section">
                              <h4>原始 Langfuse 结构时间线</h4>
                              <p className="pt-raw-note">
                                按 Langfuse
                                原始父子关系缩进，同层按开始时间排列；时间为
                                UTC+8。
                              </p>
                              <div className="pt-obs-timeline">
                                {obsTree(trace.observations)}
                              </div>
                            </section>
                            <footer className="pt-raw-foot">
                              <span>原始 JSON 含全部埋点输入输出，可离线核对。</span>
                              <a
                                href={apiUrl(
                                  "/api/local-data/traces/" +
                                  encodeURIComponent(trace.id) +
                                  "/raw?" +
                                  sourceQuery(),
                                )}
                                download={"trace-" + trace.id + ".json"}
                              >
                                <Database size={13} />
                                下载原始 JSON
                              </a>
                            </footer>
                          </div>
                        </Modal>
                        <span>基础信息 · 埋点构成 · ERROR 明细 · 结构时间线</span>
                      </div>
  );
}
