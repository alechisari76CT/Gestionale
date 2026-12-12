import assert from 'node:assert/strict';
import test from 'node:test';
import { countEventsByClient, prepareClientDeletion } from './clientEventLinks.js';

test('counts active, past, option and archived events by clientId', () => {
  const events = [
    { id: 'event-1', clientId: 'client-1' },
    { id: 'event-2', clientId: 'client-1', archived: true },
    { id: 'event-3', clientId: 'client-1', bookingType: 'option', date: '2020-01-01' },
    { id: 'event-4', clientId: 'client-2' },
    { id: 'event-5', clientName: 'Same Name' },
  ];
  const original = structuredClone(events);

  const counts = countEventsByClient(JSON.stringify(events));

  assert.equal(counts.get('client-1'), 3);
  assert.equal(counts.get('client-2'), 1);
  assert.equal(counts.get('same-name'), undefined);
  assert.deepEqual(events, original);
});

test('does not match events by client name', () => {
  const counts = countEventsByClient(JSON.stringify([
    { id: 'event-1', clientId: 'client-2', clientName: 'Mario Rossi' },
    { id: 'event-2', clientName: 'Mario Rossi' },
  ]));

  assert.equal(counts.get('client-1') || 0, 0);
  assert.equal(counts.get('client-2'), 1);
});

test('rejects invalid event data instead of treating it as zero events', () => {
  assert.throws(() => countEventsByClient('{invalid'), /eventi non sono leggibili/);
  assert.throws(() => countEventsByClient('{"clientId":"client-1"}'), /eventi non sono validi/);
});

test('blocks deletion when the raw event list contains a linked event', () => {
  const clients = [{ id: 'client-1', name: 'Mario' }, { id: 'client-2', name: 'Luigi' }];
  const events = [{ id: 'event-1', clientId: 'client-1' }];

  const result = prepareClientDeletion({
    clientsRaw: JSON.stringify(clients),
    eventsRaw: JSON.stringify(events),
    clientId: 'client-1',
  });

  assert.equal(result.allowed, false);
  assert.equal(result.clientFound, true);
  assert.equal(result.linkedEventCount, 1);
  assert.deepEqual(result.clients, clients);
});

test('removes only the requested client from the latest raw client list', () => {
  const clients = [
    { id: 'client-1', name: 'Mario' },
    { id: 'client-2', name: 'Luigi' },
    { id: 'client-3', name: 'Aggiunto da altro utente' },
  ];

  const result = prepareClientDeletion({
    clientsRaw: JSON.stringify(clients),
    eventsRaw: JSON.stringify([{ id: 'event-1', clientId: 'client-2' }]),
    clientId: 'client-1',
  });

  assert.equal(result.allowed, true);
  assert.equal(result.linkedEventCount, 0);
  assert.deepEqual(result.clients, clients.slice(1));
});

test('reports a missing client without deleting anything', () => {
  const clients = [{ id: 'client-2', name: 'Luigi' }];

  const result = prepareClientDeletion({
    clientsRaw: JSON.stringify(clients),
    eventsRaw: '[]',
    clientId: 'client-1',
  });

  assert.equal(result.allowed, false);
  assert.equal(result.clientFound, false);
  assert.deepEqual(result.clients, clients);
});

test('rejects invalid client or event data before deletion', () => {
  assert.throws(() => prepareClientDeletion({
    clientsRaw: '{invalid',
    eventsRaw: '[]',
    clientId: 'client-1',
  }), /clienti non sono leggibili/);

  assert.throws(() => prepareClientDeletion({
    clientsRaw: '[]',
    eventsRaw: '{invalid',
    clientId: 'client-1',
  }), /eventi non sono leggibili/);
});
