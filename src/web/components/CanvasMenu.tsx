import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Item = {
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  hint?: string;
  onSelect: () => void;
};
export function CanvasMenu({
  x,
  y,
  items,
  onClose,
  restoreFocus,
}: {
  x: number;
  y: number;
  items: Item[];
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [position, setPosition] = useState({ left: x, top: y });
  const [index, setIndex] = useState(0);
  const enabled = items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0);
  const active = enabled.includes(index) ? index : enabled[0];
  const callbacks = useRef({ onClose, restoreFocus });
  callbacks.current = { onClose, restoreFocus };
  useLayoutEffect(() => {
    const place = () => {
      const rect = ref.current!.getBoundingClientRect();
      setPosition({
        left: Math.max(8, Math.min(x, innerWidth - rect.width - 8)),
        top: Math.max(8, Math.min(y, innerHeight - rect.height - 8)),
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(ref.current!);
    setIndex(0);
    ref.current?.focus({ preventScroll: true });
    return () => observer.disconnect();
  }, [x, y]);
  useEffect(() => {
    ref.current?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  useEffect(() => {
    const close = () => callbacks.current.onClose();
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const scroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
        callbacks.current.restoreFocus();
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', scroll, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', scroll, true);
    };
  }, []);
  function choose(i: number) {
    const item = items[i];
    if (item && !item.disabled) {
      onClose();
      item.onSelect();
    }
  }
  return createPortal(
    <div
      ref={ref}
      className="canvas-context-menu"
      role="menu"
      aria-label="添加画布节点"
      tabIndex={-1}
      style={position}
      aria-activedescendant={active == null ? undefined : `canvas-menu-item-${active}`}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          const i = enabled.indexOf(active ?? -1);
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? enabled.length - 1
                : (i + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
          setIndex(enabled[next] ?? 0);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (active != null) choose(active);
        } else if (e.key === 'Tab') {
          onClose();
          restoreFocus();
        }
      }}
    >
      <div className="canvas-menu-heading">添加到画布</div>
      {items.map((item, i) => (
        <button
          type="button"
          role="menuitem"
          key={item.label}
          id={`canvas-menu-item-${i}`}
          tabIndex={-1}
          disabled={item.disabled}
          data-active={i === active}
          onPointerMove={() => !item.disabled && setIndex(i)}
          onClick={() => choose(i)}
        >
          {item.icon}
          <span>
            {item.label}
            {item.hint && <small>{item.hint}</small>}
          </span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
