import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";
import { objects, objectById } from "../../domain/data";
import { Button, Modal } from "../../components/ui";
import {
  usePlaybackVisibility,
  useReducedMotionPreference,
} from "../../components/usePlaybackVisibility";
import { stages, supportRelations, toneOf } from "./object-map-data";
import { ObjectMap } from "./ObjectMapDiagram";

export function MapSection({
  selected,
  setSelected,
  onLearn,
}: {
  selected: string;
  setSelected: (s: string) => void;
  onLearn: (s: string) => void;
}) {
  const reduced = useReducedMotionPreference();
  const [playing, setPlaying] = useState(
    () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [tick, setTick] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const visible = usePlaybackVisibility(root);
  const [popup, setPopup] = useState<{
    id: string;
    left: number;
    top: number;
    pinned: boolean;
  } | null>(null);
  const popupRef = useRef<HTMLElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stage = stages[tick];
  const inspected = popup ? objectById(popup.id) : null;
  const object = objectById(selected);
  const selectedRelation = supportRelations[selected];
  useEffect(() => {
    if (!playing || !visible) return;
    const timer = setInterval(
      () => setTick((t) => (t + 1) % stages.length),
      2800,
    );
    return () => clearInterval(timer);
  }, [playing, visible]);
  useEffect(() => {
    if (reduced) setPlaying(false);
  }, [reduced]);
  useEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      if (openTimer.current) clearTimeout(openTimer.current);
    },
    [],
  );
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (
        !popupRef.current?.contains(event.target as globalThis.Node) &&
        !(event.target as HTMLElement).closest(".react-flow__node")
      ) {
        cancelClose();
        setPopup(null);
      }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelClose();
        setPopup(null);
      }
    };
    const scroll = (event: Event) => {
      if (!popupRef.current?.contains(event.target as globalThis.Node)) {
        cancelClose();
        setPopup(current => current?.pinned ? current : null);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", scroll, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", scroll, true);
    };
  }, []);
  function cancelClose() {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    if (openTimer.current) clearTimeout(openTimer.current);
  }
  function select(id: string) {
    setSelected(id);
    setPlaying(false);
  }
  function inspect(id: string, rect: DOMRect, pinned: boolean) {
    cancelClose();
    const show = () =>
      setPopup((previous) => {
        if (previous?.pinned && !pinned) return previous;
        if (previous?.id === id)
          return pinned && !previous.pinned
            ? { ...previous, pinned: true }
            : previous;
        const width = Math.min(300, innerWidth - 32);
        const height = pinned ? 260 : 210;
        const rightFits = rect.right + 12 + width <= innerWidth - 16;
        const leftFits = rect.left - 12 - width >= 16;
        const left = Math.max(
          16,
          Math.min(
            rightFits
              ? rect.right + 12
              : leftFits
                ? rect.left - width - 12
                : rect.left,
            innerWidth - width - 16,
          ),
        );
        const desiredTop =
          rightFits || leftFits
            ? rect.top
            : rect.bottom + 12 + height < innerHeight
              ? rect.bottom + 12
              : rect.top - height - 12;
        const top = Math.max(
          72,
          Math.min(desiredTop, innerHeight - height - 16),
        );
        return { id, left, top, pinned };
      });
    if (pinned) {
      show();
      select(id);
    } else openTimer.current = setTimeout(show, 160);
  }
  function leave() {
    cancelClose();
    closeTimer.current = setTimeout(
      () => setPopup((p) => (p?.pinned ? p : null)),
      220,
    );
  }
  return (
    <div ref={root} className="map-experience outline-object-map">
      <div className="map-toolbar">
        <div className="map-legend">
          <span className="legend-violet">模型</span>
          <span className="legend-blue">Harness</span>
          <span className="legend-teal">环境</span>
          <span className="legend-amber">改进支撑</span>
        </div>
        <div className="map-play-controls">
          <button
            onClick={() => {
              setTick(0);
              setPlaying(!reduced);
              setPopup(null);
            }}
            aria-label="从头演示对象协作"
          >
            <RotateCcw size={14} />
          </button>
          <button
            onClick={() => {
              setPlaying(!playing);
              setPopup(null);
            }}
            className="map-play"
            disabled={!!reduced}
            aria-pressed={playing}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}{" "}
            {playing ? "暂停动画" : "继续动画"}
          </button>
        </div>
      </div>
      <div className="map-principles-layout">
        <div className="map-primary">
          <ObjectMap
            selected={selected}
            onSelect={select}
            moving={playing && visible && !reduced}
            actor={stage.id}
            onInspect={inspect}
            onLeave={leave}
            inspectorPinned={Boolean(popup?.pinned)}
          />
          <div className="map-stage-caption" aria-live="off">
            <strong>
              {playing
                ? stage.title
                : selectedRelation
                  ? object.name
                  : "查看对象关系"}
            </strong>
            <span>
              {playing
                ? stage.detail
                : selectedRelation
                  ? selected === "personalization"
                    ? "主要适配模型、Prompt与记忆；运行环境作为执行与验证条件。"
                    : selected === "collaboration"
                      ? "先分开优化模型与Harness，单侧遇到瓶颈后再评估联合调整。"
                      : "面向整套智能体系统验证效果，反馈与样本再回流到具体优化对象。"
                  : "点击下方改进支撑对象，可查看与上方对象的关联。"}
            </span>
          </div>
          <div className="map-bottom-tools">
            <details className="map-list">
              <summary>查看对象列表</summary>
              <div>
                {objects
                  .filter((o) => o.id !== "system")
                  .map((o) => (
                    <button
                      key={o.id}
                      onClick={(event) =>
                        inspect(
                          o.id,
                          event.currentTarget.getBoundingClientRect(),
                          true,
                        )
                      }
                      className={selected === o.id ? "selected" : ""}
                    >
                      {o.name}
                    </button>
                  ))}
              </div>
            </details>
            <Modal
              title="优化对象与关系"
              description="实线表示运行中的信息交接，虚线表示跨对象改进关联。"
              trigger={<button className="map-expand">展开地图</button>}
            >
              <div className="expanded-map">
                <ObjectMap selected={selected} onSelect={select} />
                <div className="expanded-map-caption">
                  <strong>{object.name}</strong>
                  <p>{object.definition}</p>
                  <p>{object.purpose}</p>
                  {selected === "model" ? <Button onClick={() => onLearn("model-selection")}>进入模型优化</Button> : <p className="expanded-map-status">章节内容待补充</p>}
                </div>
              </div>
            </Modal>
          </div>
        </div>
        <aside className="map-principles" aria-label="三条调优经验">
          <h3>三条调优经验</h3>
          <ol>
            <li>
              <span>01</span>
              <div>
                <strong>先检查输入和执行机制</strong>
                <p>先看信息与执行是否符合预期，再决定是否调整模型。</p>
              </div>
            </li>
            <li>
              <span>02</span>
              <div>
                <strong>一次尽量只改一个对象</strong>
                <p>保留对照，检查当前步骤和完整任务是否改善。</p>
              </div>
            </li>
            <li>
              <span>03</span>
              <div>
                <strong>先查清现有机制</strong>
                <p>确认已有机制如何工作，再考虑新增能力。</p>
              </div>
            </li>
          </ol>
          <p className="map-line-key">
            <span />
            运行信息交接
            <br />
            <span />
            跨对象改进关联
          </p>
        </aside>
      </div>
      {createPortal(
        popup && inspected ? (
          <aside
            ref={popupRef}
            key={popup.id}
            className={`object-popover object-inspector tone-${toneOf(popup.id)} ${popup.pinned ? "is-pinned" : "is-preview"}`}
            style={{ left: popup.left, top: popup.top }}
            role="dialog"
            aria-modal="false"
            aria-label={`${inspected.name}定义与作用`}
            onMouseEnter={cancelClose}
            onMouseLeave={leave}
          >
            <header>
              <h3>{inspected.name}</h3>
              {popup.pinned && (
                <button
                  className="icon-btn"
                  aria-label="关闭对象说明"
                  onClick={() => setPopup(null)}
                >
                  <X size={15} />
                </button>
              )}
            </header>
            <dl>
              <div>
                <dt>定义</dt>
                <dd>{inspected.definition}</dd>
              </div>
              <div>
                <dt>作用</dt>
                <dd>{inspected.purpose}</dd>
              </div>
            </dl>
            {popup.pinned && popup.id === "model" && (
              <button
                className="object-inspector-action"
                onClick={() => {
                  setPopup(null);
                  onLearn("model-selection");
                }}
              >
                进入模型优化
                <ChevronRight size={14} />
              </button>
            )}
            {popup.pinned && popup.id !== "model" && (
              <p className="object-inspector-status">章节内容待补充</p>
            )}
          </aside>
        ) : null,
        document.body,
      )}
    </div>
  );
}
