import { inputs, outputs, type Operation, type Input, type Output } from '../contracts/api.js';
export class SceneDockError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly current?: unknown,
  ) {
    super(message);
  }
}
/** 浏览器省略 token 使用同源 Cookie；CLI/客户端使用本机受控 bearer。 */
export class SceneDockClient {
  constructor(
    readonly baseUrl: string,
    readonly token?: string,
    readonly actor: 'browser' | 'cli' = 'browser',
  ) {}
  async call<K extends Operation>(
    name: K,
    input: Input<K>,
    signal?: AbortSignal,
  ): Promise<Output<K>> {
    const value = inputs[name].parse(input);
    const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/api/v1/${name}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-SceneDock-Actor': this.actor,
        ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
      },
      body: JSON.stringify(value),
      signal,
    });
    const body = await response.json();
    if (!response.ok)
      throw new SceneDockError(
        body.code ?? 'REQUEST_FAILED',
        body.message ?? '操作失败。',
        response.status,
        body.current,
      );
    return outputs[name].parse(body.result) as Output<K>;
  }
}
