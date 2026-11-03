import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

/** One delegated tooltip layer also covers controls inside portals and canvas nodes. */
export function TooltipLayer() {
  const [tooltip, setTooltip] = useState<{
    text: string;
    left: number;
    top: number;
    host: Element;
  } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      clearTimeout(timer);
      setTooltip(null);
    };
    const leave = (e: Event) => {
      const target = (e.target as Element)?.closest('[data-tooltip]');
      if (!target?.contains((e as MouseEvent).relatedTarget as Node | null)) hide();
    };
    const show = (e: Event) => {
      const target = (e.target as Element)?.closest<HTMLElement>('[data-tooltip]');
      if (!target || target.contains((e as MouseEvent).relatedTarget as Node | null)) return;
      hide();
      timer = setTimeout(() => {
        if (!target.isConnected || target.matches(':disabled')) return;
        const rect = target.getBoundingClientRect();
        setTooltip({
          text: target.dataset.tooltip ?? '',
          left: Math.max(120, Math.min(innerWidth - 120, rect.left + rect.width / 2)),
          top: rect.top > 56 ? rect.top - 9 : rect.bottom + 38,
          host:
            (document.fullscreenElement?.contains(target)
              ? document.fullscreenElement
              : target.closest('dialog[open]')) ?? document.body,
        });
      }, 400);
    };
    document.addEventListener('pointerover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('pointerout', leave);
    document.addEventListener('focusout', leave);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', hide);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('pointerout', leave);
      document.removeEventListener('focusout', leave);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', hide);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, []);
  return tooltip
    ? createPortal(
        <div role="tooltip" className="ui-tooltip" style={{ left: tooltip.left, top: tooltip.top }}>
          {tooltip.text}
        </div>,
        tooltip.host,
      )
    : null;
}
