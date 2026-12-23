import {
  matchSourceQuote, stripCitationBodies,
  type CitationContext, type CitationIndex, type SourceEntry,
} from "@agent-optimize/shared/assist-sources.mjs";

export type CitationArchiveRecord = {
  nodeId: string; locationKey: string; acceptedBy: "manual" | "automatic";
  savedAt: string; persistence: "saving" | "saved" | "error"; context: CitationIndex; error?: string;
};
export type CitationArchive = Record<string, CitationArchiveRecord>;
export const LOCATOR_CITATION_STORAGE_KEY="agent-assist-locator-source-indices-v1";
const locatorKey=LOCATOR_CITATION_STORAGE_KEY;
const locatorFallbackError="引用索引未能写入浏览器本地缓存（本地存储空间不足），本次定位结果仍可查看；请清理浏览器站点数据后重试。";
export function readLocatorCitations(traceId:string,scope:string):CitationArchive {
  try { return JSON.parse(localStorage.getItem(locatorKey)||"{}")[JSON.stringify([scope,traceId])] || {}; }
  catch { return {}; }
}
/** 读取定位引用索引：优先 localStorage，容量不足时的 IndexedDB 回退记录一并合并。 */
export async function readLocatorCitationsAsync(traceId:string,scope:string):Promise<CitationArchive> {
  const local = readLocatorCitations(traceId, scope);
  const fallback = await readLocatorCitationFallback(JSON.stringify([scope, traceId]));
  return { ...fallback, ...local };
}
export async function archiveLocatorCitation(traceId:string,scope:string,nodeId:string,context:CitationContext,acceptedBy:"manual"|"automatic"):Promise<CitationArchiveRecord>{
  const record:CitationArchiveRecord={nodeId,locationKey:nodeId,savedAt:new Date().toISOString(),acceptedBy,persistence:"saving",context:stripCitationBodies(context)};
  try {record.context=await saveCitationSnapshot(context);record.persistence="saved";}
  catch(error){record.persistence="error";record.error=String((error as Error)?.message || error);}
  const owner = JSON.stringify([scope, traceId]);
  const recordKey = `${nodeId}:${context.snapshotId}`;
  try {
    const all=JSON.parse(localStorage.getItem(locatorKey)||"{}");
    all[owner]={...all[owner],[recordKey]:record};
    localStorage.setItem(locatorKey,JSON.stringify(all));
  } catch {
    // localStorage 配额耗尽不能让定位失败：索引用 IndexedDB 回退保存，读取时合并。
    try {
      await writeLocatorCitationFallback(owner, recordKey, record);
    } catch {
      if (record.persistence === "saved") {
        record.persistence = "error";
        record.error = locatorFallbackError;
      } else if (!record.error) {
        record.error = locatorFallbackError;
      }
    }
  }
  return record;
}
type SnapshotRow = { snapshotId: string; context: CitationIndex; bodyKeys: Record<string,string> };
const databases = new WeakMap<IDBFactory, Promise<IDBDatabase>>();
const request = <T,>(req: IDBRequest<T>) => new Promise<T>((resolve,reject) => { req.onsuccess=()=>resolve(req.result); req.onerror=()=>reject(req.error); });
function open(factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error("浏览器 IndexedDB 存储不可用，请导出当前依据。"));
  const found=databases.get(factory); if(found) return found;
  const promise=new Promise<IDBDatabase>((resolve,reject)=>{
    const req=factory.open("agent-assist-source-snapshots",1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      if(!db.objectStoreNames.contains("bodies")) db.createObjectStore("bodies",{keyPath:"key"});
      if(!db.objectStoreNames.contains("snapshots")) db.createObjectStore("snapshots",{keyPath:"snapshotId"});
    };
    req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();databases.delete(factory);};resolve(req.result);};
    req.onerror=()=>{databases.delete(factory);reject(req.error || new Error("无法打开依据存储。"));};
    req.onblocked=()=>{databases.delete(factory);reject(new Error("依据存储被其他页面占用，请关闭旧页面后重试。"));};
  });
  databases.set(factory,promise);return promise;
}
const finished=(tx:IDBTransaction)=>new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=tx.onerror=()=>reject(tx.error || new Error("依据存储写入失败。"));});
// 定位引用索引的 IndexedDB 回退库（localStorage 配额不足时使用，与材料快照分库避免影响既有版本）。
type LocatorArchiveRow = { key: string; owner: string; recordKey: string; record: CitationArchiveRecord };
const locatorDatabases = new WeakMap<IDBFactory, Promise<IDBDatabase>>();
function openLocatorArchive(factory: IDBFactory | null | undefined): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error("浏览器 IndexedDB 存储不可用。"));
  const found = locatorDatabases.get(factory); if (found) return found;
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open("agent-assist-locator-archives", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("records")) {
        const store = db.createObjectStore("records", { keyPath: "key" });
        store.createIndex("owner", "owner");
      }
    };
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); locatorDatabases.delete(factory); }; resolve(req.result); };
    req.onerror = () => { locatorDatabases.delete(factory); reject(req.error || new Error("无法打开引用索引存储。")); };
    req.onblocked = () => { locatorDatabases.delete(factory); reject(new Error("引用索引存储被其他页面占用，请关闭旧页面后重试。")); };
  });
  locatorDatabases.set(factory, promise);
  return promise;
}
async function writeLocatorCitationFallback(owner: string, recordKey: string, record: CitationArchiveRecord, factory: IDBFactory | null | undefined = globalThis.indexedDB): Promise<void> {
  const db = await openLocatorArchive(factory);
  const tx = db.transaction("records", "readwrite");
  const done = finished(tx); void done.catch(() => {});
  try {
    const row: LocatorArchiveRow = { key: `${owner}::${recordKey}`, owner, recordKey, record };
    tx.objectStore("records").put(row);
    await done;
  } catch (error) { try { tx.abort(); } catch { /* transaction may already be finished */ } throw error; }
}
async function readLocatorCitationFallback(owner: string, factory: IDBFactory | null | undefined = globalThis.indexedDB): Promise<CitationArchive> {
  try {
    const db = await openLocatorArchive(factory);
    const tx = db.transaction("records", "readonly");
    const done = finished(tx); void done.catch(() => {});
    const rows = await request(tx.objectStore("records").index("owner").getAll(owner)) as LocatorArchiveRow[] | undefined;
    await done;
    const out: CitationArchive = {};
    for (const row of rows ?? []) if (row?.recordKey && row?.record) out[row.recordKey] = row.record;
    return out;
  } catch {
    return {};
  }
}
/** 清空定位引用索引的 IndexedDB 回退记录（清理 AI 辅助缓存时使用）。 */
export async function clearLocatorCitationFallback(factory: IDBFactory | null | undefined = globalThis.indexedDB): Promise<void> {
  try {
    const db = await openLocatorArchive(factory);
    const tx = db.transaction("records", "readwrite");
    const done = finished(tx); void done.catch(() => {});
    tx.objectStore("records").clear();
    await done;
  } catch {
    /* 清理失败不阻断，剩余条目会在下次定位时按记录键覆盖 */
  }
}
const stateNames=new Set(["ready","needs_review","pending","legacy"]);
const nodeNames=new Set(["D1","H1","H1A","H2","H3","H4","H4E","D2","E1","locate-trace","locate-step"]);
function canonical(value:unknown):unknown {
  if(Array.isArray(value)) return value.map(canonical);
  if(value && typeof value==="object") return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)]));
  return value;
}

