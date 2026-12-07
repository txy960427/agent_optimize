import { ArrowDown, ArrowRight, BookOpen, History, ScanSearch } from "lucide-react";
import { guideHeroLead, guideHeroTitle } from "../../domain/guidePositioning";
import { chapters } from "../../domain/curriculum";
import { GuideAims, GuideCatalog, jumpToChapters } from "./GuideHomeSections";
import { HeroConcepts } from "./HeroConcepts";

// 回访快速通道：记住最近一次从首页打开的章节，下次直达，不必每次穿过地图。
const LAST_READ_KEY = "agent-tuning-last-chapter";
function readLastChapter() {
  try {
    const id = localStorage.getItem(LAST_READ_KEY);
    const chapter = chapters.find((item) => item.id === id && item.href);
    return chapter ? { title: chapter.title, href: chapter.href! } : null;
  } catch {
    return null; // 隐私模式下退化为无快速通道，不影响首访。
  }
}
function rememberChapter(id: string) {
  try {
    localStorage.setItem(LAST_READ_KEY, id);
  } catch {
    /* 本次会话不记忆即可 */
  }
}

export function HomeAtlas({go}: {go: (path: string) => void}) {
  const last = readLastChapter();
  return (
    <main id="main" tabIndex={-1} className="guide-home home-revision home-v3">
      <section className="atlas-hero" aria-label="指南介绍与内容导览">
        <div className="atlas-message">
          <h1>
            {guideHeroTitle[0]}
            <br />
            {guideHeroTitle[1]}
          </h1>
          <p>{guideHeroLead}</p>
          <div className="atlas-actions">
            <a className="atlas-primary" href="#/preface" onClick={() => rememberChapter("preface")}>
              <BookOpen size={18} />
              从前言开始
              <ArrowRight size={17} />
            </a>
            <a className="atlas-secondary" href="#/cases">
              <ScanSearch size={18} />
              开始排查
            </a>
          </div>
          <div className="atlas-quiet-links">
            <button className="atlas-catalog-jump" onClick={jumpToChapters}>
              浏览全书目录
              <ArrowDown size={15} />
            </button>
            {last && (
              <a className="atlas-resume" href={"#" + last.href} onClick={() => rememberChapter(chapters.find((item) => item.href === last.href)?.id ?? "preface")}>
                <History size={14} />
                继续上次阅读：{last.title}
              </a>
            )}
          </div>
        </div>
        <HeroConcepts go={go} />
      </section>
      <GuideAims />
      <GuideCatalog cards />
      <footer className="atlas-page-end">
        <BookOpen size={17} />
        <p>
          智能体调优技术指南<span>归因有依据，改进有方法，结果可验证。</span>
        </p>
        <a href="#/preface">
          从前言开始
          <ArrowRight size={14} />
        </a>
      </footer>
    </main>
  );
}
