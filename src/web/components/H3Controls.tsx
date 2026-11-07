import type { NodeData } from '../../contracts/workspace.js';
import { H3_DEFAULTS, generationDefaults } from '../../contracts/generation.js';
import { Select, SelectOption } from './Select.js';
import { NumberInput } from './Inputs.js';

type Plan = Extract<NodeData, { kind: 'plan' }>;
/** Both canvas and side panel edit the same explicit H3 fields. */
export function H3Controls({
  plan,
  onChange,
  disabled,
  compact = false,
}: {
  plan: Plan;
  onChange: (patch: Partial<Plan>) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const g = plan.generation ?? generationDefaults('h3'),
    h = g.hosted ?? H3_DEFAULTS;
  const configure = (patch: Partial<typeof h>) =>
    onChange({ generation: { ...g, hosted: { ...h, ...patch } } });
  return (
    <div className={compact ? 'node-quick-parameters nodrag nopan nowheel' : 'h3-parameters'}>
      <label className={compact ? undefined : 'studio-field'}>
        <span>工作流</span>
        <Select value="h3" disabled onChange={() => {}} aria-label="生成模型">
          <SelectOption value="h3">H3 多图多音频</SelectOption>
        </Select>
      </label>
      <label className={compact ? undefined : 'studio-field'}>
        <span>片长</span>
        <Select
          disabled={disabled}
          aria-label="生成片长"
          value={plan.duration ?? ''}
          onChange={(e) => onChange({ duration: e.target.value ? Number(e.target.value) : null })}
        >
          <SelectOption value="">按动作选择</SelectOption>
          {Array.from({ length: 15 }, (_, i) => (
            <SelectOption key={i + 1} value={i + 1}>
              {i + 1} 秒
            </SelectOption>
          ))}
        </Select>
      </label>
      <label className={compact ? undefined : 'studio-field'}>
        <span>画幅</span>
        <Select
          disabled={disabled}
          aria-label="生成画幅"
          value={plan.aspectRatio}
          onChange={(e) => {
            const ratio = e.target.value as '16:9' | '9:16';
            onChange({
              aspectRatio: ratio,
              generation: {
                ...g,
                hosted: {
                  ...h,
                  resolution: `${h.resolution.startsWith('480') ? '480p' : '768p'}${ratio === '16:9' ? '横' : '竖'}`,
                },
              },
            });
          }}
        >
          <SelectOption value="16:9">16:9</SelectOption>
          <SelectOption value="9:16">9:16</SelectOption>
        </Select>
      </label>
      <label className={compact ? undefined : 'studio-field'}>
        <span>清晰度</span>
        <Select
          disabled={disabled}
          aria-label="生成清晰度"
          value={h.resolution.slice(0, 4)}
          onChange={(e) =>
            configure({
              resolution: `${e.target.value === '480p' ? '480p' : '768p'}${plan.aspectRatio === '9:16' ? '竖' : '横'}`,
            })
          }
        >
          <SelectOption value="480p">480p</SelectOption>
          <SelectOption value="768p">768p</SelectOption>
        </Select>
      </label>
      {!compact && (
        <>
          <label className={compact ? undefined : 'studio-field'}>
            <span>节奏</span>
            <Select
              disabled={disabled}
              aria-label="生成节奏"
              value={g.tempo}
              onChange={(e) =>
                onChange({
                  generation: { ...g, hosted: h, tempo: e.target.value as typeof g.tempo },
                })
              }
            >
              <SelectOption value="1.5x">默认 1.5×</SelectOption>
              <SelectOption value="as-written">按提示原有要求</SelectOption>
            </Select>
          </label>
          <label className={compact ? undefined : 'studio-field'}>
            <span>随机种子</span>
            <NumberInput
              aria-label="随机种子"
              disabled={disabled}
              min={0}
              max={999999999999999}
              step={1}
              value={h.seed ?? ''}
              placeholder="随机"
              onChange={(e) =>
                configure({ seed: e.target.value === '' ? null : Number(e.target.value) })
              }
            />
          </label>
        </>
      )}
    </div>
  );
}
