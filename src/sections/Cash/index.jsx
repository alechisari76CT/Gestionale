import { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Eye, EyeOff, Landmark, Paperclip, Plus, Printer, Shapes, Trash2, WalletCards, X } from 'lucide-react';
import { readEventBookings } from '../../eventConfig';
import { useAuth } from '../../auth';
import { api } from '../../api';
import MovementModal from './MovementModal';
import { normalizeOfficialMovement, normalizeSatelliteMovement } from './movementUtils';

const sections = [
  { id: 'cash', label: 'Contanti', icon: Banknote },
  { id: 'bank', label: 'Banca', icon: Landmark },
  { id: 'other', label: 'Altro', icon: Shapes },
];

const cashAreas = [
  { id: 'general', label: 'Generale' },
  { id: 'partyhouse', label: 'PartyHouse' },
  { id: 'laboratorio', label: 'Laboratorio' },
  { id: 'mascotte', label: 'Mascotte' },
];

function readEvents() {
  return readEventBookings();
}

function readOpeningBalances() {
  try {
    const value = JSON.parse(localStorage.getItem('cash-opening-balances') ?? '{}');
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

const COSTS_KEY = 'cash-manual-costs';
const TRANSFERS_KEY = 'cash-transfers';

function readList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(value || 0);
const registerLabel = (value) => value === 'Cassa' ? 'Contanti' : value;
const dateKey = (value) => String(value || '').slice(0, 10);
const localDate = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function rangeForPeriod(period, reference, customFrom, customTo) {
  const date = new Date(`${reference || localDate()}T12:00:00`);
  const key = (value) => `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  if (period === 'day') return { from: key(date), to: key(date) };
  if (period === 'week') {
    const start = new Date(date);
    start.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return { from: key(start), to: key(end) };
  }
  if (period === 'month') return { from: key(new Date(date.getFullYear(), date.getMonth(), 1)), to: key(new Date(date.getFullYear(), date.getMonth() + 1, 0)) };
  if (period === 'year') return { from: key(new Date(date.getFullYear(), 0, 1)), to: key(new Date(date.getFullYear(), 11, 31)) };
  return { from: customFrom, to: customTo };
}

function Cash() {
  const { profile } = useAuth();
  const [active, setActive] = useState('cash');
  const [satelliteView, setSatelliteView] = useState(
    profile?.role !== 'admin' || Boolean(sessionStorage.getItem('cash-open-satellite-id')),
  );
  const [satelliteCashes, setSatelliteCashes] = useState([]);
  const [satelliteAdmins, setSatelliteAdmins] = useState([]);
  const [satelliteUsers, setSatelliteUsers] = useState([]);
  const [satelliteLoading, setSatelliteLoading] = useState(false);
  const [satelliteMessage, setSatelliteMessage] = useState('');
  const [satelliteCreate, setSatelliteCreate] = useState({ operatorId: '', openingBalance: '' });
  const [satelliteMovement, setSatelliteMovement] = useState({
    date: localDate(), direction: 'income', amount: '', register: 'cash', area: 'partyhouse', description: '',
    supplier: '', supplierId: '', attachment: null, allocations: { partyhouse: '', laboratorio: '', mascotte: '' },
  });
  const [closeAdmin, setCloseAdmin] = useState('');
  const [multipleRegisters, setMultipleRegisters] = useState(false);
  const [selectedRegisters, setSelectedRegisters] = useState(['cash']);
  const [activeArea, setActiveArea] = useState('partyhouse');
  const [multipleAreas, setMultipleAreas] = useState(false);
  const [selectedAreas, setSelectedAreas] = useState(['partyhouse']);
  const [detail, setDetail] = useState(null);
  const [officialMovementDetail, setOfficialMovementDetail] = useState(null);
  const [movementEditor, setMovementEditor] = useState(null);
  const [events] = useState(readEvents);
  const [opening] = useState(readOpeningBalances);
  const [manualCosts, setManualCosts] = useState(() => readList(COSTS_KEY));
  const [transfers, setTransfers] = useState(() => readList(TRANSFERS_KEY));
  const [costModal, setCostModal] = useState(false);
  const [useMovementModalOfficial] = useState(() => localStorage.getItem('cash-use-movement-modal-official') !== 'false');
  const [useMovementModalSatellite] = useState(() => localStorage.getItem('cash-use-movement-modal-satellite') !== 'false');
  const [satelliteMovementModalOpen, setSatelliteMovementModalOpen] = useState(false);
  const [satelliteFocusId, setSatelliteFocusId] = useState(() => sessionStorage.getItem('cash-open-satellite-id') || '');
  const [transferModal, setTransferModal] = useState(false);
  const [printView, setPrintView] = useState(false);
  const [transferForm, setTransferForm] = useState({
    date: localDate(),
    notes: '',
    allocations: { partyhouse: '', laboratorio: '', mascotte: '' },
  });
  const [costForm, setCostForm] = useState({
    date: localDate(),
    destination: 'Contanti',
    supplier: '',
    description: '',
    amount: '',
    direction: 'expense',
    attachment: null,
    allocations: {
      partyhouse: '',
      laboratorio: '',
      mascotte: '',
    },
  });
  const [period, setPeriod] = useState('month');
  const [referenceDate, setReferenceDate] = useState(localDate);
  const [customFrom, setCustomFrom] = useState(localDate);
  const [customTo, setCustomTo] = useState(localDate);
  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const [hideBalances, setHideBalances] = useState(() => sessionStorage.getItem('cash-hide-total') === 'true');
  const loadSatelliteCashes = async () => {
    try {
      const { cashes } = await api('/api/satellite-cash');
      setSatelliteCashes(cashes || []);
    } catch (error) {
      setSatelliteMessage(error.message);
    }
  };
  useEffect(() => {
    if (!profile) return;
    if (profile.role !== 'admin') setSatelliteView(true);
    loadSatelliteCashes();
    api('/api/satellite-cash/admins').then(({ admins }) => setSatelliteAdmins(admins || [])).catch(() => {});
    if (profile.role === 'admin') api('/api/users').then(({ users }) => setSatelliteUsers(users || [])).catch(() => {});
  }, [profile?.id, profile?.role]);
  useEffect(() => {
    const refreshSatellite = () => loadSatelliteCashes();
    window.addEventListener('satellite-cash-refresh', refreshSatellite);
    return () => window.removeEventListener('satellite-cash-refresh', refreshSatellite);
  }, [profile?.id]);
  useEffect(() => {
    const openReview = (event) => {
      setSatelliteView(true);
      setSatelliteFocusId(event.detail);
    };
    window.addEventListener('open-satellite-review', openReview);
    return () => window.removeEventListener('open-satellite-review', openReview);
  }, []);
  useEffect(() => {
    if (!satelliteFocusId || !satelliteCashes.length) return;
    const target = document.getElementById(`satellite-cash-${satelliteFocusId}`);
    if (!target) return;
    setSatelliteView(true);
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    sessionStorage.removeItem('cash-open-satellite-id');
    const timer = window.setTimeout(() => {
      setSatelliteFocusId('');
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [satelliteFocusId, satelliteCashes]);
  const openSatelliteOrigin = (cashId) => {
    setOfficialMovementDetail(null);
    setSatelliteView(true);
    loadSatelliteCashes().then(() => {
      window.setTimeout(() => {
        const target = document.getElementById(`satellite-cash-${cashId}`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        target?.classList.add('satellite-origin-highlight');
        window.setTimeout(() => target?.classList.remove('satellite-origin-highlight'), 2500);
      }, 100);
    });
  };
  const openOfficialTransfer = (officialMovementId) => {
    const movementId = String(officialMovementId || '');
    const officialMovement = manualCosts.find((entry) => entry.id === movementId);
    if (!officialMovement) {
      setSatelliteMessage('Movimento ufficiale non trovato. La referenza è stata mantenuta per il controllo amministrativo.');
      return;
    }
    const normalized = {
      ...officialMovement,
      amount: officialMovement.direction === 'expense' ? -Math.abs(Number(officialMovement.amount || 0)) : Math.abs(Number(officialMovement.amount || 0)),
      type: officialMovement.direction === 'expense' ? 'Uscita' : 'Entrata',
      isCost: officialMovement.direction === 'expense',
    };
    setSatelliteView(false);
    setOfficialMovementDetail(normalized);
  };
  const current = sections.find((section) => section.id === active);
  const selectedLabels = (multipleRegisters ? selectedRegisters : [active])
    .map((id) => sections.find((section) => section.id === id)?.label)
    .filter(Boolean);
  const selectedRegisterLabel = selectedLabels.length > 1 ? selectedLabels.join(' + ') : selectedLabels[0] || current.label;
  const suppliers = useMemo(() => [
    ...readList('warehouse-suppliers').map((supplier) => ({
      id: `warehouse:${supplier.id}`,
      company: supplier.company,
      group: 'Fornitori',
    })),
    ...readList('external-service-suppliers').map((supplier) => ({
      id: `external:${supplier.id}`,
      company: supplier.company,
      group: 'Servizi',
    })),
  ].sort((a, b) => String(a.company || '').localeCompare(String(b.company || ''), 'it')), [costModal]);
  const clients = useMemo(() => {
    try { return JSON.parse(localStorage.getItem('partyhouse-clients') || '[]'); } catch { return []; }
  }, [costModal]);

  const movements = useMemo(() => {
    const eventMovements = events.flatMap((event) => {
    const deposits = (event.deposits || []).map((deposit) => ({
      id: `deposit-${event.id}-${deposit.id}`,
      date: deposit.date,
      destination: registerLabel(deposit.destination || 'Contanti'),
      amount: Number(deposit.amount || 0),
      description: `Acc. · ${event.clientName}`,
      event,
      type: 'Acc.',
      area: 'partyhouse',
    }));
    const paid = Number(event.settlement?.amount || 0);
    if (paid > 0) deposits.push({
      id: `settlement-${event.id}`,
      date: event.settlement.date,
      destination: registerLabel(event.settlement.destination || 'Contanti'),
      amount: paid,
      description: `Saldo · ${event.clientName}`,
      event,
      type: 'Saldo',
      area: 'partyhouse',
    });
    return deposits;
    });
    const costMovements = manualCosts.flatMap((cost) => {
      const direction = cost.direction || 'expense';
      const sign = direction === 'income' ? 1 : -1;
      const allocations = cost.allocations || {
        partyhouse: cost.area === 'partyhouse' ? Number(cost.amount || 0) : 0,
        laboratorio: cost.area === 'laboratorio' ? Number(cost.amount || 0) : 0,
        mascotte: cost.area === 'mascotte' ? Number(cost.amount || 0) : 0,
      };
      const general = {
        ...cost,
        id: `${cost.id}-general`,
        originalId: cost.id,
        date: dateKey(cost.date),
        amount: sign * Math.abs(Number(cost.amount || 0)),
        type: direction === 'income' ? 'Entrata' : 'Uscita',
        isCost: direction === 'expense',
        area: 'general',
      };
      const areaRows = cashAreas
        .filter((area) => area.id !== 'general' && Number(allocations[area.id] || 0) > 0)
        .map((area) => ({
          ...cost,
          id: `${cost.id}-${area.id}`,
          originalId: cost.id,
          date: dateKey(cost.date),
          amount: sign * Math.abs(Number(allocations[area.id] || 0)),
          type: direction === 'income' ? 'Entrata' : 'Uscita',
          isCost: direction === 'expense',
          area: area.id,
        }));
      return [general, ...areaRows];
    });
    const transferMovements = transfers.flatMap((transfer) => {
      const allocations = transfer.allocations || {
        partyhouse: transfer.area === 'partyhouse' ? Number(transfer.amount || 0) : Number(transfer.amount || 0),
      };
      return cashAreas
        .filter((area) => area.id !== 'general' && Number(allocations[area.id] || 0) > 0)
        .flatMap((area) => [
          {
            ...transfer,
            id: `${transfer.id}-${area.id}-cash`,
            date: dateKey(transfer.date),
            destination: 'Contanti',
            amount: -Math.abs(Number(allocations[area.id] || 0)),
            description: 'Versamento',
            type: 'Versamento',
            area: area.id,
            isTransfer: true,
          },
          {
            ...transfer,
            id: `${transfer.id}-${area.id}-bank`,
            date: dateKey(transfer.date),
            destination: 'Banca',
            amount: Math.abs(Number(allocations[area.id] || 0)),
            description: 'Versamento',
            type: 'Versamento',
            area: area.id,
            isTransfer: true,
          },
        ]);
    });
    const satelliteOpeningMovements = profile?.role === 'admin'
      ? satelliteCashes
          .filter((cash) => cash.status !== 'approved')
          .map((cash) => ({
            id: `satellite-opening-${cash.id}`,
            date: dateKey(cash.created_at),
            destination: 'Contanti',
            amount: -Number(cash.opening_balance || 0),
            description: `Affidamento provvisorio · Cassa satellite ${cash.operator_name}`,
            type: 'Provvisorio',
            area: 'partyhouse',
            isProvisional: true,
            satelliteCash: cash,
          }))
      : [];
    return [...eventMovements, ...costMovements, ...transferMovements, ...satelliteOpeningMovements].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [events, manualCosts, transfers, satelliteCashes, profile?.role]);

  const range = rangeForPeriod(period, referenceDate, customFrom, customTo);
  const validRange = range.from && range.to && range.from <= range.to;
  const selectedRegisterIds = multipleRegisters ? selectedRegisters : [active];
  const destinationMovements = movements.filter((movement) => selectedLabels.includes(registerLabel(movement.destination)));
  const selectedAreaIds = multipleAreas ? selectedAreas : [activeArea];
  const selectedAreaLabel = selectedAreaIds
    .map((id) => cashAreas.find((area) => area.id === id)?.label)
    .filter(Boolean)
    .join(' + ');
  const areaMovements = selectedAreaIds.includes('general')
    ? destinationMovements.filter((movement) => !movement.isCost || movement.area === 'general')
    : destinationMovements.filter((movement) => selectedAreaIds.includes(movement.area));
  const visible = areaMovements.filter((movement) => validRange && movement.date >= range.from && movement.date <= range.to);
  const movementEventReference = (movement) => movement.event?.date
    ? `Evento ${new Date(`${movement.event.date}T12:00:00`).toLocaleDateString('it-IT')} · ${movement.event.start || '—'}`
    : '';
  const openingForArea = (register, areaId) => {
    const registerOpening = opening[register] || {};
    if (areaId === 'general') {
      if (registerOpening.areas) {
        return Object.values(registerOpening.areas).reduce((sum, amount) => sum + Number(amount || 0), 0);
      }
      return Number(registerOpening.amount || 0);
    }
    if (registerOpening.areas) return Number(registerOpening.areas[areaId] || 0);
    return areaId === 'partyhouse' ? Number(registerOpening.amount || 0) : 0;
  };
  const initial = selectedRegisterIds.reduce((sum, registerId) => sum
    + selectedAreaIds.reduce((areaSum, areaId) => areaSum + openingForArea(registerId, areaId), 0), 0);
  const carriedBalance = areaMovements
    .filter((movement) => !movement.isProvisional && movement.date < range.from && movement.date >= (opening[sections.find((section) => section.label === movement.destination)?.id]?.date || ''))
    .reduce((sum, movement) => sum + movement.amount, 0);
  const startingBalance = initial + carriedBalance;
  const income = visible.filter((movement) => !movement.isProvisional && movement.amount >= 0).reduce((sum, movement) => sum + movement.amount, 0);
  const expenses = visible.filter((movement) => !movement.isProvisional && movement.amount < 0).reduce((sum, movement) => sum - movement.amount, 0);
  const periodDifference = income - expenses;
  const balance = startingBalance + periodDifference;
  const totalBalances = sections.filter((section) => selectedRegisterIds.includes(section.id)).reduce((sum, section) => {
    const registerMovements = movements.filter((movement) => !movement.isProvisional && registerLabel(movement.destination) === section.label);
    const selectedMovements = selectedAreaIds.includes('general')
      ? registerMovements.filter((movement) => !movement.isCost || movement.area === 'general')
      : registerMovements.filter((movement) => selectedAreaIds.includes(movement.area));
    const openingAmount = selectedAreaIds.reduce((subtotal, areaId) => subtotal + openingForArea(section.id, areaId), 0);
    const openingDate = opening[section.id]?.date || '';
    const beforePeriod = selectedMovements
      .filter((movement) => movement.date < range.from && movement.date >= openingDate)
      .reduce((subtotal, movement) => subtotal + movement.amount, 0);
    const inPeriod = selectedMovements
      .filter((movement) => movement.date >= range.from && movement.date <= range.to)
      .reduce((subtotal, movement) => subtotal + movement.amount, 0);
    return sum + openingAmount + beforePeriod + inPeriod;
  }, 0);
  const fixedAreaBalances = Object.fromEntries(cashAreas.map((area) => {
    const value = sections.reduce((sum, section) => {
      const registerMovements = movements.filter((movement) => !movement.isProvisional && registerLabel(movement.destination) === section.label);
      const selectedMovements = area.id === 'general'
        ? registerMovements.filter((movement) => !movement.isCost || movement.area === 'general')
        : registerMovements.filter((movement) => movement.area === area.id);
      const openingDate = opening[section.id]?.date || '';
      return sum
        + openingForArea(section.id, area.id)
        + selectedMovements
          .filter((movement) => movement.date >= openingDate)
          .reduce((subtotal, movement) => subtotal + movement.amount, 0);
    }, 0);
    return [area.id, value];
  }));
  const inRange = (event) => event.date >= range.from && event.date <= range.to;
  const suspended = events.filter((event) => validRange && inRange(event) && event.settlement?.amount > 0 && event.settlement?.remainderAction === 'Sospeso' && Number(event.settlement?.remainder || 0) > 0);
  const discounts = events.filter((event) => validRange && inRange(event) && event.settlement?.amount > 0 && event.settlement?.remainderAction === 'Sconto' && Number(event.settlement?.remainder || 0) > 0);
  const openCostModal = () => {
    setCostForm({
      date: localDate(),
      destination: selectedLabels[0] || current.label,
      supplier: '',
      description: '',
      amount: '',
      direction: 'expense',
      attachment: null,
      allocations: {
        partyhouse: '',
        laboratorio: '',
        mascotte: '',
      },
    });
    setCostModal(true);
  };
  const chooseAttachment = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.type.startsWith('image/')) {
      event.target.value = '';
      window.alert('Sono ammessi soltanto PDF o immagini.');
      return;
    }
    if (file.size > 1_500_000) {
      event.target.value = '';
      window.alert('L’allegato non può superare 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => window.alert('Impossibile leggere l’allegato selezionato.');
    reader.onload = () => setCostForm((form) => ({
      ...form,
      attachment: { name: file.name, type: file.type, data: String(reader.result) },
    }));
    reader.readAsDataURL(file);
  };
  const saveCost = (event) => {
    event.preventDefault();
    const amount = Number(costForm.amount);
    const allocations = Object.fromEntries(
      Object.entries(costForm.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]),
    );
    const allocated = Object.values(allocations).reduce((sum, value) => sum + value, 0);
    const supplier = suppliers.find((item) => item.id === costForm.supplier);
    if (!supplier || !costForm.description.trim() || !Number.isFinite(amount) || amount <= 0 || !costForm.date) return;
    if (Math.abs(allocated - amount) >= 0.001) {
      window.alert(`La ripartizione deve coincidere con il totale della fattura. Ripartito ${money(allocated)} su ${money(amount)}.`);
      return;
    }
    const nextCost = {
      id: randomUUID(),
      date: costForm.date,
      destination: costForm.destination,
      supplier: supplier.company,
      supplierId: supplier.id,
      description: `${supplier.company} · ${costForm.description.trim()}`,
      amount,
      direction: costForm.direction,
      attachment: costForm.attachment,
      allocations,
    };
    const nextCosts = [...manualCosts, nextCost];
    try {
      localStorage.setItem(COSTS_KEY, JSON.stringify(nextCosts));
    } catch {
      window.alert('Impossibile salvare il costo: spazio di archiviazione esaurito. Rimuovi o riduci l’allegato e riprova.');
      return;
    }
    setManualCosts(nextCosts);
    setCostModal(false);
  };
  const saveOfficialMovement = async (draft, options = {}) => {
    const amount = Number(draft.amount);
    const allocations = Object.fromEntries(
      Object.entries(draft.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]),
    );
    if (draft.allocationMode === 'simple') {
      Object.keys(allocations).forEach((key) => { allocations[key] = key === draft.area ? amount : 0; });
    }
    const counterpartyId = draft.counterpartyType === 'other' ? 'other' : draft.counterpartyId || '';
    const counterpartyName = draft.counterpartyType === 'none' ? '' : draft.counterpartyName || '';
    const nextCost = {
      id: randomUUID(),
      date: draft.date,
      destination: sections.find((section) => section.id === draft.register)?.label || 'Contanti',
      supplier: counterpartyName,
      supplierId: counterpartyId,
      counterpartyType: draft.counterpartyType || 'none',
      counterpartyName,
      counterpartyId,
      description: counterpartyName ? `${counterpartyName} · ${draft.description.trim()}` : draft.description.trim(),
      amount,
      direction: draft.direction,
      attachment: draft.attachment,
      allocations,
    };
    const nextCosts = [...manualCosts, nextCost];
    localStorage.setItem(COSTS_KEY, JSON.stringify(nextCosts));
    setManualCosts(nextCosts);
    if (!options.saveAndNew) setCostModal(false);
  };
  const saveOfficialMovementEdit = async (draft) => {
    const amount = Number(draft.amount);
    const allocations = draft.allocationMode === 'simple'
      ? { partyhouse: 0, laboratorio: 0, mascotte: 0, [draft.area]: amount }
      : Object.fromEntries(Object.entries(draft.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]));
    const movementId = movementEditor.movement.originalId || movementEditor.movement.id;
    const sourceMovement = manualCosts.find((item) => item.id === movementId) || movementEditor.movement;
    const result = await api(`/api/cash/movements/${movementId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        date: draft.date,
        destination: sections.find((section) => section.id === draft.register)?.label || 'Contanti',
        direction: draft.direction,
        amount,
        supplier: draft.counterpartyName || '',
        supplierId: draft.counterpartyId || '',
        counterpartyType: draft.counterpartyType,
        counterpartyId: draft.counterpartyId || '',
        counterpartyName: draft.counterpartyName || '',
        description: draft.description.trim(),
        attachment: draft.attachment || null,
        allocations,
        reason: draft.reason,
        sourceMovement,
      }),
    });
    if (result.officialMovements) {
      localStorage.setItem(COSTS_KEY, result.officialMovements);
      setManualCosts(JSON.parse(result.officialMovements));
    }
    setMovementEditor(null);
  };
  const saveTransfer = (event) => {
    event.preventDefault();
    const allocations = Object.fromEntries(
      Object.entries(transferForm.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]),
    );
    const amount = Object.values(allocations).reduce((sum, value) => sum + value, 0);
    if (!transferForm.date || !Number.isFinite(amount) || amount <= 0) return;
    const transfer = {
      id: randomUUID(),
      date: transferForm.date,
      amount,
      allocations,
      description: 'Versamento',
      notes: transferForm.notes.trim(),
    };

    const nextTransfers = [...transfers, transfer];
    try {
      localStorage.setItem(TRANSFERS_KEY, JSON.stringify(nextTransfers));
    } catch {
      window.alert('Impossibile salvare il versamento.');
      return;
    }
    setTransfers(nextTransfers);
    setTransferModal(false);
    setTransferForm({
      date: localDate(),
      notes: '',
      allocations: { partyhouse: '', laboratorio: '', mascotte: '' },
    });
  };

  const mySatellite = satelliteCashes.find((cash) => cash.operator_id === profile?.id && cash.status !== 'approved');
  const satelliteTotal = (cash) => Number(cash?.opening_balance || 0) + (cash?.movements || []).reduce((sum, movement) =>
    sum + (movement.direction === 'income' ? 1 : -1) * Number(movement.amount || 0), 0);
  const createSatellite = async (event) => {
    event.preventDefault();
    setSatelliteLoading(true);
    try {
      await api('/api/satellite-cash', { method: 'POST', body: JSON.stringify(satelliteCreate) });
      setSatelliteCreate({ operatorId: '', openingBalance: '' });
      setSatelliteMessage('Cassa satellite assegnata.');
      await loadSatelliteCashes();
    } catch (error) {
      setSatelliteMessage(error.message);
    } finally {
      setSatelliteLoading(false);
    }
  };
  const addSatelliteMovement = async (event) => {
    event.preventDefault();
    setSatelliteLoading(true);
    try {
      const supplier = suppliers.find((item) => item.id === satelliteMovement.supplierId);
      await api(`/api/satellite-cash/${mySatellite.id}/movements`, {
        method: 'POST',
        body: JSON.stringify({ ...satelliteMovement, supplier: supplier?.company || 'Cassa satellite', supplierId: supplier?.id || '', }),
      });
      setSatelliteMovement({ date: localDate(), direction: 'income', amount: '', register: 'cash', area: 'partyhouse', description: '', supplier: '', supplierId: '', attachment: null, allocations: { partyhouse: '', laboratorio: '', mascotte: '' } });
      setSatelliteMessage('Movimento provvisorio registrato.');
      await loadSatelliteCashes();
    } catch (error) {
      setSatelliteMessage(error.message);
    } finally {
      setSatelliteLoading(false);
    }
  };
  const saveSatelliteMovement = async (draft, options = {}) => {
    const amount = Number(draft.amount);
    const counterpartyId = draft.counterpartyType === 'other' ? 'other' : draft.counterpartyId || '';
    const counterpartyName = draft.counterpartyType === 'none' ? '' : draft.counterpartyName || '';
    const allocations = draft.allocationMode === 'simple'
      ? { partyhouse: 0, laboratorio: 0, mascotte: 0, [draft.area]: amount }
      : Object.fromEntries(Object.entries(draft.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]));
    await api(`/api/satellite-cash/${mySatellite.id}/movements`, {
      method: 'POST',
      body: JSON.stringify({
        date: draft.date,
        direction: draft.direction,
        amount,
        register: draft.register,
        area: draft.area,
        description: draft.description.trim(),
        supplier: counterpartyName,
        supplierId: counterpartyId,
        counterpartyType: draft.counterpartyType || 'none',
        attachment: draft.attachment || null,
        allocations,
      }),
    });
    setSatelliteMessage('Movimento provvisorio registrato.');
    await loadSatelliteCashes();
    if (!options.saveAndNew) setSatelliteMovementModalOpen(false);
  };
  const closeSatellite = async () => {
    setSatelliteLoading(true);
    try {
      await api(`/api/satellite-cash/${mySatellite.id}/close`, { method: 'POST', body: JSON.stringify({ adminId: closeAdmin }) });
      setSatelliteMessage('Chiusura inviata all’amministratore.');
      await loadSatelliteCashes();
    } catch (error) {
      setSatelliteMessage(error.message);
    } finally {
      setSatelliteLoading(false);
    }
  };
  const deleteSatelliteMovement = async (cash, movement) => {
    if (!window.confirm(`Eliminare il movimento "${movement.description}"?`)) return;
    try {
      await api(`/api/satellite-cash/${cash.id}/movements/${movement.id}`, { method: 'DELETE' });
      setSatelliteMessage('Movimento eliminato dalla cassa satellite.');
      await loadSatelliteCashes();
    } catch (error) {
      setSatelliteMessage(error.message);
    }
  };
  const saveSatelliteMovementEdit = async (draft) => {
    const amount = Number(draft.amount);
    const allocations = draft.allocationMode === 'simple'
      ? { partyhouse: 0, laboratorio: 0, mascotte: 0, [draft.area]: amount }
      : Object.fromEntries(Object.entries(draft.allocations).map(([key, value]) => [key, Math.max(0, Number(value || 0))]));
    await api(`/api/satellite-cash/${movementEditor.cash.id}/movements/${movementEditor.movement.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        date: draft.date,
        direction: draft.direction,
        amount,
        register: draft.register,
        area: draft.area,
        description: draft.description.trim(),
        supplier: draft.counterpartyName || '',
        supplierId: draft.counterpartyId || '',
        attachment: draft.attachment || null,
        allocations,
        reason: draft.reason,
      }),
    });
    setMovementEditor(null);
    await loadSatelliteCashes();
  };
  const approveSatellite = async (cash) => {
    setSatelliteLoading(true);
    try {
      const result = await api(`/api/satellite-cash/${cash.id}/approve`, { method: 'POST' });
      if (result.officialMovements) {
        localStorage.setItem(COSTS_KEY, result.officialMovements);
        setManualCosts(JSON.parse(result.officialMovements));
      }
      setSatelliteMessage('Cassa approvata e movimenti trasferiti nei registri ufficiali.');
      await loadSatelliteCashes();
      window.dispatchEvent(new Event('storage'));
    } catch (error) {
      setSatelliteMessage(error.message);
    } finally {
      setSatelliteLoading(false);
    }
  };
  const chooseSatelliteAttachment = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.type.startsWith('image/')) {
      event.target.value = '';
      setSatelliteMessage('Sono ammessi soltanto PDF o immagini.');
      return;
    }
    if (file.size > 1_500_000) {
      event.target.value = '';
      setSatelliteMessage('L’allegato non può superare 1,5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setSatelliteMessage('Impossibile leggere l’allegato selezionato.');
    reader.onload = () => setSatelliteMovement((current) => ({
      ...current,
      attachment: { name: file.name, type: file.type, data: String(reader.result) },
    }));
    reader.readAsDataURL(file);
  };

  if (satelliteView) return (
    <div className="cash-page section-page satellite-cash-page">
      <div className="partyhouse-heading cash-heading">
        <div className="section-hero-icon"><WalletCards size={30} /></div>
        <div className="cash-heading-main"><div className="cash-heading-title"><p className="eyebrow">GESTIONE PROVVISORIA</p><h1>Casse satellite</h1></div><p>Movimenti provvisori fino all’approvazione amministratore</p></div>
        {profile?.role === 'admin' && <button className="secondary-button" type="button" onClick={() => setSatelliteView(false)}>Torna ai registri</button>}
      </div>
      {profile?.role === 'admin' && <section className="settings-card satellite-create-card">
        <div className="settings-section-title"><div><span><Plus size={21} /></span><div><p className="eyebrow">NUOVA APERTURA</p><h2>Assegna cassa satellite</h2></div></div></div>
        <form className="satellite-create-form" onSubmit={createSatellite}>
          <label>Operatore<select value={satelliteCreate.operatorId} onChange={(event) => setSatelliteCreate({ ...satelliteCreate, operatorId: event.target.value })} required><option value="">Seleziona utente</option>{satelliteUsers.filter((user) => user.active && user.role !== 'admin').map((user) => <option value={user.id} key={user.id}>{user.display_name} · @{user.username}</option>)}</select></label>
          <label>Giacenza iniziale (€)<input type="number" min="0" step="0.01" value={satelliteCreate.openingBalance} onChange={(event) => setSatelliteCreate({ ...satelliteCreate, openingBalance: event.target.value })} required /></label>
          <button className="primary-button" disabled={satelliteLoading}><Plus size={16} /> Affida cassa</button>
        </form>
      </section>}
      {mySatellite && mySatellite.status === 'open' && <section className="clients-folder satellite-operator-card">
        <div className="satellite-card-heading"><div><p className="eyebrow">CASSA AFFIDATA</p><h2>Cassa satellite · {profile.display_name}</h2></div><strong>{money(satelliteTotal(mySatellite))}</strong></div>
        {useMovementModalSatellite && <div className="satellite-movement-modal-launch"><button className="primary-button" type="button" onClick={() => setSatelliteMovementModalOpen(true)}><Plus size={16} /> Nuovo movimento</button></div>}
        {!useMovementModalSatellite && <form className="satellite-movement-form" onSubmit={addSatelliteMovement}>
          <label>Data<input type="date" value={satelliteMovement.date} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, date: event.target.value })} required /></label>
          <label>Tipo<select value={satelliteMovement.direction} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, direction: event.target.value })}><option value="income">Entrata</option><option value="expense">Uscita</option></select></label>
          <label>Importo (€)<input type="number" min="0.01" step="0.01" value={satelliteMovement.amount} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, amount: event.target.value })} required /></label>
          <label>Registro<select value={satelliteMovement.register} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, register: event.target.value })}><option value="cash">Contanti</option><option value="bank">Banca</option><option value="other">Altro</option></select></label>
          <label>Fornitore<select value={satelliteMovement.supplierId} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, supplierId: event.target.value })} required><option value="">Seleziona fornitore</option>{['Fornitori', 'Servizi'].map((group) => <optgroup key={group} label={group}>{suppliers.filter((item) => item.group === group).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.company}</option>)}</optgroup>)}</select></label>
          <label className="satellite-description">Descrizione<input value={satelliteMovement.description} onChange={(event) => setSatelliteMovement({ ...satelliteMovement, description: event.target.value })} required /></label>
          <label>Allegato <small>PDF o immagine, max 1,5 MB</small><input type="file" accept="application/pdf,image/*" onChange={chooseSatelliteAttachment} /></label>
          <div className="cash-cost-allocation satellite-allocation full-width">
            <div className="cash-cost-allocation-heading"><span>Ripartizione movimento</span><strong>{money(Object.values(satelliteMovement.allocations).reduce((sum, value) => sum + Number(value || 0), 0))} / {money(satelliteMovement.amount)}</strong></div>
            {cashAreas.filter((area) => area.id !== 'general').map((area) => <label key={area.id}>{area.label}<input type="number" min="0" step="0.01" value={satelliteMovement.allocations[area.id]} onChange={(event) => setSatelliteMovement((current) => ({ ...current, area: area.id, allocations: { ...current.allocations, [area.id]: event.target.value } }))} placeholder="0,00" /></label>)}
          </div>
          {satelliteMovement.attachment && <div className="cash-selected-attachment satellite-attachment"><Paperclip size={14} /><span>{satelliteMovement.attachment.name}</span><button type="button" onClick={() => setSatelliteMovement({ ...satelliteMovement, attachment: null })}>Rimuovi</button></div>}
          {!suppliers.length && <p className="form-notice satellite-form-notice">Aggiungi prima un fornitore in Magazzino oppure un fornitore nei Servizi Esterni.</p>}
          <button className="primary-button" disabled={satelliteLoading || !suppliers.length} data-disabled-reason="Aggiungi almeno un fornitore prima di registrare il movimento."><Plus size={16} /> Registra provvisorio</button>
        </form>}
        <div className="satellite-close-bar"><span>Consegna e chiusura del fondo</span><select value={closeAdmin} onChange={(event) => setCloseAdmin(event.target.value)}><option value="">Seleziona amministratore</option>{satelliteAdmins.map((admin) => <option key={admin.id} value={admin.id}>{admin.display_name}</option>)}</select><button className="primary-button" type="button" disabled={satelliteLoading || !closeAdmin} data-disabled-reason="Seleziona l’amministratore che riceve la chiusura." onClick={() => window.confirm(`Chiudere la cassa e consegnare ${money(satelliteTotal(mySatellite))}?`) && closeSatellite()}><CheckCircle2 size={16} /> Chiudi giornata</button></div>
      </section>}
      <section className="clients-folder satellite-list-card">
        <div className="cash-register-toolbar"><div className="cash-register-title"><strong>Casse satellite</strong></div></div>
        {!satelliteCashes.length && <div className="clients-empty"><WalletCards size={28} /><strong>Nessuna cassa satellite</strong><p>Le casse affidate agli operatori compariranno qui.</p></div>}
        {satelliteCashes.map((cash) => <article className={`satellite-cash-item status-${cash.status}${satelliteFocusId === cash.id ? ' satellite-origin-highlight' : ''}`} id={`satellite-cash-${cash.id}`} key={cash.id}>
          <div className="satellite-cash-row">
            <div><strong>{cash.operator_name}</strong><small>Fondo iniziale {money(cash.opening_balance)} · Totale {money(satelliteTotal(cash))}</small></div>
            <span className={`satellite-status ${cash.status}`}>{cash.status === 'open' ? 'APERTA' : cash.status === 'pending_approval' ? 'IN APPROVAZIONE' : 'APPROVATA'}</span>
            {cash.status === 'pending_approval' && cash.selected_admin_id === profile?.id && <button className="primary-button" type="button" disabled={satelliteLoading} onClick={() => window.confirm(`Confermare la chiusura di ${cash.operator_name} per ${money(satelliteTotal(cash))}?`) && approveSatellite(cash)}><CheckCircle2 size={16} /> Conferma e trasferisci</button>}
          </div>
          {cash.status === 'pending_approval' && cash.selected_admin_id === profile?.id && <div className="satellite-review-banner"><strong>Da verificare prima dell’approvazione</strong><span>Controlla importi, reparto e metodo di ogni movimento. Le voci non saranno registrate nella cassa ufficiale finché non premi “Conferma e trasferisci”.</span></div>}
          {(cash.movements || []).map((movement) => <div className="satellite-cash-movement" key={movement.id}>
            <span>{new Date(`${movement.date}T12:00:00`).toLocaleDateString('it-IT')}</span><strong>{movement.description}</strong><b className={movement.direction === 'income' ? 'positive' : 'negative'}>{movement.direction === 'income' ? '+' : '−'} {money(movement.amount)}</b>
            <span>{movement.register === 'cash' ? 'Contanti' : movement.register === 'bank' ? 'Banca' : 'Altro'}</span>
            <span>{cashAreas.find((area) => area.id === movement.area)?.label}</span>
            {(profile?.role === 'admin' || cash.operator_id === profile?.id) && <button
              className="secondary-button satellite-movement-edit"
              type="button"
              onClick={() => setMovementEditor({ origin: 'satellite', cash, movement })}
            >{cash.status === 'approved' ? 'Dettaglio' : 'Modifica'}</button>}
            {cash.status === 'open' && cash.operator_id === profile?.id && <button
              className="secondary-button danger satellite-movement-delete"
              type="button"
              onClick={() => deleteSatelliteMovement(cash, movement)}
            ><Trash2 size={15} /> Elimina</button>}
            {profile?.role === 'admin' && movement.officialMovementId && <button className="secondary-button satellite-official-link" type="button" onClick={() => openOfficialTransfer(movement.officialMovementId)}>Apri Movimento Ufficiale</button>}
          </div>)}
          {cash.approver_name && <small className="satellite-approver">Amministratore ricevente: {cash.approver_name}</small>}
        </article>)}
      </section>
      {satelliteMessage && <div className="settings-user-message" role="status">{satelliteMessage}</div>}
      {satelliteMovementModalOpen && useMovementModalSatellite && mySatellite && <MovementModal
        open
        mode="create"
        origin="satellite"
        status={mySatellite.status}
        initialMovement={normalizeSatelliteMovement({
          date: localDate(),
          direction: 'expense',
          register: 'cash',
          area: activeArea === 'general' ? 'partyhouse' : activeArea,
          allocations: { partyhouse: '', laboratorio: '', mascotte: '' },
          audit: { operatorName: profile.display_name },
        })}
        suppliers={suppliers}
        clients={clients}
        user={profile}
        onClose={() => setSatelliteMovementModalOpen(false)}
        onSubmit={saveSatelliteMovement}
      />}
      {movementEditor && <MovementModal
        open
        mode={movementEditor.cash?.status === 'approved' ? 'detail' : 'edit'}
        origin={movementEditor.origin}
        status={movementEditor.cash?.status || 'official'}
        initialMovement={movementEditor.origin === 'satellite'
          ? normalizeSatelliteMovement({
              ...movementEditor.movement,
              supplierId: movementEditor.movement.supplier_id,
              audit: {
                createdByName: movementEditor.cash.operator_name,
                createdAt: movementEditor.movement.created_at,
                updatedAt: movementEditor.movement.updated_at,
              },
            })
          : normalizeOfficialMovement({
              ...(manualCosts.find((item) => item.id === (movementEditor.movement.originalId || movementEditor.movement.id)) || movementEditor.movement),
            })}
        suppliers={suppliers}
        clients={clients}
        user={profile}
        readOnly={movementEditor.cash?.status === 'approved'}
        onClose={() => setMovementEditor(null)}
        onSubmit={movementEditor.origin === 'satellite' ? saveSatelliteMovementEdit : saveOfficialMovementEdit}
        onOpenSatellite={openSatelliteOrigin}
        onOpenOfficial={(officialId) => {
          const official = manualCosts.find((item) => item.id === officialId);
          if (official) {
            setMovementEditor({ origin: 'official', movement: official });
          }
        }}
      />}
    </div>
  );

  return (
    <div className="cash-page section-page">
      <div className="partyhouse-heading cash-heading">
        <div className="section-hero-icon"><WalletCards size={30} /></div>
        <div className="cash-heading-main"><div className="cash-heading-title"><p className="eyebrow">MOVIMENTI FINANZIARI</p><h1>Cassa</h1></div><div className="all-registers-balances">{cashAreas.map((area) => <div key={area.id} className={`all-registers-balance area-${area.id}`}><span>{area.label}</span><strong>{hideBalances ? '••••••' : money(fixedAreaBalances[area.id])}</strong></div>)}<button className="all-registers-visibility" onClick={() => {
          const next = !hideBalances;
          setHideBalances(next);
          sessionStorage.setItem('cash-hide-total', String(next));
        }} aria-label={hideBalances ? 'Mostra totale saldi' : 'Nascondi totale saldi'}>{hideBalances ? <Eye size={17} /> : <EyeOff size={17} />}</button></div><p>Incassi ripartiti automaticamente</p></div>
      </div>
      <div className="cash-register-area-controls">
      <div className="cash-register-group">
        <label className="cash-multiple-toggle"><input type="checkbox" checked={multipleRegisters} onChange={(event) => {
          const checked = event.target.checked;
          setMultipleRegisters(checked);
          if (checked) setSelectedRegisters([active]);
        }} /><span>Selezione multipla</span></label>
        <nav className="section-tabs cash-register-selector" aria-label="Sezioni cassa">
        {sections.map(({ id, label, icon: TabIcon }) => <button key={id} className={(multipleRegisters ? selectedRegisters.includes(id) : active === id) ? 'active' : ''} onClick={() => {
          if (!multipleRegisters) {
            setActive(id);
            return;
          }
          setSelectedRegisters((current) => current.includes(id)
            ? (current.length > 1 ? current.filter((item) => item !== id) : current)
            : [...current, id]);
          setActive(id);
        }}><TabIcon size={17} /> {label}</button>)}
        </nav>
        <button className="secondary-button satellite-open-button" type="button" onClick={() => setSatelliteView(true)}><WalletCards size={16} /> Casse satellite</button>
      </div>
      <div className="cash-area-group">
        <label className="cash-multiple-toggle"><input type="checkbox" checked={multipleAreas} onChange={(event) => {
          const checked = event.target.checked;
          setMultipleAreas(checked);
          if (checked) setSelectedAreas([activeArea === 'general' ? 'partyhouse' : activeArea]);
        }} /><span>Selezione multipla area</span></label>
        <nav className="cash-area-filter" aria-label="Area gestionale">
        {cashAreas.filter((area) => area.id !== 'general').map((area) => <button type="button" key={area.id} className={`area-${area.id}${(multipleAreas ? selectedAreas.includes(area.id) : activeArea === area.id) ? ' active' : ''}`} onClick={() => {
          if (!multipleAreas) {
            setActiveArea(area.id);
            return;
          }
          setSelectedAreas((current) => current.includes(area.id)
            ? (current.length > 1 ? current.filter((item) => item !== area.id) : current)
            : [...current, area.id]);
          setActiveArea(area.id);
        }}>{area.label}</button>)}
        <div className="cash-area-difference">
          <small>Differenza</small>
          <strong className={periodDifference >= 0 ? 'positive' : 'negative'}>{periodDifference >= 0 ? '+' : '−'} {money(Math.abs(periodDifference))}</strong>
        </div>
        </nav>
      </div>
      </div>
      <section className="clients-folder cash-register">
        <div className="cash-register-toolbar cash-main-toolbar">
          <div className="cash-register-title"><strong>Movimenti {selectedRegisterLabel} · {selectedAreaLabel}</strong></div>
          <div className="cash-register-actions">{selectedRegisterIds.includes('cash') && <button className="secondary-button" type="button" onClick={() => setTransferModal(true)}><Landmark size={16} /> Versamento</button>}<button className="secondary-button cash-new-cost-button" type="button" onClick={openCostModal}><Banknote size={16} /> Nuovo movimento</button><button className="secondary-button cash-print-button" type="button" onClick={() => setPrintView(true)}><Printer size={16} /> Stampa PDF</button></div>
          <div className="period-chip-switch cash-inline-period" aria-label="Periodo visualizzato">
            {[['day', 'Giorno'], ['week', 'Settimana'], ['month', 'Mese'], ['year', 'Anno'], ['custom', period === 'custom' && customFrom && customTo
              ? `${new Date(`${customFrom}T12:00:00`).toLocaleDateString('it-IT')} – ${new Date(`${customTo}T12:00:00`).toLocaleDateString('it-IT')}`
              : 'Personalizzato']].map(([value, label]) => <button type="button" key={value} data-period={value} className={period === value ? 'active' : ''} onClick={() => {
              setPeriod(value);
              if (value === 'custom') setCustomRangeOpen(true);
            }}>{label}</button>)}
          </div>
        </div>
        <div className="cash-register-summary">
          <div><span>Saldo iniziale {selectedAreaLabel}</span><strong>{money(startingBalance)}</strong><small>{selectedRegisterIds.some((id) => opening[id]?.date) ? 'Giacenza iniziale configurata' : 'Giacenza iniziale non configurata'}</small></div>
          <div><span>Entrate</span><strong>{money(income)}</strong><small>{visible.length} movimenti</small></div>
          <div><span>Uscite</span><strong>{money(expenses)}</strong><small>{visible.filter((movement) => movement.amount < 0).length} movimenti</small></div>
          <div className="current-balance"><span>Saldo finale {selectedAreaLabel}</span><strong>{money(balance)}</strong><small>{selectedRegisterLabel}</small></div>
        </div>
        <div className="clients-table-wrap"><table className="clients-table cash-table"><thead><tr><th>Data</th><th>Descrizione</th><th>Tipo</th><th>Entrata</th><th>Uscita</th><th>Azioni</th></tr></thead><tbody>
          {visible.map((movement) => <tr key={movement.id} className={movement.isProvisional ? 'cash-provisional-row' : movement.satelliteCashId ? 'cash-satellite-origin-row' : ''} onClick={() => profile?.role === 'admin' && movement.satelliteCashId && setOfficialMovementDetail(movement)}><td>{movement.date ? new Date(`${movement.date}T12:00:00`).toLocaleDateString('it-IT') : '—'}</td><td>{movement.attachment ? <a className="cash-attachment-link" href={movement.attachment.data} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}><strong>{movement.description}</strong><Paperclip size={13} /></a> : <strong>{movement.description}</strong>}<small>{movementEventReference(movement) || movement.event?.packageName || (movement.satellite_operator ? `Cassa satellite · ${movement.satellite_operator}` : movement.supplier) || (movement.isProvisional ? 'Non incide sul saldo ufficiale fino alla chiusura' : '—')}</small></td><td><span className={`payment-destination${movement.isCost ? ' cash-cost-type' : ''}`}>{movement.type}</span></td><td className="cash-income">{movement.amount >= 0 ? `+ ${money(movement.amount)}` : '—'}</td><td className="cash-expense">{movement.amount < 0 ? `− ${money(-movement.amount)}` : '—'}</td><td className="cash-row-actions">{profile?.role === 'admin' && !movement.event && !movement.isTransfer && !movement.isProvisional && <button type="button" className="secondary-button" onClick={(event) => { event.stopPropagation(); setMovementEditor({ origin: 'official', movement: { ...movement, amount: Math.abs(movement.amount) } }); }}>Modifica</button>}</td></tr>)}
        </tbody></table></div>
        {!visible.length && <div className="clients-empty cash-empty"><div><WalletCards size={25} /></div><strong>Nessun movimento in {selectedRegisterLabel}</strong><p>Non ci sono acconti o saldi in questo periodo.</p></div>}
      </section>
      {officialMovementDetail && <div className="modal-backdrop" role="presentation" onMouseDown={() => setOfficialMovementDetail(null)}>
        <section className="client-modal satellite-origin-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-heading"><div><p className="eyebrow">MOVIMENTO DA CASSA SATELLITE</p><h2>{officialMovementDetail.description}</h2></div><button className="icon-button" type="button" onClick={() => setOfficialMovementDetail(null)} aria-label="Chiudi"><X size={19} /></button></div>
          <div className="satellite-origin-details"><span>Tipo trasferimento<strong>{officialMovementDetail.transferType === 'opening' ? 'Affidamento iniziale' : officialMovementDetail.transferType === 'return' ? 'Rientro fondo' : 'Movimento operativo'}</strong></span><span>Importo<strong>{money(Math.abs(officialMovementDetail.amount))}</strong></span><span>Registro<strong>{officialMovementDetail.destination}</strong></span><span>Operatore<strong>{officialMovementDetail.satellite_operator || '—'}</strong></span></div>
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setOfficialMovementDetail(null)}>Chiudi</button>{profile?.role === 'admin' && <button className="secondary-button" type="button" onClick={() => { setMovementEditor({ origin: 'official', movement: { ...officialMovementDetail, amount: Math.abs(officialMovementDetail.amount) } }); setOfficialMovementDetail(null); }}>Modifica</button>}<button className="primary-button" type="button" onClick={() => openSatelliteOrigin(officialMovementDetail.satelliteCashId)}>Apri Cassa Satellite Origine</button></div>
        </section>
      </div>}
      <div className="cash-exception-totals">
        <button onClick={() => setDetail({ title: 'Sospesi', items: suspended })}><span>Sospesi</span><strong>{money(suspended.reduce((sum, event) => sum + Number(event.settlement.remainder), 0))}</strong><small>Apri dettaglio</small></button>
        <button onClick={() => setDetail({ title: 'Sconti', items: discounts })}><span>Sconti</span><strong>{money(discounts.reduce((sum, event) => sum + Number(event.settlement.remainder), 0))}</strong><small>Apri dettaglio</small></button>
      </div>
      {detail && <div className="modal-backdrop" role="presentation" onMouseDown={() => setDetail(null)}><section className="client-modal cash-detail-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}><div className="modal-heading"><div><p className="eyebrow">MOVIMENTI EVENTO</p><h2>{detail.title}</h2></div><button className="icon-button" onClick={() => setDetail(null)} aria-label="Chiudi"><X size={19} /></button></div>
        {detail.items.map((event) => <article className="cash-detail-row" key={event.id}><div><span>Cliente</span><strong>{event.clientName}</strong></div><div><span>Data</span><strong>{new Date(`${event.date}T12:00:00`).toLocaleDateString('it-IT')}</strong></div><div><span>Pacchetto</span><strong>{event.packageName}</strong></div><div><span>Totale evento</span><strong>{money(event.total)}</strong></div><div><span>{detail.title === 'Sconti' ? 'Sconto' : 'Sospeso'}</span><strong>{money(event.settlement.remainder)}</strong></div></article>)}
        {!detail.items.length && <div className="clients-empty"><strong>Nessun movimento {detail.title.toLowerCase()}</strong></div>}
      </section></div>}
      {costModal && !useMovementModalOfficial && <div className="modal-backdrop" role="presentation" onMouseDown={() => setCostModal(false)}>
        <section className="client-modal cash-cost-modal" role="dialog" aria-modal="true" aria-labelledby="cash-cost-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-heading"><div><p className="eyebrow">{costForm.direction === 'income' ? 'NUOVA ENTRATA' : 'NUOVA USCITA'} · {costForm.destination.toUpperCase()}</p><h2 id="cash-cost-title">Nuovo movimento</h2></div><button type="button" className="icon-button" onClick={() => setCostModal(false)} aria-label="Chiudi"><X size={19} /></button></div>
          <form onSubmit={saveCost}>
            <div className="form-grid">
              <label>Tipo movimento<select value={costForm.direction} onChange={(event) => setCostForm({ ...costForm, direction: event.target.value })}><option value="expense">Uscita</option><option value="income">Entrata</option></select></label>
              <label>Data<input type="date" value={costForm.date} onChange={(event) => setCostForm({ ...costForm, date: event.target.value })} required /></label>
              <label>Registro<select value={costForm.destination} onChange={(event) => setCostForm({ ...costForm, destination: event.target.value })}>{sections.map((section) => <option key={section.id} value={section.label}>{section.label}</option>)}</select></label>
              <label className="full-width">Fornitore<select value={costForm.supplier} onChange={(event) => setCostForm({ ...costForm, supplier: event.target.value })} required><option value="">Seleziona fornitore</option>{['Fornitori', 'Servizi'].map((group) => <optgroup key={group} label={group}>{suppliers.filter((item) => item.group === group).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.company}</option>)}</optgroup>)}</select></label>
              <label className="full-width">Descrizione<input value={costForm.description} onChange={(event) => setCostForm({ ...costForm, description: event.target.value })} placeholder="Fattura, servizio o altra spesa" required /></label>
              <label>Importo (€)<input type="number" min="0.01" step="0.01" value={costForm.amount} onChange={(event) => setCostForm({ ...costForm, amount: event.target.value })} required /></label>
              <label>Allegato <small>PDF o immagine, max 1,5 MB</small><input type="file" accept="application/pdf,image/*" onChange={chooseAttachment} /></label>
              <div className="cash-cost-allocation full-width">
                <div className="cash-cost-allocation-heading"><span>Ripartizione movimento</span><strong>{money(Object.values(costForm.allocations).reduce((sum, value) => sum + Number(value || 0), 0))} / {money(costForm.amount)}</strong></div>
                {cashAreas.filter((area) => area.id !== 'general').map((area) => <label key={area.id}>{area.label}<input type="number" min="0" step="0.01" value={costForm.allocations[area.id]} onChange={(event) => setCostForm((current) => ({ ...current, allocations: { ...current.allocations, [area.id]: event.target.value } }))} placeholder="0,00" /></label>)}
              </div>
              {costForm.attachment && <div className="cash-selected-attachment"><Paperclip size={14} /> <span>{costForm.attachment.name}</span><button type="button" onClick={() => setCostForm({ ...costForm, attachment: null })}>Rimuovi</button></div>}
            </div>
            {!suppliers.length && <p className="form-notice">Aggiungi prima un fornitore in Magazzino oppure un fornitore nei Servizi Esterni.</p>}
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setCostModal(false)}>Annulla</button><button className="primary-button" type="submit" disabled={!suppliers.length}><Plus size={16} /> Salva movimento</button></div>
          </form>
        </section>
      </div>}
      {costModal && useMovementModalOfficial && <MovementModal
        open
        mode="create"
        origin="official"
        initialMovement={normalizeOfficialMovement({
          date: costForm.date,
          register: costForm.destination,
          direction: costForm.direction,
          amount: '',
          area: activeArea === 'general' ? 'partyhouse' : activeArea,
          allocations: { partyhouse: '', laboratorio: '', mascotte: '' },
        })}
        suppliers={suppliers}
        clients={clients}
        user={profile}
        onClose={() => setCostModal(false)}
        onSubmit={saveOfficialMovement}
      />}
      {movementEditor?.origin === 'official' && <MovementModal
        open
        mode="edit"
        origin="official"
        status="official"
        initialMovement={normalizeOfficialMovement(manualCosts.find((item) => item.id === (movementEditor.movement.originalId || movementEditor.movement.id)) || movementEditor.movement)}
        suppliers={suppliers}
        clients={clients}
        user={profile}
        onClose={() => setMovementEditor(null)}
        onSubmit={saveOfficialMovementEdit}
        onOpenSatellite={openSatelliteOrigin}
      />}
      {transferModal && <div className="modal-backdrop" role="presentation" onMouseDown={() => setTransferModal(false)}>
        <section className="client-modal cash-transfer-modal" role="dialog" aria-modal="true" aria-labelledby="cash-transfer-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-heading"><div><p className="eyebrow">CONTANTI → BANCA</p><h2 id="cash-transfer-title">Versamento</h2></div><button type="button" className="icon-button" onClick={() => setTransferModal(false)} aria-label="Chiudi"><X size={19} /></button></div>
          <p className="cash-transfer-help">L’importo verrà registrato automaticamente in uscita dai Contanti e in entrata in Banca.</p>
          <form onSubmit={saveTransfer}>
            <div className="form-grid">
              <label>Data<input type="date" value={transferForm.date} onChange={(event) => setTransferForm({ ...transferForm, date: event.target.value })} required /></label>
              <div className="cash-cost-allocation full-width">
                <div className="cash-cost-allocation-heading"><span>Versamento per reparto</span><strong>{money(Object.values(transferForm.allocations).reduce((sum, value) => sum + Number(value || 0), 0))}</strong></div>
                {cashAreas.filter((area) => area.id !== 'general').map((area) => <label key={area.id}>{area.label}<input type="number" min="0" step="0.01" value={transferForm.allocations[area.id]} onChange={(event) => setTransferForm((current) => ({ ...current, allocations: { ...current.allocations, [area.id]: event.target.value } }))} placeholder="0,00" /></label>)}
              </div>
              <label className="full-width">Note<input value={transferForm.notes} onChange={(event) => setTransferForm({ ...transferForm, notes: event.target.value })} placeholder="Riferimento versamento (facoltativo)" /></label>
            </div>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setTransferModal(false)}>Annulla</button><button className="primary-button" type="submit"><Landmark size={16} /> Registra versamento</button></div>
          </form>
        </section>
      </div>}
      {customRangeOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setCustomRangeOpen(false)}>
        <section className="client-modal cash-custom-range-modal" role="dialog" aria-modal="true" aria-labelledby="cash-custom-range-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-heading"><div><p className="eyebrow">PERIODO PERSONALIZZATO</p><h2 id="cash-custom-range-title">Seleziona le date</h2></div><button type="button" className="icon-button" onClick={() => setCustomRangeOpen(false)} aria-label="Chiudi"><X size={19} /></button></div>
          <div className="cash-custom-range-fields">
            <label>Dal<input type="date" max={customTo || undefined} value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label>
            <label>Al<input type="date" min={customFrom || undefined} value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label>
          </div>
          <div className="modal-actions"><button className="primary-button" type="button" onClick={() => setCustomRangeOpen(false)}>Applica periodo</button></div>
        </section>
      </div>}
      {printView && <div className="modal-backdrop no-print-backdrop cash-print-backdrop" role="presentation" onMouseDown={() => setPrintView(false)}>
        <section className="cash-print-sheet" role="dialog" aria-modal="true" aria-label="Registro di cassa" onMouseDown={(event) => event.stopPropagation()}>
          <div className="cash-print-actions no-print"><button type="button" className="secondary-button" onClick={() => setPrintView(false)}>Chiudi</button><button type="button" className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div>
          <header className="cash-print-header">
            <div className="cash-print-title"><span>GESTIONALE</span><h2>REGISTRO DI CASSA</h2></div>
            <div className="cash-print-logo"><img src="/partyhouse-eventi-logo.png" alt="Party House Eventi" /></div>
          </header>
          <div className="cash-print-filters">
            <div><span>Periodo</span><strong>{validRange ? `${new Date(`${range.from}T12:00:00`).toLocaleDateString('it-IT')} – ${new Date(`${range.to}T12:00:00`).toLocaleDateString('it-IT')}` : 'Intervallo non valido'}</strong></div>
            <div><span>Registri</span><strong>{multipleRegisters ? `Selezione multipla: ${selectedRegisterLabel}` : selectedRegisterLabel}</strong></div>
            <div><span>Aree</span><strong>{multipleAreas ? `Selezione multipla: ${selectedAreaLabel}` : selectedAreaLabel}</strong></div>
          </div>
          <div className="cash-print-summary">
            <div><span>Saldo iniziale</span><strong>{money(startingBalance)}</strong></div>
            <div><span>Entrate</span><strong>{money(income)}</strong></div>
            <div><span>Uscite</span><strong>{money(expenses)}</strong></div>
            <div><span>Saldo finale</span><strong>{money(balance)}</strong></div>
          </div>
          <table className="cash-print-table">
            <thead><tr><th>Data</th><th>Descrizione</th><th>Registro</th><th>Area</th><th>Entrata</th><th>Uscita</th></tr></thead>
            <tbody>{visible.map((movement) => <tr key={`print-${movement.id}`}><td>{movement.date ? new Date(`${movement.date}T12:00:00`).toLocaleDateString('it-IT') : '—'}</td><td>{movement.description}{movementEventReference(movement) && <small className="cash-print-reference">{movementEventReference(movement)}</small>}</td><td>{movement.destination}</td><td>{cashAreas.find((area) => area.id === movement.area)?.label || '—'}</td><td>{movement.amount >= 0 ? money(movement.amount) : '—'}</td><td>{movement.amount < 0 ? money(-movement.amount) : '—'}</td></tr>)}</tbody>
          </table>
          {!visible.length && <p className="cash-print-empty">Nessun movimento nel periodo selezionato.</p>}
          <footer>Documento generato il {new Date().toLocaleString('it-IT')} · Registro di Cassa</footer>
        </section>
      </div>}
    </div>
  );
}

export default Cash;
import { randomUUID } from '../../uuid';