export function validateCitationContext(value: unknown): CitationContext {
  if (!value || typeof value !== "object") throw new Error("引用快照格式无效。");
  const data=value as CitationContext;
  if(data.version!==1 || typeof data.snapshotId!=="string" || !data.snapshotId || typeof data.requestId!=="string" || !["short_quote","source_only","off"].includes(data.mode) || !stateNames.has(data.state) || !Array.isArray(data.sources) || !Array.isArray(data.resolutions) || !Array.isArray(data.groups)) throw new Error("引用快照格式无效。");
  const ids=new Set<string>();
  for(const source of data.sources){
    if(!source || typeof source.sourceId!=="string" || typeof source.text!=="string" || !source.origin || typeof source.origin!=="object" || Array.isArray(source.origin) || typeof source.kind!=="string" || typeof source.role!=="string" || typeof source.title!=="string" || ids.has(source.sourceId)) throw new Error("引用材料格式无效或编号重复。");
    ids.add(source.sourceId);
  }
  const result:CitationContext={version:1,requestId:data.requestId,snapshotId:data.snapshotId,mode:data.mode,state:data.state,
    sources:data.sources.map(source=>({sourceId:source.sourceId,parentId:typeof source.parentId==="string"?source.parentId:undefined,kind:source.kind,role:source.role,title:source.title,text:source.text,
      origin:Object.fromEntries(Object.entries(source.origin).filter(([,item])=>typeof item==="string"||typeof item==="number")),
      contentHash:source.contentHash || "",sourceFingerprint:source.sourceFingerprint || "",coverage:source.coverage || "provided"})),
    resolutions:data.resolutions.map(ref=>{
      if(!ref || typeof ref.sourceId!=="string" || !(ref.quote===null || typeof ref.quote==="string") || ref.candidateIndex!==undefined && !Number.isInteger(ref.candidateIndex)) throw new Error("引用片段格式无效。");
      return {sourceId:ref.sourceId,quote:ref.quote,candidateIndex:ref.candidateIndex,status:"quote_unmatched",ranges:[]};
    }),
    groups:data.groups.map(group=>{
      if(!group || !stateNames.has(group.state) || group.candidateIndex!==undefined && !Number.isInteger(group.candidateIndex)) throw new Error("引用分组格式无效。");
      return {candidateIndex:group.candidateIndex,state:group.state};
    }),
  };
  result.resolutions=result.resolutions.map(ref=>{
    const source=result.sources.find(item=>item.sourceId===ref.sourceId);
    const match=source ? matchSourceQuote(source.text,ref.quote) : {status:"invalid_source",ranges:[]};
    return {...ref,...match};
  });
  result.groups=result.groups.map(group=>{
    const refs=result.resolutions.filter(ref=>ref.candidateIndex===group.candidateIndex);
    if(group.state==="pending" || group.state==="legacy") return group;
    return {...group,state: refs.length && refs.every(ref=>!["invalid_source","quote_unmatched","snapshot_missing"].includes(ref.status)) ? "ready" : "needs_review"};
  });
  result.state=result.groups.some(g=>g.state==="needs_review") ? "needs_review"
    : result.groups.some(g=>g.state==="legacy") ? "legacy" : result.groups.some(g=>g.state==="pending") ? "pending" : result.groups.length ? "ready" : "needs_review";
  return result;
}

