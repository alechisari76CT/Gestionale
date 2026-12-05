export function synchronizeEventWarehouse(event) {
  let movements;
  try {
    movements = JSON.parse(localStorage.getItem('warehouse-movements') ?? '[]');
    if (!Array.isArray(movements)) movements = [];
  } catch {
    movements = [];
  }
  const eventMovements = (event.warehouseLoads || []).map((load) => ({
    id: `event-${event.id}-${load.id}`,
    eventId: event.id,
    productId: load.productId,
    type: 'unload',
    quantity: Number(load.quantity),
    date: event.date,
    notes: `Scarico evento ${event.clientName || ''}`,
    createdAt: new Date().toISOString(),
  }));
  const retained = movements.filter((movement) => movement.eventId !== event.id);
  localStorage.setItem('warehouse-movements', JSON.stringify([...retained, ...eventMovements]));
}
