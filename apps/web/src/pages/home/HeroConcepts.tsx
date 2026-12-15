import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  animate,
  motion,
  useMotionValue,
  useTransform,
} from "motion/react";
import { ArrowUpRight, Pause, Play, RotateCcw } from "lucide-react";
import { chapters, type Chapter } from "../../domain/curriculum";
import {
  usePlaybackVisibility,
  useReducedMotionPreference,
} from "../../components/usePlaybackVisibility";

const chapterNumber = (chapter: Chapter) =>
  String(chapter.number).padStart(2, "0");
const chapterStatus = (chapter: Chapter) =>
  chapter.status === "planned"
    ? "章节待补充"
    : chapter.status === "intro"
      ? "已有基础内容"
      : "可阅读";
const spring = { type: "spring" as const, stiffness: 210, damping: 27 };

export function HeroConcepts({
  go,
}: {
  go: (path: string) => void;
}) {
  const surface = useRef<HTMLDivElement>(null),
    visible = usePlaybackVisibility(surface),
    reduced = useReducedMotionPreference();
  const [index, setIndex] = useState(0),
    [manual, setManual] = useState(false),
    [paused, setPaused] = useState(false),
    [focus, setFocus] = useState(false),
    [replay, setReplay] = useState(0);
  const playing = visible && !reduced && !manual && !paused && !focus,
    chapter = chapters[index];
  function select(value: number) {
    setIndex(value);
    setManual(true);
  }
  function restart() {
    setIndex(0);
    setManual(false);
    setPaused(false);
    setReplay((n) => n + 1);
  }
  function open() {
    if (chapter.href) {
      try {
        localStorage.setItem("agent-tuning-last-chapter", chapter.id);
      } catch {
        /* 隐私模式不记忆，仅本次跳转 */
      }
      go(chapter.href);
      return;
    }
    const item = document.querySelector<HTMLElement>(
      `#chapters [data-chapter="${chapter.id}"]`,
    );
    item?.scrollIntoView({
      behavior: reduced ? "instant" : "smooth",
      block: "center",
    });
    if (item) {
      item.tabIndex = -1;
      item.focus({ preventScroll: true });
    }
  }
  return (
    <section
      className="hero-concepts hc-map"
      ref={surface}
      data-concept="map"
      aria-label="全书章节地图"
    >
      <div
        className="hc-art"
        onFocusCapture={() => setFocus(true)}
        onBlurCapture={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
        }}
      >
        <ChapterMap
          index={index}
          select={select}
          replay={replay}
          reduced={reduced}
          playing={playing}
          manual={manual}
          advance={setIndex}
        />
      </div>
      <div className="hc-map-footer" aria-live={manual ? "polite" : "off"}>
        <span
          className="hc-map-chapter-number"
          aria-label={`第${chapter.number}章`}
        >
          {chapterNumber(chapter)}
        </span>
        <div className="hc-map-chapter-copy">
          <div className="hc-map-chapter-heading">
            <h2>{chapter.title}</h2>
            <span>{chapterStatus(chapter)}</span>
          </div>
          <p>{chapter.description}</p>
        </div>
        <button
          className="hc-map-read"
          onClick={open}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
        >
          {chapter.href ? "阅读本章" : "查看章节规划"}
          <ArrowUpRight size={15} />
        </button>
        <div className="hc-map-playback">
          {!reduced && (
            <span>{paused || manual || focus ? "已暂停" : "自动导览"}</span>
          )}
          <button onClick={restart} aria-label="重新演示" title="重新演示">
            <RotateCcw size={15} />
          </button>
          {!reduced && (
            <button
              aria-label={paused || manual ? "播放自动演示" : "暂停自动演示"}
              title={paused || manual ? "播放自动演示" : "暂停自动演示"}
              onClick={() => {
                if (paused || manual) {
                  setPaused(false);
                  setManual(false);
                } else setPaused(true);
              }}
            >
              {paused || manual ? <Play size={15} /> : <Pause size={15} />}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

const mapPoints = [
  { x: 93, y: 316 },
  { x: 128, y: 219 },
  { x: 280, y: 96 },
  { x: 458, y: 129 },
  { x: 540, y: 253 },
  { x: 475, y: 300 },
  { x: 384, y: 337 },
  { x: 219, y: 360 },
];
const compactPoints = [
  { x: 64, y: 350 },
  { x: 70, y: 220 },
  { x: 80, y: 70 },
  { x: 246, y: 90 },
  { x: 265, y: 225 },
  { x: 257, y: 294 },
  { x: 242, y: 360 },
  { x: 152, y: 430 },
];
const route =
  "M93 316C54 278 64 246 128 219S210 74 280 96S408 76 458 129S581 203 540 253S500 295 475 300S455 315 384 337S278 401 219 360";
const compactRoute =
  "M64 350C24 301 36 255 70 220S28 105 80 70S192 36 246 90S309 170 265 225S230 270 257 294S293 322 242 360S211 453 152 430";
function ChapterMap({
  index,
  select,
  replay,
  reduced,
  playing,
  manual,
  advance,
}: {
  index: number;
  select: (i: number) => void;
  replay: number;
  reduced: boolean;
  playing: boolean;
  manual: boolean;
  advance: (index: number) => void;
}) {
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 600px)").matches,
    ),
    plane = useRef<HTMLDivElement>(null),
    basePath = useRef<SVGPathElement>(null);
  const [fractions, setFractions] = useState([
    0, 0.12, 0.26, 0.4, 0.54, 0.68, 0.84, 1,
  ]);
  const progress = useMotionValue(0);
  const travelerX = useTransform(progress, (value) => {
    const element = basePath.current;
    return element
      ? element.getPointAtLength(element.getTotalLength() * value).x
      : 0;
  });
  const travelerY = useTransform(progress, (value) => {
    const element = basePath.current;
    return element
      ? element.getPointAtLength(element.getTotalLength() * value).y
      : 0;
  });
  useEffect(() => {
    const media = window.matchMedia("(max-width: 600px)");
    const changed = () => setCompact(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  const points = compact ? compactPoints : mapPoints,
    path = compact ? compactRoute : route;
  // Keep the whole journey inside the folded paper, including full-size captions.
  // SVG linework and HTML controls must share this transform to stay connected.
  const inset = compact
    ? { x: 44.2, y: 50, scaleX: 0.74, scaleY: 0.8 }
    : { x: 45.5, y: 37.8, scaleX: 0.86, scaleY: 0.82 };
  useEffect(() => {
    const element = basePath.current;
    if (!element) return;
    const length = element.getTotalLength();
    const position = element.getPointAtLength(length * progress.get());
    travelerX.set(position.x);
    travelerY.set(position.y);
    setFractions(
      points.map((target) => {
        let nearest = 0,
          distance = Infinity;
        for (let n = 0; n <= 480; n++) {
          const point = element.getPointAtLength((length * n) / 480);
          const d = (point.x - target.x) ** 2 + (point.y - target.y) ** 2;
          if (d < distance) {
            distance = d;
            nearest = n / 480;
          }
        }
        return nearest;
      }),
    );
  }, [compact, progress, travelerX, travelerY]);
  useEffect(() => {
    progress.set(0);
  }, [replay, progress]);
  useEffect(() => {
    if (!manual && !reduced) return;
    const control = animate(progress, fractions[index], {
      duration: reduced ? 0 : 0.55,
      ease: "easeOut",
    });
    return () => control.stop();
  }, [manual, reduced, index, fractions, progress]);
  useEffect(() => {
    if (!playing) return;
    let frame = 0,
      previous: number | undefined,
      atEnd = 0,
      activeChapter = -1;
    const tick = (time: number) => {
      const elapsed =
        previous === undefined ? 0 : Math.min(time - previous, 64);
      previous = time;
      let value = progress.get();
      if (value >= 1) {
        atEnd += elapsed;
        if (atEnd >= 1000) {
          value = 0;
          atEnd = 0;
        }
      } else value = Math.min(1, value + elapsed / 28000);
      progress.set(value);
      let active = 0;
      fractions.forEach((fraction, i) => {
        if (value >= fraction) active = i;
      });
      if (active !== activeChapter) {
        advance(active);
        activeChapter = active;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, fractions, progress, advance]);
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (reduced || event.pointerType !== "mouse") return;
    const r = event.currentTarget.getBoundingClientRect();
    plane.current?.style.setProperty(
      "--map-ry",
      ((event.clientX - r.left) / r.width) * 8 - 4 + "deg",
    );
    plane.current?.style.setProperty(
      "--map-rx",
      -((event.clientY - r.top) / r.height) * 6 + 3 + "deg",
    );
  }
  return (
    <div
      className="hc-map-stage"
      onPointerMove={tilt}
      onPointerLeave={() => {
        plane.current?.style.setProperty("--map-rx", "0deg");
        plane.current?.style.setProperty("--map-ry", "0deg");
      }}
    >
      <div className="hc-map-plane" ref={plane}>
        <svg
          viewBox={compact ? "0 0 340 480" : "0 0 650 420"}
          preserveAspectRatio="none"
          fill="none"
          className="hc-map-drawing"
          aria-hidden="true"
        >
          <g
            transform={
              compact ? undefined : "translate(-19.5 -12.6) scale(1.06)"
            }
          >
            <polygon
              className="hc-map-shadow"
              points={
                compact
                  ? "21,105 164,40 320,105 326,395 172,480 24,395"
                  : "35,173 219,76 401,63 613,186 603,309 413,403 214,417 40,317"
              }
            />
            <polygon
              className="hc-map-paper"
              points={
                compact
                  ? "21,90 164,25 320,90 326,380 172,466 24,380"
                  : "35,158 219,61 401,48 613,171 603,294 413,388 214,402 40,302"
              }
            />
            <path
              className="hc-map-fold"
              d={
                compact
                  ? "M164 25V466M21 245L326 240"
                  : "M219 61L214 402M401 48L413 388M35 230L603 236"
              }
            />
            <polygon
              className="hc-map-face-left"
              points={
                compact
                  ? "21,90 164,25 164,466 24,380"
                  : "35,158 219,61 214,402 40,302"
              }
            />
            <polygon
              className="hc-map-face-right"
              points={
                compact
                  ? "164,25 320,90 326,380 164,466"
                  : "401,48 613,171 603,294 413,388"
              }
            />
            <path
              className="hc-map-contour"
              d={
                compact
                  ? "M40 125Q140 65 290 125M38 150Q150 88 291 150M43 176Q150 120 287 176M46 410Q170 454 295 402"
                  : "M75 176Q237 71 379 90Q452 100 563 177M75 197Q235 97 375 115Q459 124 564 196M75 218Q235 123 374 139Q459 149 564 216M106 312Q288 393 504 300M129 333Q290 406 476 329"
              }
            />
          </g>
          <g
            className="hc-map-journey"
            transform={`translate(${inset.x} ${inset.y}) scale(${inset.scaleX} ${inset.scaleY})`}
          >
            <path ref={basePath} d={path} className="hc-map-route" />
            <motion.path
              key={replay + "-" + compact}
              d={path}
              className="hc-map-progress"
              style={{ pathLength: progress }}
            />
            <motion.circle
              className="hc-map-traveler"
              cx={travelerX}
              cy={travelerY}
              r="5"
            />
          </g>
        </svg>
        {chapters.map((item, i) => (
          <motion.button
            key={item.id}
            className={`hc-map-stop ${index === i ? "is-current" : ""}`}
            style={{
              x: "-50%",
              left:
                ((points[i].x * inset.scaleX + inset.x) /
                  (compact ? 340 : 650)) *
                  100 +
                "%",
              top:
                ((points[i].y * inset.scaleY + inset.y) /
                  (compact ? 480 : 420)) *
                  100 +
                "%",
            }}
            animate={{ y: compact ? -12 : -14 }}
            transition={reduced ? { duration: 0 } : spring}
            onClick={() => select(i)}
            aria-label={"地图选择" + item.title}
            aria-pressed={index === i}
          >
            <span>{chapterNumber(item)}</span>
            <strong>{item.title}</strong>
          </motion.button>
        ))}
      </div>
    </div>
  );
}