export async function saveCitationSnapshot(context:CitationContext,factory:IDBFactory|null|undefined=globalThis.indexedDB):Promise<CitationIndex>{
  const verified=validateCitationContext(context);
  const db=await open(factory);
  const tx=db.transaction(["bodies","snapshots"],"readwrite");
  const done=finished(tx); void done.catch(()=>{});
  try {
    const bodies=tx.objectStore("bodies"), snapshots=tx.objectStore("snapshots");
    const bodyKeys:Record<string,string>={};
    for(const source of verified.sources){
      let key=source.contentHash || `${source.sourceId}-${verified.snapshotId}`;
      const existing=await request(bodies.get(key));
      if(existing && existing.text!==source.text) key=`${key}-${verified.snapshotId}-${source.sourceId}`;
      if(!existing || existing.text!==source.text) bodies.put({key,text:source.text});
      bodyKeys[source.sourceId]=key;
    }
    const index=stripCitationBodies(verified);
    const previous=await request(snapshots.get(index.snapshotId)) as SnapshotRow|undefined;
    if(previous && (JSON.stringify(canonical(previous.bodyKeys))!==JSON.stringify(canonical(bodyKeys)) || JSON.stringify(canonical(previous.context))!==JSON.stringify(canonical(index)))) throw new Error("快照标识冲突，不能覆盖已有依据。");
    snapshots.put({snapshotId:index.snapshotId,context:index,bodyKeys} satisfies SnapshotRow);
    await done;return index;
  } catch(error){try{tx.abort();}catch{/* transaction may already be finished */}throw error;}
}

