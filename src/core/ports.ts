import type {
  AdoptionRecord,
  CanvasRecord,
  ChangeRecord,
  HistoryRecord,
  MediaRecord,
  NodeRecord,
  SelectionRecord,
} from '../contracts/workspace.js';

export interface WorkspaceStore {
  transaction<T>(work: () => T): T;
  canvases(): CanvasRecord[];
  canvas(id: string): CanvasRecord | undefined;
  saveCanvas(value: CanvasRecord): void;
  nodes(canvasId: string): NodeRecord[];
  node(id: string): NodeRecord | undefined;
  saveNode(value: NodeRecord): void;
  removeNode(id: string): void;
  saveVersion(value: HistoryRecord): void;
  history(nodeId: string, limit: number): HistoryRecord[];
  media(id: string): MediaRecord | undefined;
  mediaByHash(hash: string): MediaRecord | undefined;
  saveMedia(value: MediaRecord): void;
  selection(id: string): SelectionRecord | undefined;
  saveSelection(value: SelectionRecord): void;
  adoptions(canvasId: string): AdoptionRecord[];
  saveAdoption(value: AdoptionRecord): void;
  mutation(id: string): { hash: string; result: unknown } | undefined;
  saveMutation(id: string, hash: string, result: unknown): void;
  sequence(): number;
  appendChange(value: Omit<ChangeRecord, 'sequence'>): ChangeRecord;
  changes(canvasId: string, after: number): ChangeRecord[];
  backup(path: string): Promise<void>;
  close(): void;
}

export interface MediaFiles {
  import(bytes: Uint8Array, name: string): Promise<MediaRecord>;
  path(media: MediaRecord): string;
}
