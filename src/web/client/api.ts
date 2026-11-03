import { Media } from '../../contracts/workspace.js';
import { SceneDockClient, SceneDockError } from '../../client/client.js';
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
  try {
    return (await client.call(name, input)) as Output<K>;
  } catch (e) {
    if (e instanceof SceneDockError)
      throw new ApiError(e.code, e.message, e.current as NodeRecord | undefined);
    throw e;
  }
}
const client = new SceneDockClient('');
export async function importFile(file: File) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/media/import', { method: 'POST', body: form });
  const value = await response.json();
  if (!response.ok) throw new ApiError(value.code, value.message);
  return Media.parse(value.result);
}