export async function loadCitationSnapshot(snapshotId:string,factory:IDBFactory|null|undefined=globalThis.indexedDB):Promise<CitationContext>{
  const db=await open(factory), tx=db.transaction(["bodies","snapshots"],"readonly");
  const done=finished(tx); void done.catch(()=>{});
  const row=await request(tx.objectStore("snapshots").get(snapshotId)) as SnapshotRow|undefined;
  if(!row) throw new Error("材料快照缺失，不能用最新同名材料替代。");
  let missing=false;
  const sources:SourceEntry[]=[];
  for(const source of row.context.sources){
    const body=await request(tx.objectStore("bodies").get(row.bodyKeys[source.sourceId]));
    if(!body || typeof body.text!=="string") missing=true;
    sources.push({...source,text:body?.text || ""});
  }
  await done;
  const context=validateCitationContext({...row.context,sources});
  if(missing){context.state="needs_review";context.groups=context.groups.map(g=>({...g,state:"needs_review"}));}
  return context;
}

type CitationBundle={version:1;kind:"assist-citation-bundle";traceId:string;records:CitationArchive;contexts:CitationContext[]};
export function parseCitationBundle(value:unknown,traceId:string):CitationBundle{
  if(!value || typeof value!=="object") throw new Error("引用导入文件格式无效。");
  const data=value as CitationBundle;
  if(data.version!==1 || data.kind!=="assist-citation-bundle" || !Array.isArray(data.contexts) || !data.records || typeof data.records!=="object" || Array.isArray(data.records)) throw new Error("引用导入文件格式无效。");
  if(data.traceId!==traceId) throw new Error("导入依据的 Trace 与当前排查不一致。");
  const records: CitationArchive={};
  for(const [key,record] of Object.entries(data.records)){
    if(!record || !nodeNames.has(record.nodeId) || typeof record.locationKey!=="string" || typeof record.savedAt!=="string" || !Number.isFinite(Date.parse(record.savedAt)) || !["manual","automatic"].includes(record.acceptedBy) || !record.context || !Array.isArray(record.context.sources)) throw new Error("引用记录或来源索引格式无效。");
    let context:CitationIndex;
    try {context=stripCitationBodies(validateCitationContext({...record.context,sources:record.context.sources.map(source=>({...source,text:""}))}));}
    catch {throw new Error("引用来源索引格式无效。");}
    records[key]={nodeId:record.nodeId,locationKey:record.locationKey,savedAt:record.savedAt,acceptedBy:record.acceptedBy,context,persistence:"error",error:"仅导入索引，材料尚未核实。"};
  }
  return {...data,records,contexts:data.contexts.map(validateCitationContext)};
}
export async function exportCitationBundle(traceId:string,records:CitationArchive,includeMaterials=false):Promise<CitationBundle>{
  const contexts:CitationContext[]=[];
  if(includeMaterials){
    for(const snapshotId of new Set(Object.values(records).map(record=>record.context.snapshotId))) contexts.push(await loadCitationSnapshot(snapshotId));
  }
  return {version:1,kind:"assist-citation-bundle",traceId,records,contexts};
}
export async function importCitationBundle(value:unknown,traceId:string):Promise<CitationArchive>{
  const bundle=parseCitationBundle(value,traceId), contexts=new Map(bundle.contexts.map(context=>[context.snapshotId,context]));
  for(const context of contexts.values()) await saveCitationSnapshot(context);
  const records:CitationArchive={};
  for(const [key,record] of Object.entries(bundle.records)){
    const context=contexts.get(record.context.snapshotId);
    records[key]={...record,context:context?stripCitationBodies(context):record.context,persistence:context?"saved":"error",error:context?undefined:"仅导入索引，原材料需重新取回并核对。"};
  }
  return records;
}
