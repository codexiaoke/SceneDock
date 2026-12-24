import type { NodeRecord } from '../contracts/workspace.js';
import type { ProviderDiagnosticRecord } from '../contracts/production.js';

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
  constructor(
    readonly uncertain: boolean,
    readonly failureCode:
      | 'SUBMISSION_REJECTED'
      | 'PROVIDER_AUTH_FAILED'
      | 'PROVIDER_ACCESS_DENIED'
      | 'PROVIDER_BALANCE_LOW'
      | 'PROVIDER_PORTRAIT_REQUIRED'
      | 'COMFY_UPLOAD_FAILED'
      | 'PROVIDER_ENDPOINT_UNAVAILABLE' = 'SUBMISSION_REJECTED',
    readonly diagnostic?: ProviderDiagnosticRecord,
  ) {
    super(uncertain ? '提交结果未知，须先对账。' : '供应商拒绝提交。');
  }
}
export class ProviderPollError extends Error {
  constructor(readonly diagnostic: ProviderDiagnosticRecord) {
    super('供应商查询响应无法识别，保留任务编号继续查询。');
  }
}
