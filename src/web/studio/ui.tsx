import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, ArrowLeft, LoaderCircle, X } from 'lucide-react';
import { Modal } from '../components/Modal.js';

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  const id = useId();
  const control = isValidElement<{
    id?: string;
    'aria-labelledby'?: string;
    'aria-label'?: string;
  }>(children)
    ? cloneElement(children, {
        id: children.props.id ?? id,
        'aria-labelledby':
          children.props['aria-labelledby'] ??
          (children.props['aria-label'] ? undefined : `${id}-label`),
      })
    : children;
  return (
    <label
      className="studio-field"
      htmlFor={isValidElement<{ id?: string }>(control) ? control.props.id : undefined}
    >
      <span id={`${id}-label`}>{label}</span>
      {control}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="studio-empty">
      <div className="empty-orbit" />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function ErrorMessage({ message }: { message: string }) {
  return message ? (
    <div className="studio-error" role="alert">
      <AlertCircle size={15} />
      <span>{message}</span>
    </div>
  ) : null;
}
export function Busy({ text = '正在读取…' }: { text?: string }) {
  return (
    <div className="studio-loading">
      <LoaderCircle className="spin" size={17} />
      {text}
    </div>
  );
}
export function Drawer({
  title,
  eyebrow,
  children,
  onClose,
  dirty = false,
}: {
  title: string;
  eyebrow?: string;
  children: ReactNode;
  onClose: () => void;
  dirty?: boolean;
}) {
  const reduced = useReducedMotion(),
    ref = useRef<HTMLElement>(null),
    [discard, setDiscard] = useState(false),
    [narrow, setNarrow] = useState(() => matchMedia('(max-width:760px)').matches),
    close = () => (dirty ? setDiscard(true) : onClose()),
    callback = useRef(close);
  callback.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const media = matchMedia('(max-width:760px)');
    const focusPanel = () => {
      if (media.matches) ref.current?.querySelector<HTMLButtonElement>('button')?.focus();
    };
    const frame = requestAnimationFrame(focusPanel);
    const changed = () => {
      setNarrow(media.matches);
      focusPanel();
    };
    media.addEventListener('change', changed);
    const key = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || document.fullscreenElement) return;
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        callback.current();
      }
      if (e.key === 'Tab' && matchMedia('(max-width:760px)').matches) {
        const fields = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]',
          ) ?? [],
        ).filter((e) => e.getClientRects().length);
        const first = fields[0],
          last = fields.at(-1);
        if (!ref.current?.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first)?.focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      cancelAnimationFrame(frame);
      media.removeEventListener('change', changed);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <>
      <button className="drawer-backdrop" aria-label="关闭面板遮罩" onClick={close} />
      <motion.aside
        ref={ref}
        className="studio-drawer"
        aria-label={title}
        role="dialog"
        aria-modal={narrow || undefined}
        initial={{ opacity: 0, x: reduced ? 0 : 24 }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: reduced ? 0 : 24 }}
        transition={{ duration: reduced ? 0 : 0.2 }}
      >
        <header className="drawer-heading">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2>{title}</h2>
          </div>
          <button className="icon-button" aria-label={`关闭${title}`} onClick={close}>
            <X size={19} />
          </button>
        </header>
        {discard && (
          <div className="discard-bar">
            <span>有尚未保存的修改</span>
            <button onClick={() => setDiscard(false)}>继续编辑</button>
            <button className="danger-text" onClick={onClose}>
              放弃并关闭
            </button>
          </div>
        )}
        <div className="drawer-body">{children}</div>
      </motion.aside>
    </>
  );
}
export function FormDialog({
  title,
  dirty,
  onClose,
  children,
  wide = false,
  busy = false,
}: {
  title: string;
  dirty: boolean;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const [discard, setDiscard] = useState(false);
  return (
    <Modal
      title={title}
      wide={wide}
      onClose={() => {
        if (!busy) {
          if (dirty) setDiscard(true);
          else onClose();
        }
      }}
    >
      {discard ? (
        <div className="discard-dialog">
          <h3>保留尚未保存的修改？</h3>
          <p>关闭后将放弃当前表单中的修改。</p>
          <button className="secondary" onClick={() => setDiscard(false)}>
            <ArrowLeft size={14} />
            继续编辑
          </button>
          <button className="danger-text" onClick={onClose}>
            放弃并关闭
          </button>
        </div>
      ) : (
        <fieldset disabled={busy}>{children}</fieldset>
      )}
    </Modal>
  );
}
export function LoadMore({ show, onClick }: { show: boolean; onClick: () => void }) {
  return show ? (
    <button type="button" className="load-more secondary" onClick={onClick}>
      加载更多
    </button>
  ) : null;
}
