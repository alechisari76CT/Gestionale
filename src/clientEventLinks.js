function parseRawArray(rawValue, label) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return [];

  let value;
  try {
    value = JSON.parse(rawValue);
  } catch {
    throw new Error(`I dati ${label} non sono leggibili.`);
  }

  if (!Array.isArray(value)) {
    throw new Error(`I dati ${label} non sono validi.`);
  }
  return value;
}

export function countEventsByClient(eventsRaw) {
  const counts = new Map();
  const events = parseRawArray(eventsRaw, 'degli eventi');
  events.forEach((event) => {
    if (!event || typeof event.clientId !== 'string' || !event.clientId) return;
    counts.set(event.clientId, (counts.get(event.clientId) || 0) + 1);
  });
  return counts;
}

export function prepareClientDeletion({ clientsRaw, eventsRaw, clientId }) {
  const clients = parseRawArray(clientsRaw, 'dei clienti');
  const eventsByClient = countEventsByClient(eventsRaw);
  const clientFound = clients.some((client) => client?.id === clientId);
  const linkedEventCount = eventsByClient.get(clientId) || 0;

  return {
    allowed: clientFound && linkedEventCount === 0,
    clientFound,
    linkedEventCount,
    clients: clientFound && linkedEventCount === 0
      ? clients.filter((client) => client?.id !== clientId)
      : clients,
  };
}
