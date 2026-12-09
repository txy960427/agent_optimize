import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

export function promptTokens(text: string) {
  return text.split(/(\{\{[A-Za-z_][\w]*\}\})/g).map((part, index) =>
    /^\{\{/.test(part) ? (
      <span className="ai-code-token" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}
export type AssistCodeEditorHandle = {
  insert: (text: string) => void;
  focus: () => void;
};
export const AssistCodeEditor = forwardRef<
  AssistCodeEditorHandle,
  {
    value: string;
    label: string;
    path: string;
    onChange: (value: string) => void;
  }
>(function AssistCodeEditor({ value, label, path, onChange }, ref) {
  const input = useRef<HTMLTextAreaElement>(null);
  const [scroll, setScroll] = useState(0);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    const update = () => setWidth(el.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, []);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      insert(text) {
        const el = input.current;
        if (!el) return;
        const start = el.selectionStart,
          end = el.selectionEnd;
        onChange(value.slice(0, start) + text + value.slice(end));
        requestAnimationFrame(() => {
          el.focus();
          el.setSelectionRange(start + text.length, start + text.length);
        });
      },
    }),
    [value, onChange],
  );
  return (
    <div className="ai-code-editor">
      <div className="ai-code-backdrop" aria-hidden="true" style={{ width }}>
        <div
          className="ai-code-lines"
          style={{ transform: `translateY(-${scroll}px)` }}
        >
          {value.split("\n").map((line, index) => (
            <div className="ai-code-line" key={index}>
              <span className="ai-code-number">{index + 1}</span>
              {line ? promptTokens(line) : <br />}
            </div>
          ))}
        </div>
      </div>
      <textarea
        ref={input}
        aria-label={label}
        data-config-path={path}
        spellCheck={false}
        value={value}
        onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
});
