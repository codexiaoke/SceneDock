import { createContext, useContext } from 'react';
import type {
  AdoptionRecord,
  MediaRecord,
  NodeData,
  NodeRecord,
  SnapshotRecord,
} from '../../contracts/workspace.js';
import type { TaskBrief } from '../studio/state.js';

export interface CanvasActions {
  snapshot: SnapshotRecord;
  media: Map<string, MediaRecord>;
  activePlanTasks: ReadonlyMap<string, TaskBrief>;
  latestPlanCandidates: ReadonlyMap<string, NodeRecord>;
  openTask: (id: string) => void;
  save: (node: NodeRecord, content: NodeData, revision: number) => Promise<NodeRecord>;
  dirty: (id: string, value: boolean) => void;
  fork: (node: NodeRecord) => Promise<void>;
  remove: (node: NodeRecord) => Promise<void>;
  history: (node: NodeRecord) => void;
  produce: (node: NodeRecord) => void;
  prepare: (node: NodeRecord) => Promise<void>;
  presets: (node: NodeRecord) => Promise<void>;
  showReferences: (node: NodeRecord) => Promise<void>;
  review: (node: NodeRecord) => void;
  adopt: (node: NodeRecord) => Promise<void>;
  adoption: (node: NodeRecord) => AdoptionRecord | undefined;
  toast: (message: string) => void;
}
export const Actions = createContext<CanvasActions | null>(null);
export function useActions() {
  const value = useContext(Actions);
  if (!value) throw new Error('画布上下文未连接。');
  return value;
}
