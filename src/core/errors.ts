import type { NodeRecord } from '../contracts/workspace.js';

export class DomainError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public current?: NodeRecord,
  ) {
    super(message);
  }
}
