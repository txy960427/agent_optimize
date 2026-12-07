import { AgentLab } from "./agent-lab/AgentLab";

/** 接入可配置教学台（源码在 web 相对路径内，不走跨仓 @fs）。 */
export function AgentRuntimePage() {
  return (
    <main id="main" tabIndex={-1} className="agent-runtime-desk">
      <div className="agent-lab-host">
        <AgentLab />
      </div>
    </main>
  );
}
