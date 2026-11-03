import test from 'node:test';
import assert from 'node:assert/strict';
import { watchActivity } from '../../src/web/client/activity.js';
import type { Output } from '../../src/contracts/api.js';

class Visibility extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  change(value: DocumentVisibilityState) {
    this.visibilityState = value;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}
const until = async (condition: () => boolean) => {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail('轮询状态未到达');
};

test('增量轮询不重叠；隐藏时释放请求，恢复沿用游标并忽略迟到结果', async () => {
  const visibility = new Visibility();
  const requests: {
    after: number;
    signal: AbortSignal;
    resolve: (events: Output<'activity_read'>) => void;
  }[] = [];
  const states: boolean[] = [];
  let updates = 0;
  const stop = watchActivity({
    read: (after, signal) => new Promise((resolve) => requests.push({ after, signal, resolve })),
    refresh: () => updates++,
    online: (v) => states.push(v),
    visibility,
    interval: 10,
  });
  try {
    await until(() => requests.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(requests.length, 1);
    const event: Output<'activity_read'>[number] = {
      sequence: 3,
      topic: 'record',
      id: '00000000-0000-4000-8000-000000000001',
      revision: 1,
      at: '2026-11-03T08:00:00.000Z',
    };
    requests[0]!.resolve([event]);
    await until(() => requests.length === 2);
    assert.equal(requests[1]!.after, 3);
    assert.equal(updates, 1);
    visibility.change('hidden');
    assert.equal(requests[1]!.signal.aborted, true);
    requests[1]!.resolve([{ ...event, sequence: 99 }]);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(requests.length, 2);
    assert.equal(updates, 1);
    visibility.change('visible');
    await until(() => requests.length === 3);
    assert.equal(requests[2]!.after, 3);
    requests[2]!.resolve([]);
    await until(() => updates === 2);
    stop();
    const count = requests.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(requests.length, count);
    assert.deepEqual(states, [true, true]);
  } finally {
    stop();
  }
});
