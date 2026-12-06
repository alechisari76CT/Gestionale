export const MOVEMENT_AREAS = [
  { id: 'partyhouse', label: 'PartyHouse' },
  { id: 'laboratorio', label: 'Laboratorio' },
  { id: 'mascotte', label: 'Mascotte' },
];

export const MOVEMENT_REGISTERS = [
  { id: 'cash', label: 'Contanti' },
  { id: 'bank', label: 'Banca' },
  { id: 'other', label: 'Altro' },
];

const today = () => new Date().toISOString().slice(0, 10);

export function normalizeRegister(value) {
  if (['Contanti', 'Cassa', 'cash'].includes(value)) return 'cash';
  if (['Banca', 'bank'].includes(value)) return 'bank';
  return 'other';
}

export function normalizeRegisterLabel(value) {
  return MOVEMENT_REGISTERS.find((item) => item.id === normalizeRegister(value))?.label || 'Altro';
}

export function emptyAllocations() {
  return { partyhouse: '', laboratorio: '', mascotte: '' };
}

export function createMovementDraft(source = {}, options = {}) {
  const readDefault = (key, fallback) => {
    try { return sessionStorage.getItem(key) || fallback; } catch { return fallback; }
  };
  const origin = options.origin || 'official';
  const register = normalizeRegister(source.register || source.destination || options.register || readDefault('movement-default-register', 'cash'));
  const sourceCounterpartyId = source.counterpartyId || source.supplierId || source.supplier_id || '';
  const counterpartyType = source.counterpartyType
    || (String(sourceCounterpartyId).startsWith('client:')
      ? 'client'
      : sourceCounterpartyId === 'other'
        ? 'other'
        : sourceCounterpartyId ? 'supplier' : 'none');
  const allocations = {
    partyhouse: source.allocations?.partyhouse ?? '',
    laboratorio: source.allocations?.laboratorio ?? '',
    mascotte: source.allocations?.mascotte ?? '',
  };
  return {
    id: source.id || null,
    origin,
    direction: source.direction || (Number(source.amount || 0) < 0 ? 'expense' : readDefault('movement-default-direction', 'expense')),
    date: String(source.date || options.date || today()).slice(0, 10),
    register,
    area: source.area || options.area || readDefault('movement-default-area', 'partyhouse'),
    allocationMode: Object.values(allocations).filter((value) => Number(value || 0) > 0).length > 1 ? 'advanced' : 'simple',
    counterpartyType,
    counterpartyId: sourceCounterpartyId,
    counterpartyName: source.counterpartyName || source.supplier || '',
    supplierId: sourceCounterpartyId,
    supplier: source.supplier || source.counterpartyName || '',
    description: source.description || '',
    amount: source.amount === undefined || source.amount === '' ? '' : String(Math.abs(Number(source.amount || 0))),
    attachment: source.attachment || null,
    allocations,
    reason: '',
    audit: source.audit || {},
    history: Array.isArray(source.history) ? source.history : [],
    satelliteCashId: source.satelliteCashId || source.satellite_cash_id || null,
    satelliteMovementId: source.satelliteMovementId || null,
    transferType: source.transferType || null,
    officialMovementId: source.officialMovementId || null,
    transferDate: source.transferDate || null,
  };
}

export function normalizeOfficialMovement(source, options = {}) {
  return createMovementDraft(source, { ...options, origin: 'official' });
}

export function normalizeSatelliteMovement(source, options = {}) {
  return createMovementDraft(source, { ...options, origin: 'satellite' });
}

export function allocationTotal(allocations) {
  return MOVEMENT_AREAS.reduce((sum, area) => sum + Math.max(0, Number(allocations?.[area.id] || 0)), 0);
}

export function effectiveAllocations(draft) {
  if (draft.allocationMode === 'simple') {
    return Object.fromEntries(MOVEMENT_AREAS.map((area) => [
      area.id,
      area.id === draft.area ? Math.max(0, Number(draft.amount || 0)) : 0,
    ]));
  }
  return Object.fromEntries(MOVEMENT_AREAS.map((area) => [
    area.id,
    Math.max(0, Number(draft.allocations?.[area.id] || 0)),
  ]));
}

