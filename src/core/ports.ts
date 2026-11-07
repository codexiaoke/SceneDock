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
  record(id: string, revision?: number): import('../contracts/studio.js').StudioRecord | undefined;
  records(): import('../contracts/studio.js').StudioRecord[];
  providerRecord(
    id: string,
  ): import('zod').infer<typeof import('../contracts/production.js').Provider> | undefined;
  transaction<T>(work: () => T): T;
  canvases(): CanvasRecord[];
  canvas(id: string): CanvasRecord | undefined;
  saveCanvas(value: CanvasRecord): void;
  nodes(canvasId: string): NodeRecord[];
  node(id: string): NodeRecord | undefined;
  saveNode(value: NodeRecord): void;
  removeNode(id: string): void;
  reviveNode(id: string): void;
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

export interface StudioStore extends WorkspaceStore {
  deleteCanvasData(canvasIds: string[], recordIds: string[], taskIds: string[]): number;
  deletedNode(id: string): NodeRecord | undefined;
  nodeVersion(id: string, revision: number): HistoryRecord | undefined;
  record(id: string, revision?: number): import('../contracts/studio.js').StudioRecord | undefined;
  records(): import('../contracts/studio.js').StudioRecord[];
  recordHistory(
    id: string,
    before: number,
    limit: number,
  ): import('../contracts/studio.js').StudioRecord[];
  saveRecord(record: import('../contracts/studio.js').StudioRecord): void;
  studioChanges(
    after: number,
    limit: number,
  ): import('zod').infer<typeof import('../contracts/studio.js').Event>[];
  activityRead(
    after: number,
    limit: number,
  ): import('zod').infer<typeof import('../contracts/studio.js').Activity>[];
  saveDeletion(value: import('zod').infer<typeof import('../contracts/studio.js').Deletion>): void;
  deletion(
    id: string,
  ): import('zod').infer<typeof import('../contracts/studio.js').Deletion> | undefined;
  deletions(): import('zod').infer<typeof import('../contracts/studio.js').Deletion>[];
  durable<T>(namespace: string, id: string): T | undefined;
  durableList<T>(namespace: string): T[];
  saveDurable(namespace: string, id: string, value: unknown): void;
}
export interface ArtifactRecord {
  id: string;
  name: string;
  mime: string;
  sha256: string;
  size: number;
  createdAt: string;
}
export interface MutationReceipt {
  id: string;
  digest: string;
}
export interface MediaEnginePort {
  waveform?(
    id: string,
    bins: number,
  ): Promise<{
    mediaId: string;
    sha256: string;
    duration: number;
    analyzedDuration: number;
    peaks: number[];
  }>;
  verified(id: string): Promise<MediaRecord>;
  read(id: string): Promise<Uint8Array>;
  inspect(
    id: string,
  ): Promise<import('zod').infer<typeof import('../contracts/production.js').Inspection>>;
  frame(id: string, at: number, receipt?: MutationReceipt): Promise<MediaRecord>;
  audio(
    id: string,
    start: number,
    duration: number,
    receipt?: MutationReceipt,
  ): Promise<MediaRecord>;
  render(
    sequence: import('../contracts/studio.js').RecordOf<'sequence'>,
    signal?: AbortSignal,
  ): Promise<{ media: MediaRecord; artifact: ArtifactRecord }>;
  artifactPath(id: string): string;
}
export interface ArchivePort {
  importArtifact(
    artifactId: string,
    receipt?: MutationReceipt,
  ): Promise<{ projectId: string; records: number; canvases: number; media: number }>;
  export(projectId: string, receipt?: MutationReceipt): Promise<ArtifactRecord>;
  import(
    bytes: Uint8Array,
  ): Promise<{ projectId: string; records: number; canvases: number; media: number }>;
}
export interface CredentialStore {
  read(): Promise<Record<string, string>>;
  set(id: string, value: string | null): Promise<void>;
}
export interface Connection {
  kind: 'autodl' | 'comfy' | 'autodl-comfy';
  baseUrl: string;
  token: string | null;
}
export type PollResult =
  | { state: 'running' }
  | {
      state: 'failed';
      code: string;
      diagnostic?: import('../contracts/production.js').ProviderDiagnosticRecord;
    }
  | {
      state: 'succeeded';
      output: { url: string } | { filename: string; subfolder: string; type: string };
    };
export interface ProviderClient {
  check?(
    connection: Connection,
    signal?: AbortSignal,
  ): Promise<{ modelCount: number; listedSeedanceModels: string[] }>;
  checkComfy?(
    connection: Connection,
    nodeTypes: string[],
    signal?: AbortSignal,
  ): Promise<{ running: number; pending: number; missingNodeTypes: string[] }>;
  submit(
    task: import('../contracts/production.js').TaskRecord,
    connection: Connection,
    images: { assetId: string; bytes: Uint8Array; mime: string }[],
    graph?: unknown,
    signal?: AbortSignal,
  ): Promise<string>;
  poll(
    task: import('../contracts/production.js').TaskRecord,
    connection: Connection,
    signal?: AbortSignal,
  ): Promise<PollResult>;
  collect(
    output: Extract<PollResult, { state: 'succeeded' }>['output'],
    connection: Connection,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  configure?(
    taskId: string,
    bindings: import('../contracts/studio.js').WorkflowBinding[],
    outputNode: string,
  ): void;
}
export interface CloudClient {
  list(
    token: string,
    page: number,
  ): Promise<{
    page: number;
    maxPage: number;
    instances: { id: string; name: string; status: string; region: string }[];
  }>;
  status(token: string, id: string, signal?: AbortSignal): Promise<string>;
  power(token: string, id: string, action: 'start' | 'stop', signal?: AbortSignal): Promise<void>;
}
