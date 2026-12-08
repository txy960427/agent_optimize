import { useEffect, useState } from "react";
import { AssistReferences } from "./AssistReferences";
import { loadCitationSnapshot, type CitationArchiveRecord } from "../domain/assist-source-storage";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { decisionQuestionShortLabel } from "../domain/data";

export function CitationArchiveView({ record }: { record: CitationArchiveRecord }) {
  const [open,setOpen]=useState(false);
  const [context,setContext]=useState<CitationContext>();
  const [error,setError]=useState("");
  useEffect(()=>{
    if(!open) return;
    let cancelled=false;
    setContext(undefined); setError("");
    loadCitationSnapshot(record.context.snapshotId).then(value=>{if(!cancelled)setContext(value);}).catch(reason=>{if(!cancelled)setError(String(reason?.message || reason));});
    return()=>{cancelled=true;};
  },[open,record.context.snapshotId,record.persistence]);
  const label=record.nodeId.startsWith("locate") ? record.nodeId==="locate-trace"?"Trace 定位":"步骤定位" : decisionQuestionShortLabel(record.nodeId);
  return <details className="assist-archive-record" onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{label} · {record.acceptedBy==="manual"?"人工核对后采用":"LLM 辅助"} · {record.persistence==="saved"?"依据已保存":record.persistence==="saving"?"依据保存中":"依据保存失败"}</summary>
    <p className="assist-reference-origin">{record.locationKey} · {record.savedAt}</p>
    {error && <p className="pt-assist-error" role="alert">{error}</p>}
    {record.error && <p className="pt-assist-error">{record.error}</p>}
    {open && !context && !error && <p role="status">读取材料快照…</p>}
    {context && <AssistReferences context={context}/>}
  </details>;
}
