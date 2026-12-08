import { useRef } from "react";
import { stripCitationBodies, type CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { saveCitationSnapshot, type CitationArchive, type CitationArchiveRecord } from "../domain/assist-source-storage";
import type { Investigation } from "../domain/data";

export function useCitationArchive(inv: Investigation, update: (patch: Partial<Investigation>) => void) {
  const current = useRef({ id: inv.id, records: inv.assistCitations || {} as CitationArchive });
  if (current.current.id !== inv.id) current.current = { id: inv.id, records: inv.assistCitations || {} };
  else current.current.records = { ...current.current.records, ...inv.assistCitations };
  function merge(records: CitationArchive) {
    current.current.records = { ...current.current.records, ...records };
    update({ assistCitations: current.current.records });
  }
  function accept(nodeId: string, context: CitationContext, acceptedBy: "manual" | "automatic" = "automatic") {
    const locationKey = inv.location?.key || `step:${inv.loop}`;
    const key = `${locationKey}:${nodeId}:${context.snapshotId}`;
    const record: CitationArchiveRecord = { nodeId, locationKey, acceptedBy, savedAt:new Date().toISOString(), persistence:"saving", context:stripCitationBodies(context) };
    merge({[key]:record});
    void saveCitationSnapshot(context).then(index => merge({[key]:{...record,context:index,persistence:"saved"}}))
      .catch(error => merge({[key]:{...record,persistence:"error",error:String(error?.message || error)}}));
  }
  return { accept, merge, records: inv.assistCitations || {} };
}