export function allocationState(draft) {
  const amount = Math.max(0, Number(draft.amount || 0));
  const allocated = allocationTotal(effectiveAllocations(draft));
  const difference = Math.round((amount - allocated) * 100) / 100;
  return {
    amount,
    allocated,
    difference,
    status: Math.abs(difference) < 0.001 ? 'valid' : difference > 0 ? 'incomplete' : 'excess',
  };
}

export function finalDescription(draft) {
  const supplier = String(draft.supplier || '').trim();
  const description = String(draft.description || '').trim();
  if (draft.origin === 'satellite' && draft.satelliteCashId) return description;
  return [supplier, description].filter(Boolean).join(' · ');
}

export function validateMovement(draft, options = {}) {
  const errors = {};
  const suppliers = options.suppliers || [];
  const clients = options.clients || [];
  const type = draft.counterpartyType || 'none';
  if (!draft.date) errors.date = 'La data è obbligatoria.';
  if (!['income', 'expense'].includes(draft.direction)) errors.direction = 'Seleziona entrata o uscita.';
  if (!MOVEMENT_REGISTERS.some((item) => item.id === draft.register)) errors.register = 'Seleziona un registro valido.';
  if (type === 'supplier' && !suppliers.some((item) => item.id === draft.counterpartyId)) errors.counterpartyId = 'Seleziona un fornitore valido.';
  if (type === 'client' && !clients.some((item) => `client:${item.id}` === draft.counterpartyId)) errors.counterpartyId = 'Seleziona un cliente valido.';
  if (type === 'other' && !String(draft.counterpartyName || '').trim()) errors.counterpartyId = 'Inserisci il nome della controparte.';
  if (!String(draft.description || '').trim()) errors.description = 'Inserisci una descrizione.';
  if (!Number.isFinite(Number(draft.amount)) || Number(draft.amount) <= 0) errors.amount = 'Inserisci un importo maggiore di zero.';
  const allocation = allocationState(draft);
  if (allocation.status === 'incomplete') errors.allocations = `Mancano ${Math.abs(allocation.difference).toFixed(2)} €.`;
  if (allocation.status === 'excess') errors.allocations = `La ripartizione eccede di ${Math.abs(allocation.difference).toFixed(2)} €.`;
  if (options.mode === 'edit' && !String(draft.reason || '').trim()) errors.reason = 'Indica la motivazione della modifica.';
  return errors;
}

export function movementDiff(previous, next) {
  const fields = ['date', 'direction', 'register', 'area', 'counterpartyType', 'counterpartyId', 'counterpartyName', 'supplierId', 'supplier', 'description', 'amount', 'attachment'];
  const changes = {};
  fields.forEach((field) => {
    const before = field === 'attachment' ? previous?.[field]?.name || null : previous?.[field] ?? '';
    const after = field === 'attachment' ? next?.[field]?.name || null : next?.[field] ?? '';
    if (JSON.stringify(before) !== JSON.stringify(after)) changes[field] = { before, after };
  });
  const beforeAllocations = effectiveAllocations(previous);
  const nextAllocations = effectiveAllocations(next);
  if (JSON.stringify(beforeAllocations) !== JSON.stringify(nextAllocations)) {
    changes.allocations = { before: beforeAllocations, after: nextAllocations };
  }
  return changes;
}

export function createHistoryEntry({ user, reason, previous, next, timestamp = new Date().toISOString() }) {
  return {
    id: randomUUID(),
    userId: user?.id || null,
    userName: user?.display_name || user?.username || 'Utente',
    timestamp,
    reason: String(reason || '').trim(),
    changes: movementDiff(previous, next),
  };
}

export function preserveMovementMetadata(previous, next) {
  return {
    ...next,
    id: previous?.id || next.id,
    origin: previous?.origin || next.origin,
    history: previous?.history || next.history || [],
    audit: previous?.audit || next.audit || {},
    satelliteCashId: previous?.satelliteCashId || next.satelliteCashId,
    satelliteMovementId: previous?.satelliteMovementId || next.satelliteMovementId,
    officialMovementId: previous?.officialMovementId || next.officialMovementId,
    transferType: previous?.transferType || next.transferType,
    transferDate: previous?.transferDate || next.transferDate,
  };
}
import { randomUUID } from '../../uuid';
