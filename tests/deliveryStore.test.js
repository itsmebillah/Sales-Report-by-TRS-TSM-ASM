import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DeliveryStore, DELIVERY_STATUS } from '../src/jobs/deliveryStore.js';

test('one failed write does not poison later delivery records', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sales-report-state-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // Point the store under a regular file so mkdir/write fails, then clear
  // the blocker: the next set() on the same store must succeed.
  const blocker = path.join(directory, 'blocker');
  await writeFile(blocker, 'not a directory');
  const store = new DeliveryStore(path.join(blocker, 'deliveries.json'));
  await assert.rejects(store.set('report-1', DELIVERY_STATUS.GENERATED));
  await rm(blocker);
  const record = await store.set('report-1', DELIVERY_STATUS.SENT, { messageId: 'wamid.1' });
  assert.equal(record.status, DELIVERY_STATUS.SENT);
  assert.equal(record.everSent, true);
  assert.equal((await store.get('report-1')).messageId, 'wamid.1');
});

test('concurrent sets are serialised without losing records', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sales-report-state-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new DeliveryStore(path.join(directory, 'deliveries.json'));
  await Promise.all([
    store.set('report-1', DELIVERY_STATUS.GENERATED),
    store.set('report-2', DELIVERY_STATUS.GENERATED),
    store.set('report-1', DELIVERY_STATUS.SENT)
  ]);
  assert.equal((await store.get('report-1')).status, DELIVERY_STATUS.SENT);
  assert.equal((await store.get('report-2')).status, DELIVERY_STATUS.GENERATED);
});

test('state file with an invalid shape fails closed instead of resetting', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sales-report-state-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = path.join(directory, 'deliveries.json');
  await writeFile(filePath, JSON.stringify({ version: 1, reports: [] }));
  const store = new DeliveryStore(filePath);
  await assert.rejects(store.get('report-1'), /invalid shape/);
  await assert.rejects(store.set('report-1', DELIVERY_STATUS.SENT), /invalid shape/);
});

test('caller details cannot rewrite the recorded history event', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'sales-report-state-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new DeliveryStore(path.join(directory, 'deliveries.json'));
  const record = await store.set('report-1', DELIVERY_STATUS.SENT, {
    status: DELIVERY_STATUS.FAILED,
    timestamp: '2000-01-01T00:00:00.000Z',
    everSent: false
  });
  assert.equal(record.status, DELIVERY_STATUS.SENT);
  assert.equal(record.everSent, true);
  assert.equal(record.history[0].status, DELIVERY_STATUS.SENT);
  assert.notEqual(record.history[0].timestamp, '2000-01-01T00:00:00.000Z');
  assert.equal(record.sentAt, record.history[0].timestamp);
});
