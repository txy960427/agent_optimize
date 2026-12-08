import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import type { RealTrace } from "../api/realData";

/** Only navigate known original paths; never infer a record by a similar tool name. */
export function locateCitationSource(source: SourceEntry | null, trace: RealTrace) {
  if (!source || source.origin.traceId && source.origin.traceId !== trace.id || source.sourceFingerprint && source.sourceFingerprint !== trace.source.fingerprint) return null;
  const path=source.origin.path || "";
  const explicit=/^observation:(.+?)\.(input|output)(.*)$/.exec(path);
  const relative=/^(input|output)(.*)$/.exec(path);
  let observationId:string, field:string, suffix:string;
  if(explicit) [,observationId,field,suffix]=explicit;
  else if(relative && (source.origin.observationId || source.origin.modelObservationId)) {
    observationId=String(source.origin.observationId || source.origin.modelObservationId);[,field,suffix]=relative;
  } else return null;
  const observation=trace.observations.find(item=>item.id===observationId);
  if(!observation) return null;
  let value:unknown=observation[field];
  const tokens=Array.from(suffix.matchAll(/\.([A-Za-z_$][\w$-]*)|\[(\d+)\]/g));
  if(tokens.map(token=>token[0]).join("")!==suffix) return null;
  for(const token of tokens){
    const key=token[1] || token[2];
    if(!value || typeof value!=="object" || !Object.hasOwn(value,key)) return null;
    value=(value as Record<string,unknown>)[key];
  }
  return {observationId,field,path,value};
}
