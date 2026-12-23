// 证据范围身份：区分单条原始 Trace 与整轮组合视图，绑定来源项目、整轮指纹与成员范围。
// 整轮与原始模式、不同项目或材料变化时，旧排查与旧缓存不得互相复用或覆盖。
import { sourceQuery } from "../api/realData";
import type { Investigation } from "./data";

export type EvidenceKind = "single" | "round";

export type EvidenceScope = {
  /** 来源查询串（数据源 + 项目），例如 source=live&project=f42e37d3 */
  sourceScope: string;
  kind: EvidenceKind;
  /** Trace 或整轮组合的内容指纹 */
  fingerprint: string;
};

export type ScopeDrift = "missing" | "source" | "kind" | "fingerprint";

type TraceScopeSource = {
  memberIds?: string[];
  source?: { fingerprint?: string };
};

/** 成员多于一条即为整轮组合视图，否则为原始单条。 */
export function evidenceKindOf(memberIds?: string[] | null): EvidenceKind {
  return (memberIds?.length ?? 0) > 1 ? "round" : "single";
}

/** 从 Trace 详情生成证据范围；缺少指纹时返回 null（无法判定范围）。 */
export function scopeOfTrace(
  trace: TraceScopeSource | null | undefined,
  sourceScope?: string,
): EvidenceScope | null {
  const fingerprint = trace?.source?.fingerprint;
  if (!fingerprint) return null;
  return {
    sourceScope:
      sourceScope ?? (typeof window !== "undefined" ? sourceQuery() : ""),
    kind: evidenceKindOf(trace?.memberIds),
    fingerprint,
  };
}

/**
 * 判断已有排查与当前 Trace 范围是否漂移：
 * - 整轮模式下旧记录缺少来源/范围字段 → missing（待复核，只读）
 * - 来源、模式或指纹不一致 → 对应原因
 * - 旧单条记录缺少范围字段时只比对已有指纹，保持原始模式可读
 */
export function scopeDrift(
  inv: Pick<Investigation, "sourceScope" | "evidenceKind" | "sourceFingerprint">,
  scope: EvidenceScope | null,
): ScopeDrift | null {
  if (!scope) return null;
  if (scope.kind === "round" && (!inv.sourceScope || !inv.evidenceKind)) {
    return "missing";
  }
  if (inv.sourceScope && inv.sourceScope !== scope.sourceScope) return "source";
  if (inv.evidenceKind && inv.evidenceKind !== scope.kind) return "kind";
  if (inv.sourceFingerprint && inv.sourceFingerprint !== scope.fingerprint) {
    return "fingerprint";
  }
  return null;
}

/** 复用已有排查必须范围三要素完全一致；旧记录缺少范围字段时不得自动复用。 */
export function scopeMatchesForReuse(
  inv: Pick<Investigation, "sourceScope" | "evidenceKind" | "sourceFingerprint">,
  scope: EvidenceScope,
): boolean {
  return (
    inv.sourceScope === scope.sourceScope &&
    inv.evidenceKind === scope.kind &&
    inv.sourceFingerprint === scope.fingerprint
  );
}

/** 待复核提示文案：按漂移原因区分，不自动写回或改绑。 */
export function scopeDriftNotice(drift: ScopeDrift): string {
  if (drift === "source") {
    return "当前数据源或项目与记录不一致，请人工复核。页面不会用其他来源的原文覆盖记录。";
  }
  if (drift === "kind") {
    return "当前单条或整轮视图与记录的证据范围不一致，请人工复核。页面保留原记录，不自动改绑。";
  }
  if (drift === "missing") {
    return "旧记录缺少必要的证据范围，请人工复核。页面不会直接写回或覆盖原记录。";
  }
  return "内容指纹与当前 Trace 不一致，请人工复核。页面不会用导入文件里的原文覆盖接口数据。";
}

/** 简单稳定的范围槽位哈希，用于把材料/问题范围隔离进本地缓存键。 */
function scopeSlot(scope: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < scope.length; index += 1) {
    hash ^= scope.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/** 在来源查询串后追加范围槽位，使不同模式/材料版本落入独立缓存键。 */
export function scopedDataScope(scope: string, base?: string): string {
  const prefix =
    base ?? (typeof window !== "undefined" ? sourceQuery() : "source=live");
  return `${prefix}#${scopeSlot(scope)}`;
}
