import {
  createContext,
  forwardRef,
  useContext,
  useId,
  useRef,
  useState,
  type FormHTMLAttributes,
  type InputHTMLAttributes,
} from 'react';
import { ChevronDown, ChevronUp, Upload, AlertCircle } from 'lucide-react';

export const FormControlContext = createContext<(() => void) | undefined>(undefined);

export const Checkbox = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function Checkbox({ className = '', ...props }, ref) {
  return <input {...props} type="checkbox" ref={ref} className={`ui-checkbox ${className}`} />;
});

type NumberProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> & {
  onChange?: (event: { target: { value: string } }) => void;
};
export const NumberInput = forwardRef<HTMLInputElement, NumberProps>(function NumberInput(
  { className = '', onChange, ...props },
  ref,
) {
  const input = useRef<HTMLInputElement | null>(null);
  const clearError = useContext(FormControlContext);
  function step(direction: number) {
    const el = input.current;
    if (!el || el.matches(':disabled') || props.readOnly) return;
    const before = el.value;
    // The input owns min/max/step arithmetic, including fractional steps and their base.
    if (props.step === 'any') el.value = String((el.valueAsNumber || 0) + direction);
    else if (direction > 0) el.stepUp();
    else el.stepDown();
    if (el.value !== before) {
      onChange?.({ target: { value: el.value } });
      el.removeAttribute('data-form-invalid');
      clearError?.();
    }
    el.focus();
  }
  return (
    <span className="ui-number">
      <input
        {...props}
        className={className}
        type="number"
        ref={(el) => {
          input.current = el;
          if (typeof ref === 'function') ref(el);
          else if (ref) ref.current = el;
        }}
        onChange={onChange}
      />
      <span className="ui-number-steps">
        <button
          type="button"
          tabIndex={-1}
          disabled={props.disabled || props.readOnly}
          aria-label={`增加${props['aria-label'] ?? '数值'}`}
          onClick={() => step(1)}
        >
          <ChevronUp size={12} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={props.disabled || props.readOnly}
          aria-label={`减少${props['aria-label'] ?? '数值'}`}
          onClick={() => step(-1)}
        >
          <ChevronDown size={12} />
        </button>
      </span>
    </span>
  );
});

export const FileInput = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>
>(function FileInput({ hidden, ...props }, ref) {
  const input = useRef<HTMLInputElement | null>(null),
    id = useId();
  return (
    <>
      <input
        {...props}
        id={props.id ?? id}
        type="file"
        hidden
        ref={(el) => {
          input.current = el;
          if (typeof ref === 'function') ref(el);
          else if (ref) ref.current = el;
        }}
      />
      {!hidden && (
        <button
          type="button"
          className="secondary ui-file-button"
          disabled={props.disabled}
          aria-label={props['aria-label'] ?? '选择文件'}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            input.current?.click();
          }}
        >
          <Upload size={15} />
          选择文件
        </button>
      )}
    </>
  );
});

/** Keep browser constraint semantics, but render validation with the application's UI. */
export function Form({ children, onSubmit, ...props }: FormHTMLAttributes<HTMLFormElement>) {
  const [error, setError] = useState('');
  return (
    <form
      {...props}
      noValidate
      onSubmit={(e) => {
        const form = e.currentTarget;
        form
          .querySelectorAll('[data-form-invalid]')
          .forEach((el) => el.removeAttribute('data-form-invalid'));
        const invalid = Array.from(
          form.querySelectorAll<HTMLInputElement | HTMLButtonElement>(
            'input,textarea,button[data-select-required]',
          ),
        ).find(
          (el) =>
            !el.matches(':disabled') &&
            (el.hasAttribute('data-select-required')
              ? !el.getAttribute('data-select-value')
              : !el.validity.valid),
        );
        if (invalid) {
          e.preventDefault();
          invalid.setAttribute('data-form-invalid', 'true');
          invalid.focus();
          const label =
            invalid.getAttribute('aria-label') ??
            invalid.closest('label')?.querySelector('span')?.textContent ??
            '此项';
          setError(
            invalid instanceof HTMLInputElement && invalid.validity.rangeUnderflow
              ? `${label}不能小于 ${invalid.min}`
              : invalid instanceof HTMLInputElement && invalid.validity.rangeOverflow
                ? `${label}不能大于 ${invalid.max}`
                : invalid instanceof HTMLInputElement && invalid.validity.stepMismatch
                  ? `${label}请按步长 ${invalid.step || 1} 填写`
                  : `请填写或选择有效的${label}`,
          );
          return;
        }
        setError('');
        onSubmit?.(e);
      }}
      onInput={(e) => {
        setError('');
        (e.target as HTMLElement).removeAttribute('data-form-invalid');
        props.onInput?.(e);
      }}
    >
      <FormControlContext.Provider value={() => setError('')}>
        {children}
      </FormControlContext.Provider>
      {error && (
        <div className="studio-error" role="alert">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}
    </form>
  );
}
