import { outputs } from '../../contracts/workspace.js';
import type { Input, NodeRecord, Operation, Output } from '../../contracts/workspace.js';

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public current?: NodeRecord,
  ) {
    super(message);
  }
}
export async function call<K extends Operation>(name: K, input: Input<K>): Promise<Output<K>> {
  const response = await fetch(`/api/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const value = await response.json();
  if (!response.ok) throw new ApiError(value.code, value.message, value.current);
  return outputs[name].parse(value.result) as Output<K>;
}
export async function importFile(file: File) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/media/import', { method: 'POST', body: form });
  const value = await response.json();
  if (!response.ok) throw new ApiError(value.code, value.message);
  return value.result as import('../../contracts/workspace.js').MediaRecord;
}
