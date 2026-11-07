import {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Extension, Node, type Editor } from '@tiptap/core';
import {
  EditorContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
  type NodeViewProps,
} from '@tiptap/react';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import HardBreak from '@tiptap/extension-hard-break';
import { UndoRedo } from '@tiptap/extensions';
import { EditorState, Plugin } from '@tiptap/pm/state';
import { AtSign, Image, Music2 } from 'lucide-react';
import { materialMention } from '../../contracts/prompt.js';
import { promptDocument, promptText } from './prompt-document.js';

export type PromptMaterial = {
  id: string;
  title: string;
  mediaId?: string;
  index: number;
  kind?: 'asset' | 'audio';
};
export type PromptEditorHandle = { insert: (id: string) => void };
const Materials = createContext<PromptMaterial[]>([]);

function MentionView({ node }: NodeViewProps) {
  const material = useContext(Materials).find((r) => r.id === node.attrs.assetId);
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={`prompt-material ${material ? '' : 'is-missing'}`}
      data-material-id={node.attrs.assetId}
    >
      {material?.kind === 'audio' ? (
        <Music2 size={12} />
      ) : material?.mediaId ? (
        <img src={`/media/${material.mediaId}`} alt="" draggable={false} />
      ) : (
        <Image size={12} />
      )}
      <span>
        {material ? `${material.kind === 'audio' ? '音' : '图'}${material.index + 1}` : '未连接'}
      </span>
      <strong>{material?.title ?? node.attrs.label}</strong>
    </NodeViewWrapper>
  );
}
const Mention = Node.create({
  name: 'materialMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { assetId: { default: '' }, label: { default: '' }, token: { default: '' } };
  },
  // Pasted HTML is never trusted to create an input binding.
  parseHTML() {
    return [];
  },
  renderHTML({ node }) {
    return ['span', { 'data-material-id': node.attrs.assetId }, `@${node.attrs.label}`];
  },
  renderText({ node }) {
    return node.attrs.token;
  },
  addNodeView() {
    return ReactNodeViewRenderer(MentionView);
  },
});
const Limit = Extension.create({
  name: 'promptLimit',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        filterTransaction: (tr) => !tr.docChanged || promptText(tr.doc.toJSON()).length <= 20000,
      }),
    ];
  },
});
type Menu = { from: number; to: number; query: string; picker?: boolean };
type Props = {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  materials: PromptMaterial[];
  attachments?: ReactNode;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  placeholder?: string;
};

