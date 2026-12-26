import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DELIVERY_STATUS = Object.freeze({
  GENERATED: 'GENERATED', DRY_RUN: 'DRY_RUN', QUEUED: 'QUEUED', SENDING: 'SENDING',
  CONFIRMATION_PENDING: 'CONFIRMATION_PENDING', SENT: 'SENT', FAILED: 'FAILED', SKIPPED: 'SKIPPED'
});

export function blocksAutomaticDelivery(record) {
  return Boolean(record && (
    record.everSent ||
    record.status === DELIVERY_STATUS.SENT ||
    record.status === DELIVERY_STATUS.SENDING ||
    record.status === DELIVERY_STATUS.CONFIRMATION_PENDING
  ));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export class DeliveryStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.queue = Promise.resolve();
  }

  async read() {
    let parsed;
    try { parsed = JSON.parse(await readFile(this.filePath, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return { version: 1, reports: {} }; throw error; }
    // Fail closed on a state file that parses but has the wrong shape:
    // silently treating it as empty would lose everSent markers and could
    // re-send reports that were already delivered.
    if (!isPlainObject(parsed) || parsed.version !== 1 || !isPlainObject(parsed.reports)) {
      throw new Error(`Delivery state file has an invalid shape: ${this.filePath}`);
    }
    return parsed;
  }

  async get(reportId) {
    return (await this.read()).reports[reportId] || null;
  }

  async set(reportId, status, details = {}) {
    // A failed write must reject for its own caller without poisoning the
    // queue: previously this.queue stayed rejected forever, so every later
    // set() failed with the first error even after the cause (disk full,
    // transient permission error) had cleared, and no delivery state was
    // recorded for the rest of the process.
    const task = this.queue.catch(() => {}).then(async () => {
      const state = await this.read();
      const previous = state.reports[reportId] || {};
      // status/timestamp come last so caller details cannot rewrite the
      // recorded history event into a different status or time.
      const event = { ...details, status, timestamp: new Date().toISOString() };
      state.reports[reportId] = {
        ...previous,
        ...details,
        reportId,
        status,
        everSent: previous.everSent || status === DELIVERY_STATUS.SENT,
        sentAt: status === DELIVERY_STATUS.SENT ? event.timestamp : previous.sentAt,
        history: [...(previous.history || []), event].slice(-50),
        updatedAt: event.timestamp
      };
      await mkdir(path.dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.${process.pid}.tmp`;
      await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      await rename(temporary, this.filePath);
      return state.reports[reportId];
    });
    this.queue = task.catch(() => {});
    return task;
  }
}
