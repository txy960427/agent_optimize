import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import type { RealTrace } from "../api/realData";
import { locateCitationSource } from "../domain/assist-source-location";
import { Modal } from "./ui";

export function AssistSourceLocation({source,trace,onClose}:{source:SourceEntry|null;trace:RealTrace;onClose:()=>void}){
  const location=locateCitationSource(source,trace);
  return <Modal title="原始记录位置" description={source?.title || "查看对应原材料"} open={source!==null} onOpenChange={open=>{if(!open)onClose();}}>
    <div className="dialog-body">
      {location ? <>
        <p className="assist-reference-origin">{location.path}</p>
        {source?.coverage==="summary" && <p>模型当时看到的是摘要，以下原始记录仅供对照。</p>}
        <pre className="assist-source-original" tabIndex={0}>{typeof location.value==="string"?location.value:JSON.stringify(location.value,null,2)}</pre>
      </> : <p>当前记录无法与原位置对应，请回到引用卡片查看当时保存的材料快照。</p>}
    </div>
  </Modal>;
}
