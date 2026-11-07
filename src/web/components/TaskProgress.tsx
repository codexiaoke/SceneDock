import type { TaskRecord } from '../../contracts/production.js';
import { taskLabels, useStudio } from '../studio/state.js';

type ProgressTask = Pick<TaskRecord, 'state' | 'failure'>;

export function TaskProgress({ task, paused = false }: { task: ProgressTask; paused?: boolean }) {
  const { online } = useStudio();
  const complete = task.state === 'succeeded';
  const moving = ['queued', 'submitting', 'running', 'collecting'].includes(task.state);
  if (!complete && !moving) return null;
  const waiting = moving && (paused || !online || !!task.failure);
  return (
    <div
      className="task-progress"
      data-status={complete ? 'complete' : waiting ? 'paused' : 'moving'}
      role="progressbar"
      aria-label="任务进度"
      aria-valuenow={complete ? 100 : undefined}
      aria-valuetext={waiting ? `${taskLabels[task.state]}，等待状态更新` : taskLabels[task.state]}
    >
      <span />
    </div>
  );
}
