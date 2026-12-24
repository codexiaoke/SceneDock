import {
  Children,
  Fragment,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaAttributes,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { FormControlContext } from './Inputs.js';

type Option = { value: string; label: string; disabled: boolean };
type OptionProps = { value?: string | number; disabled?: boolean; children?: ReactNode };
export function SelectOption(_props: OptionProps) {
  return null;
}
SelectOption.displayName = 'SceneDock.SelectOption';
function contentText(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? contentText(child.props.children)
        : String(child ?? ''),
    )
    .join('');
}
function optionsFrom(children: ReactNode): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    if (child.type === Fragment) return optionsFrom(child.props.children);
    if ((child.type as typeof SelectOption).displayName !== SelectOption.displayName) return [];
    const label = contentText(child.props.children).replace(/\s+/g, ' ').trim();
    return [{ value: String(child.props.value ?? label), label, disabled: !!child.props.disabled }];
  });
}
type Props = AriaAttributes & {
  children: ReactNode;
  value: string | number;
  id?: string;
  name?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  onChange: (event: { target: { value: string } }) => void;
};

/** A button/listbox pair; the menu stays in the modal's top layer when used in a dialog. */
export function Select({
  children,
  value,
  onChange,
  className = '',
  required,
  name,
  ...props
}: Props) {
  const id = useId(),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const clearError = useContext(FormControlContext);
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [active, setActive] = useState('');
  const [position, setPosition] = useState({ left: 0, top: 0, width: 0, maxHeight: 320 });
  const options = optionsFrom(children),
    selected = options.find((o) => o.value === String(value));
  const filtered = options.filter((o) =>
    o.label.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const enabled = filtered.filter((o) => !o.disabled),
    searchable = options.length > 8;
  const listId = `${id}-list`,
    current = filtered.findIndex((o) => o.value === active);
  function close(focus = false) {
    setOpen(false);
    if (focus) trigger.current?.focus();
  }
  function show(edge?: 'first' | 'last') {
    if (trigger.current?.matches(':disabled')) return;
    setQuery('');
    setActive(
      (edge ? undefined : !selected?.disabled && selected?.value) ||
        (edge === 'last'
          ? options.filter((o) => !o.disabled).at(-1)?.value
          : options.find((o) => !o.disabled)?.value) ||
        '',
    );
    setOpen(true);
  }
  function choose(option: Option) {
    if (option.disabled || trigger.current?.matches(':disabled')) return;
    onChange({ target: { value: option.value } });
    trigger.current?.removeAttribute('data-form-invalid');
    clearError?.();
    close(true);
  }
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const below = innerHeight - rect.bottom - 16,
        above = rect.top - 16;
      const up = below < 230 && above > below;
      const maxHeight = Math.max(90, Math.min(360, up ? above : below));
      const width = Math.min(Math.max(rect.width, 200), innerWidth - 24);
      const height = Math.min(menu.current?.scrollHeight ?? maxHeight, maxHeight);
      setPosition({
        left: Math.max(12, Math.min(rect.left, innerWidth - width - 12)),
        top: up ? rect.top - height - 6 : rect.bottom + 6,
        width,
        maxHeight,
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, query, children]);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>(searchable ? 'input' : '[role=listbox]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!trigger.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node))
        close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        close(true);
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, searchable]);
  useEffect(() => {
    if (open)
      menu.current?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);
  useEffect(() => {
    if (props.disabled) setOpen(false);
  }, [props.disabled]);
  const typeahead = useRef(''),
    typeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(typeTimer.current), []);
  return (
    <>
      <button
        {...props}
        type="button"
        ref={trigger}
        role="combobox"
        className={`ui-select ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-required={required || undefined}
        data-select-required={required || undefined}
        data-select-value={String(value)}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            e.preventDefault();
            show(e.key === 'End' ? 'last' : e.key === 'Home' ? 'first' : undefined);
          }
        }}
      >
        <span>{selected?.label ?? (String(value) ? '当前选项暂不可用' : '请选择')}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {open &&
        createPortal(
          <div
            ref={menu}
            className="ui-select-menu"
            style={position}
            data-control-popup
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                close(true);
                return;
              }
              if (e.nativeEvent.isComposing) return;
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                const i = enabled.findIndex((o) => o.value === active);
                const next =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? enabled.length - 1
                      : (i + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length;
                setActive(enabled[next]?.value ?? '');
              } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
                e.preventDefault();
                const option = enabled.find((o) => o.value === active);
                if (option) choose(option);
              } else if (
                !searchable &&
                e.key.length === 1 &&
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey
              ) {
                typeahead.current += e.key.toLocaleLowerCase();
                clearTimeout(typeTimer.current);
                typeTimer.current = setTimeout(() => {
                  typeahead.current = '';
                }, 650);
                const next = enabled.find((o) =>
                  o.label.toLocaleLowerCase().startsWith(typeahead.current),
                );
                if (next) setActive(next.value);
              }
            }}
          >
            {searchable && (
              <div className="ui-select-search">
                <Search size={14} />
                <input
                  aria-label="搜索选项"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={listId}
                  aria-activedescendant={current >= 0 ? `${id}-option-${current}` : undefined}
                  value={query}
                  placeholder="搜索选项…"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(
                      options.find(
                        (o) =>
                          !o.disabled &&
                          o.label.toLocaleLowerCase().includes(e.target.value.toLocaleLowerCase()),
                      )?.value ?? '',
                    );
                  }}
                />
              </div>
            )}
            <div
              id={listId}
              role="listbox"
              tabIndex={searchable ? undefined : -1}
              aria-label={
                props['aria-label'] ??
                trigger.current?.labels?.[0]?.querySelector('span')?.textContent?.trim() ??
                '可选项'
              }
              aria-activedescendant={
                !searchable && current >= 0 ? `${id}-option-${current}` : undefined
              }
            >
              {filtered.map((option, i) => (
                <button
                  key={option.value}
                  type="button"
                  tabIndex={-1}
                  id={`${id}-option-${i}`}
                  role="option"
                  aria-selected={option.value === String(value)}
                  disabled={option.disabled}
                  data-active={option.value === active}
                  onPointerMove={() => !option.disabled && setActive(option.value)}
                  onClick={() => choose(option)}
                >
                  <span>{option.label}</span>
                  {option.value === String(value) && <Check size={15} aria-hidden="true" />}
                </button>
              ))}
              {!filtered.length && <p className="ui-select-empty">没有匹配的选项</p>}
            </div>
          </div>,
          (document.fullscreenElement?.contains(trigger.current)
            ? document.fullscreenElement
            : trigger.current?.closest('dialog[open]')) ?? document.body,
        )}
    </>
  );
}