/** One plain-string contract, with atomic material chips and native IME/history handling. */
export const PromptEditor = forwardRef<PromptEditorHandle, Props>(
  function PromptEditor(props, ref) {
    const latest = useRef(props);
    latest.current = props;
    const host = useRef<HTMLDivElement>(null),
      popup = useRef<HTMLDivElement>(null);
    const [menu, setMenu] = useState<Menu>(),
      [active, setActive] = useState(0);
    const [position, setPosition] = useState({ left: 0, top: 0, width: 280, maxHeight: 260 });
    const id = useId();
    const rows = props.materials.filter((r) =>
      r.title.toLocaleLowerCase().includes(menu?.query.toLocaleLowerCase() ?? ''),
    );
    const control = useRef({ menu, rows, active });
    control.current = { menu, rows, active };
    function close() {
      control.current.menu = undefined;
      setMenu(undefined);
    }
    function updateMenu(ed: Editor, typing = false) {
      if (control.current.menu?.picker && !typing) return;
      const { selection } = ed.state;
      if (
        !selection.empty ||
        !ed.view.hasFocus() ||
        ed.view.composing ||
        !latest.current.materials.length
      )
        return close();
      const before = selection.$from.parent.textBetween(
        0,
        selection.$from.parentOffset,
        '\n',
        '\uFFFC',
      );
      const match = /@([^\s@\uFFFC]{0,40})$/.exec(before);
      if (!match) return close();
      const query = match[1]!,
        from = selection.from - query.length - 1;
      setMenu((old) =>
        old?.from === from && old.to === selection.from && old.query === query
          ? old
          : { from, to: selection.from, query },
      );
    }
    function insert(ed: Editor, material: PromptMaterial) {
      if (!ed.isEditable) return;
      const range = control.current.menu ?? ed.state.selection;
      close();
      ed.chain()
        .focus()
        .insertContentAt({ from: range.from, to: range.to }, [
          {
            type: 'materialMention',
            attrs: {
              assetId: material.id,
              label: material.title,
              token: materialMention(material.id, material.title, material.kind),
            },
          },
          { type: 'text', text: ' ' },
        ])
        .run();
    }
    const editor = useEditor({
      extensions: [Document, Paragraph, Text, HardBreak, UndoRedo, Mention, Limit],
      content: promptDocument(props.value),
      editable: !props.disabled,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: {
          role: 'textbox',
          'aria-multiline': 'true',
          class: 'prompt-content nodrag nopan nowheel',
        },
        handleDOMEvents: {
          compositionend: () => {
            requestAnimationFrame(() => {
              if (!editor.isDestroyed) updateMenu(editor);
            });
            return false;
          },
        },
        handleKeyDown: (_view, event) => {
          const current = control.current;
          if (!current.menu || event.isComposing) return false;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopPropagation();
            const next = current.rows.length
              ? (current.active + (event.key === 'ArrowDown' ? 1 : -1) + current.rows.length) %
                current.rows.length
              : 0;
            control.current.active = next;
            setActive(next);
            return true;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            const row = current.rows[current.active];
            if (row && editor) insert(editor, row);
            return true;
          }
          if (event.key === 'Tab') close();
          return false;
        },
        handlePaste: (view, event) => {
          const text = event.clipboardData?.getData('text/plain');
          if (text === undefined || !editor) return false;
          event.preventDefault();
          editor.commands.insertContentAt(view.state.selection, promptDocument(text).content ?? []);
          return true;
        },
        clipboardTextSerializer: (slice) => {
          const content = slice.content.toJSON() ?? [];
          return promptText({
            type: content.every((n: { type: string }) => n.type === 'paragraph')
              ? 'doc'
              : 'paragraph',
            content,
          });
        },
      },
      onUpdate: ({ editor: ed }) => {
        const value = promptText(ed.getJSON());
        updateMenu(ed, true);
        if (value !== latest.current.value) latest.current.onChange(value);
      },
      onSelectionUpdate: ({ editor: ed }) => updateMenu(ed),
      onBlur: () => {
        close();
        latest.current.onBlur?.();
      },
    });
    useImperativeHandle(
      ref,
      () => ({
        insert: (assetId) => {
          const material = latest.current.materials.find((r) => r.id === assetId);
          if (material) insert(editor, material);
        },
      }),
      [editor],
    );
    useEffect(() => {
      editor.setEditable(!props.disabled, false);
      if (props.disabled) close();
    }, [editor, props.disabled]);
    useEffect(() => {
      if (promptText(editor.getJSON()) === props.value) return;
      // An accepted external version starts a fresh history; old undo cannot overwrite it.
      editor.view.updateState(
        EditorState.create({
          schema: editor.schema,
          doc: editor.schema.nodeFromJSON(promptDocument(props.value)),
          plugins: editor.state.plugins,
        }),
      );
      close();
    }, [editor, props.value]);
    useEffect(() => {
      const element = editor.view.dom;
      element.id = props.id ?? `${id}-input`;
      element.setAttribute('aria-label', props['aria-label'] ?? '生成提示词');
      if (props['aria-labelledby'])
        element.setAttribute('aria-labelledby', props['aria-labelledby']);
      element.setAttribute('aria-disabled', String(!!props.disabled));
      element.setAttribute('aria-expanded', String(!!menu));
      if (menu) element.setAttribute('aria-controls', `${id}-materials`);
      else element.removeAttribute('aria-controls');
      if (menu && rows[active])
        element.setAttribute('aria-activedescendant', `${id}-material-${active}`);
      else element.removeAttribute('aria-activedescendant');
    }, [
      editor,
      id,
      menu,
      active,
      rows.length,
      props.id,
      props.disabled,
      props['aria-label'],
      props['aria-labelledby'],
    ]);
    useEffect(() => {
      setActive(0);
    }, [menu?.query, menu?.from]);
    useLayoutEffect(() => {
      if (!menu) return;
      function place() {
        const rect = editor.view.coordsAtPos(editor.state.selection.from);
        const width = Math.min(300, innerWidth - 24),
          below = innerHeight - rect.bottom - 12,
          above = rect.top - 12;
        const up = below < 220 && above > below;
        const maxHeight = Math.max(80, Math.min(260, up ? above : below));
        const height = Math.min(popup.current?.scrollHeight ?? maxHeight, maxHeight);
        setPosition({
          left: Math.max(12, Math.min(rect.left, innerWidth - width - 12)),
          top: up ? rect.top - height - 6 : rect.bottom + 6,
          width,
          maxHeight,
        });
      }
      place();
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
      return () => {
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
      };
    }, [editor, menu, rows.length]);
    useEffect(() => {
      if (!menu) return;
      const outside = (event: PointerEvent) => {
        if (
          !host.current?.contains(event.target as globalThis.Node) &&
          !popup.current?.contains(event.target as globalThis.Node)
        )
          close();
      };
      const escape = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault();
          event.stopImmediatePropagation();
          close();
        }
      };
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', escape, true);
      return () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', escape, true);
      };
    }, [!!menu]);
    useEffect(() => {
      popup.current?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest' });
    }, [active]);
    return (
      <Materials.Provider value={props.materials}>
        <div
          ref={host}
          className={`prompt-editor nodrag nopan nowheel ${props.className ?? ''}`}
          data-empty={!props.value}
          data-disabled={props.disabled || undefined}
        >
          {props.attachments}
          <div
            className="prompt-writing"
            data-placeholder={props.placeholder ?? '输入提示词，@ 引用素材'}
          >
            <EditorContent editor={editor} />
          </div>
          {!!props.materials.length && (
            <div className="prompt-editor-tools">
              <button
                type="button"
                disabled={props.disabled}
                aria-label="插入引用素材"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  editor.commands.focus();
                  const { from, to } = editor.state.selection;
                  setMenu({ from, to, query: '', picker: true });
                }}
              >
                <AtSign size={12} />
                引用素材
              </button>
            </div>
          )}
        </div>
        {menu &&
          !props.disabled &&
          createPortal(
            <div
              ref={popup}
              role="listbox"
              aria-label="引用素材"
              id={`${id}-materials`}
              className="prompt-material-menu"
              style={position}
              data-control-popup
              onMouseDown={(e) => e.preventDefault()}
            >
              {rows.map((row, i) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  id={`${id}-material-${i}`}
                  key={row.id}
                  data-active={i === active}
                  onPointerMove={() => setActive(i)}
                  onClick={() => insert(editor, row)}
                >
                  {row.kind === 'audio' ? (
                    <Music2 size={24} />
                  ) : row.mediaId ? (
                    <img src={`/media/${row.mediaId}`} alt="" />
                  ) : (
                    <Image size={24} />
                  )}
                  <span>
                    <strong>{row.title}</strong>
                    <small>
                      {row.kind === 'audio' ? '音频' : '图片'} {row.index + 1}
                    </small>
                  </span>
                </button>
              ))}
              {!rows.length && <p>没有匹配的引用素材</p>}
            </div>,
            host.current?.closest('dialog[open]') ?? document.body,
          )}
      </Materials.Provider>
    );
  },
);
