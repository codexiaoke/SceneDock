import { Children, isValidElement, useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
export function DisclosureTitle(_props: { children?: ReactNode }) {
  return null;
}
DisclosureTitle.displayName = 'SceneDock.DisclosureTitle';
export function Disclosure({
  children,
  className = '',
  open = false,
}: {
  children: ReactNode;
  className?: string;
  open?: boolean;
}) {
  const [expanded, setExpanded] = useState(open),
    id = useId();
  useEffect(() => setExpanded(open), [open]);
  const nodes = Children.toArray(children),
    title = nodes.find(
      (n) =>
        isValidElement(n) &&
        (n.type as typeof DisclosureTitle).displayName === DisclosureTitle.displayName,
    );
  return (
    <div className={`ui-disclosure ${className}`} data-open={expanded}>
      <button
        type="button"
        className="disclosure-trigger"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => setExpanded(!expanded)}
      >
        {isValidElement<{ children?: ReactNode }>(title) && title.props.children}
        <ChevronDown size={15} />
      </button>
      <div id={id} hidden={!expanded}>
        {nodes.filter((n) => n !== title)}
      </div>
    </div>
  );
}
