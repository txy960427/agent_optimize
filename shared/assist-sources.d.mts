export type SourceReference = { sourceId: string; quote: string | null; invalid?: boolean };
export type SourceEntry = {
  sourceId: string; parentId?: string; kind: string; role: string; title: string; text: string;
  origin: { traceId?: string; positionKey?: string; path?: string; project?: string; [key: string]: unknown };
  sourceFingerprint: string; contentHash: string; coverage: string;
};
export type ResolvedReference = SourceReference & { candidateIndex?: number; status: string; ranges: Array<{start:number;end:number}> };
export type CitationState = "ready" | "needs_review" | "pending" | "legacy";
export type CitationContext = {
  version: number; requestId: string; snapshotId: string; mode: string; state: CitationState;
  sources: SourceEntry[]; resolutions: ResolvedReference[]; groups: Array<{candidateIndex?:number;state:CitationState}>;
};
export type CitationIndex = Omit<CitationContext,"sources"> & { sources: Array<Omit<SourceEntry,"text">> };
export type SourceBundle = CitationContext & { nodeId:string; materials:Record<string,unknown>; issueBrief:string; criteriaText?:string };
export const CITATION_VERSION: number;
export const REFERENCE_MODES: string[];
export function sourceText(value:unknown):string;
export function sourceOrigin(item:unknown):Record<string,string>;
export function callFieldOrigins(item:unknown):Record<string,string>;
export function prepareSourceBundle(input?:Record<string,unknown>):SourceBundle;
export function bindSourcePrompt(prompt:{system:string;user:string},bundle:SourceBundle):{system:string;user:string};
export function parseSourceReferences(value:unknown):SourceReference[] | undefined;
export function matchSourceQuote(text:string,quote:string|null):{status:string;ranges:Array<{start:number;end:number}>};
export function resolveSourceReferences(result:unknown,bundle:SourceBundle):CitationContext;
export function canApplyCitations(context:CitationContext|CitationIndex|null|undefined,candidateIndex?:number):boolean;
export function stripCitationBodies(context:CitationContext):CitationIndex;
export function citationsForCandidate(context:CitationContext|undefined,candidateIndex:number):CitationContext|undefined;
export function mockSourceReferences(result:unknown,bundle:SourceBundle):unknown;
