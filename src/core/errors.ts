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
export class SubmitError extends Error {
  constructor(readonly uncertain: boolean) {
    super(uncertain ? '提交结果未知，须先对账。' : '供应商拒绝提交。');
  }
}
