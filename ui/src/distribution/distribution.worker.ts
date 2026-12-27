import type { Job, Update } from './model';
import { runJob } from './runJob';

const send = (message: Update) => self.postMessage(message);
self.onmessage = ({ data }: MessageEvent<Job>) => {
  try {
    const result = runJob(data, attempted => send({ kind: 'progress', attempted }));
    send({ kind: 'done', result });
  } catch (e) { send({ kind: 'error', detail: e instanceof Error ? e.message : String(e) }); }
};
