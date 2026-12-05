import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  DoorOpen,
  Pencil,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  EVENT_BOOKINGS_KEY,
  eventBookingType,
  getLocalDateKey,
  getSlotEnd,
  millisecondsUntilNextLocalMidnight,
  readEventBookings,
  readEventSettings,
  timeToMinutes,
} from '../../eventConfig';
import { synchronizeEventWarehouse } from '../../eventWarehouse';
import { ClientModal } from './index';
import InvitationEditor from './InvitationEditor';

const rooms = ['Fenice', 'Event'];
const weekDays = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(value || 0);
const cateringGroupFor = (item) => {
  const text = [
    item.selectedName,
    item.displayName,
    item.name,
    item.category,
    item.categoryName,
    item.detail,
    item.categoryText,
  ].filter(Boolean).join(' ').toLocaleLowerCase('it');
  if (text.includes('nutella') || text.includes('panino nutella')) return 'children';
  if (text.includes('pasticceria') || text.includes('torta') || text.includes('tranci') || text.includes('pizza')) return 'adults';
  if (text.includes('tavola calda')) return 'split';
  return 'adults';
};

export function EventPrintModal({ event, onClose }) {
  const printDocumentRef = useRef(null);
  const formatDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('it-IT') : '—';
  const client = (() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-clients') ?? '[]').find((item) => item.id === event.clientId);
    } catch {
      return null;
    }
  })();
  const packageDefinition = (() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-packages') ?? '[]').find((item) => item.id === event.packageId);
    } catch {
      return null;
    }
  })();
  const packageDescription = event.packageDescription || packageDefinition?.longDescription || '';
  const [descriptionOnSecondPage, setDescriptionOnSecondPage] = useState(false);
  useLayoutEffect(() => {
    if (!packageDescription || !printDocumentRef.current) return;
    const documentHeight = printDocumentRef.current.scrollHeight;
    const printablePageHeight = 267 * 96 / 25.4;
    const continuationNoteHeight = 32;
    setDescriptionOnSecondPage(documentHeight + continuationNoteHeight > printablePageHeight);
  }, [event.id, packageDescription]);
  const printEvent = () => window.print();
  const externalServices = (() => {
    try {
      return JSON.parse(localStorage.getItem('external-services') ?? '[]');
    } catch {
      return [];
    }
  })();
  const extras = event.extras || [];
  const deposits = event.deposits || [];
  const depositsPaid = deposits.reduce((sum, deposit) => sum + Number(deposit.amount || 0), 0);
  const settlementPaid = Number(event.settlement?.amount || 0);
  const totalPaid = depositsPaid + settlementPaid;
  const packageItems = event.packageItems || [];
  const packageItemBaseQuantity = (item) => {
    const basis = item.calculationBasis || 'Una tantum';
    const quantity = Number(item.quantity || 0);
    if (basis === 'A persona') return quantity * Number(event.includedGuests || 0);
    if (basis === 'A bambino') return quantity * Number(event.includedChildren || 0);
    if (basis === 'Ad adulto') return quantity * Number(event.includedAdults || 0);
    return quantity;
  };
  const packageItemTotalQuantity = (item) => Math.round((
    packageItemBaseQuantity(item)
    + Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
    + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0)
  ) * 1000) / 1000;
  const printQuantityLabel = (value, unit) => {
    const normalizedUnit = String(unit || '').trim().toLocaleLowerCase('it');
    const quantity = Number(value || 0);
    if (normalizedUnit.includes('una tantum')) return '';
    if (normalizedUnit === 'pz' && Math.abs(quantity - 1) < 0.000001) return '';
    const formatted = normalizedUnit === 'pz' ? Math.round(quantity).toLocaleString('it-IT') : quantityText(quantity);
    return `${formatted}${unit ? ` ${unit}` : ''}`;
  };
  const printQuantitySuffix = (value, unit) => {
    const label = printQuantityLabel(value, unit);
    return label ? ` · ${label}` : '';
  };
  const formatPackageItem = (item) => {
    const allocations = item.selectedAllocations?.filter((allocation) => Number(allocation.quantity || 0) > 0) || [];
    const expectedTotal = packageItemTotalQuantity(item);
    if (allocations.length) {
      const allocationBase = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
      const scale = allocationBase > 0 ? expectedTotal / allocationBase : 1;
      return allocations.map((allocation) => {
        const quantity = Math.round(Number(allocation.quantity || 0) * scale * 1000) / 1000;
        const quantityLabel = printQuantityLabel(quantity, item.unit);
        return `${allocation.name}${quantityLabel ? `: ${quantityLabel}` : ''}${allocation.personalization ? ` — ${allocation.personalization}` : ''}`;
      }).join(' · ');
    }
    if (item.composable && item.components?.length) {
      return item.components.map((piece) => {
        const quantity = Number(piece.quantity || 0) * packageItemBaseQuantity(item)
          + Number(piece.extraChildQuantity || 0) * Number(event.extraChildren || 0)
          + Number(piece.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
        const quantityLabel = printQuantityLabel(quantity, piece.unit);
        return `${piece.description}${quantityLabel ? `: ${quantityLabel}` : ''}`;
      }).join(' · ');
    }
    return `${printQuantityLabel(expectedTotal, item.unit)}${item.personalization ? ` — ${item.personalization}` : ''}`;
  };
  const printableItems = [
    ...packageItems.map((item) => ({
      ...item,
      displayName: item.selectedName || item.name,
      displayQuantity: formatPackageItem(item),
      displayNote: String(item.personalization || '').trim(),
      isExtra: false,
    })),
    ...extras.map((item) => ({
      ...item,
      displayName: item.name,
      displayQuantity: printQuantityLabel(item.quantity, item.unit),
      displayNote: String(item.personalization || '').trim(),
      isExtra: true,
    })),
  ];
  const enrichedItems = printableItems.map((item) => {
    const serviceId = item.itemId || item.selectedSourceId || item.sourceId;
    const service = externalServices.find((entry) => entry.id === serviceId);
    return {
      ...item,
      externalService: service,
      categoryText: [
        item.category,
        item.categoryName,
        service?.category,
        service?.categoryName,
        service?.service,
        service?.subcategory,
      ].filter(Boolean).join(' ').toLocaleLowerCase('it'),
    };
  });
  const itemSearchText = (item) => [
    item.displayName,
    item.name,
    item.category,
    item.categoryName,
    item.detail,
    item.categoryText,
  ].filter(Boolean).join(' ').toLocaleLowerCase('it');
  const matchesItem = (item, terms) => terms.some((term) => itemSearchText(item).includes(term));
  const isExternalAnimation = (item) => {
    const serviceCategory = String(item.externalService?.category || '').toLocaleLowerCase('it');
    return serviceCategory === 'animation' || (
      item.source === 'external'
      && String(item.category || '').toLocaleLowerCase('it') === 'animation'
    );
  };
  const isApericena = (item) => matchesItem(item, ['apericena', 'apericana']);
  const visibleItems = enrichedItems.filter((item) => !isExternalAnimation(item));
  const hasApericena = visibleItems.some(isApericena);
  const detailItems = visibleItems.filter((item) => !isApericena(item));
  const normalizePrintItemName = (value) => String(value || '').trim().toLocaleLowerCase('it');
  const specialType = (item) => {
    if (matchesItem(item, ['nutella', 'panino nutella'])) return 'nutella';
    if (matchesItem(item, ['torta', 'pasticceria', 'dolce'])) return 'pastry';
    if (matchesItem(item, ['gadget', 'bomboniera'])) return 'gadget';
    if (matchesItem(item, ['mascotte', 'mascota', 'paw patrol', 'personaggio'])) return 'mascot';
    if (matchesItem(item, ['spettacolo', 'spettacoli', 'animazione', 'show'])) return 'show';
    if (matchesItem(item, ['zucchero filato', 'zucchero'])) return 'candy';
    return '';
  };
  const isCatering = (item) => !specialType(item) && (
    matchesItem(item, ['catering'])
    || item.externalService?.category === 'catering'
  );
  const cateringAdults = detailItems.filter((item) => isCatering(item) && item.calculationBasis !== 'A bambino');
  const cateringChildren = detailItems.filter((item) => isCatering(item) && item.calculationBasis === 'A bambino');
  const specialSections = [
    ['Torta / Pasticceria', detailItems.filter((item) => specialType(item) === 'pastry')],
    ['Panino Nutella', detailItems.filter((item) => specialType(item) === 'nutella')],
    ['Gadget', detailItems.filter((item) => specialType(item) === 'gadget')],
    ['Spettacoli', detailItems.filter((item) => specialType(item) === 'show')],
    ['Mascotte', detailItems.filter((item) => specialType(item) === 'mascot')],
    ['Zucchero Filato', detailItems.filter((item) => specialType(item) === 'candy')],
  ];
  const otherItems = detailItems.filter((item) => !isCatering(item) && !specialType(item));
  const packageCateringItems = detailItems.filter((item) => !item.isExtra && isCatering(item));
  const packageSpecialItems = detailItems.filter((item) => !item.isExtra && specialType(item));
  const packagePrintItems = detailItems.filter((item) => !item.isExtra);
  const addedPrintItems = detailItems.filter((item) => item.isExtra);
  const packageGuestExtraItems = packagePrintItems
    .map((item) => ({
      ...item,
      extraQuantity: Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
        + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0),
    }))
    .filter((item) => item.extraQuantity > 0);
  const packageExtraChildPrice = Number(event.extraChildPrice ?? packageDefinition?.extraChildPrice ?? 0);
  const packageExtraAdultPrice = Number(event.extraAdultPrice ?? packageDefinition?.extraAdultPrice ?? 0);
  const printAllocationSplit = (allocations, includedTotal, rowsExtra) => {
    let remaining = Math.max(0, Number(includedTotal || 0));
    return allocations.map((allocation) => {
      const extraQuantity = rowsExtra
        .filter((extra) => (extra.itemId || normalizePrintItemName(extra.name)) === (allocation.sourceId || normalizePrintItemName(allocation.name)))
        .reduce((sum, extra) => sum + Number(extra.quantity || 0), 0);
      const desired = Number(allocation.quantity || 0) + extraQuantity;
      const included = Math.min(desired, remaining);
      remaining = Math.max(0, remaining - included);
      return {
        ...allocation,
        desired,
        included,
        extra: Math.max(0, desired - included),
      };
    });
  };
  const cateringPackageOwnerFor = (item) => {
    if (!item.isExtra) return null;
    const extraKey = item.itemId || normalizePrintItemName(item.displayName || item.name);
    const owners = packagePrintItems.filter((candidate) => {
      const allocations = [
        ...(candidate.selectedAllocationsChildren || []),
        ...(candidate.selectedAllocationsAdults || []),
        ...(candidate.selectedAllocations || []),
      ];
      return allocations.some((allocation) =>
        allocation.sourceId === extraKey
        || normalizePrintItemName(allocation.name) === normalizePrintItemName(item.displayName || item.name),
      );
    });
    return owners.find((candidate) => cateringGroupFor(candidate) === 'split')
      || owners[0]
      || packagePrintItems.find((candidate) => cateringGroupFor(candidate) === 'split'
        && normalizePrintItemName(item.detail).includes(normalizePrintItemName(candidate.categoryName || candidate.displayName || candidate.name)))
      || null;
  };
  const explicitCateringExtras = detailItems.filter((item) => item.isExtra && (
    cateringPackageOwnerFor(item)
    || isCatering(item)
    || ['nutella', 'pastry'].includes(specialType(item))
  ));
  const extraCateringGroup = (item) => {
    const owner = cateringPackageOwnerFor(item);
    const destination = cateringGroupFor(owner || item);
    if (destination !== 'split') return destination;
    const childrenExtra = Number(event.extraChildren || 0);
    const adultsExtra = Number(event.extraAdults || 0);
    if (childrenExtra > 0 && adultsExtra === 0) return 'children';
    if (adultsExtra > 0 && childrenExtra === 0) return 'adults';
    return item.extraGroup || item.__extraGroup || (childrenExtra >= adultsExtra ? 'children' : 'adults');
  };
  const cateringExtraGroups = {
    children: explicitCateringExtras.filter((item) => extraCateringGroup(item) === 'children'),
    adults: explicitCateringExtras.filter((item) => extraCateringGroup(item) === 'adults'),
  };
  const normalizedCateringExtras = (group) => {
    const rows = cateringExtraGroups[group];
    if (!rows.length) return [];
    const owner = cateringPackageOwnerFor(rows[0]);
    if (!owner || cateringGroupFor(owner) !== 'split') return rows;
    const groupedField = group === 'children' ? owner.selectedAllocationsChildren : owner.selectedAllocationsAdults;
    const allocations = Array.isArray(groupedField) ? groupedField : owner.selectedAllocations || [];
    const split = printAllocationSplit(allocations, cateringItemQuantityFor(owner, group), rows);
    return split
      .filter((allocation) => allocation.extra > 0)
      .map((allocation) => {
        const matching = rows.find((row) => (row.itemId || normalizePrintItemName(row.name)) === (allocation.sourceId || normalizePrintItemName(allocation.name)));
        return {
          ...(matching || {}),
          rowId: matching?.rowId || `print-extra-${group}-${allocation.sourceId || allocation.name}`,
          source: matching?.source || 'listino',
          itemId: allocation.sourceId,
          name: allocation.name,
          unit: owner.unit || matching?.unit || '',
          quantity: allocation.extra,
          unitPrice: matching?.unitPrice || 0,
          lineTotal: Number(matching?.unitPrice || 0) * allocation.extra,
          isExtra: true,
        };
      });
  };
  const originalCateringExtrasTotal = explicitCateringExtras.reduce(
    (sum, extra) => sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)),
    0,
  );
  const normalizedCateringExtrasTotal = [...normalizedCateringExtras('children'), ...normalizedCateringExtras('adults')].reduce(
    (sum, extra) => sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)),
    0,
  );
  const printedEventTotal = Number(event.total || 0) - originalCateringExtrasTotal + normalizedCateringExtrasTotal;
  const paymentBalance = Math.max(0, printedEventTotal - totalPaid);
  const explicitCateringExtraIds = new Set(explicitCateringExtras.map((item) => item.rowId || item.id));
  const cateringPrintItems = detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id)
    && (isCatering(item) || ['nutella', 'pastry'].includes(specialType(item))));
  function cateringItemQuantityFor(item, group) {
    const destination = cateringGroupFor(item);
    if (destination === 'children') {
      return group === 'children' ? packageItemTotalQuantity(item) : 0;
    }
    if (destination === 'adults') {
      return group === 'adults' ? packageItemTotalQuantity(item) : 0;
    }
    const basis = item.calculationBasis || 'Una tantum';
    const includedTotal = Number(event.includedGuests || 0);
    const cateringIncludedChildren = Math.min(
      includedTotal,
      Number(event.childrenCount || 0),
    );
    const cateringIncludedAdults = Math.max(
      0,
      includedTotal - cateringIncludedChildren,
    );
    const cateringExtraChildren = Math.max(
      0,
      Number(event.childrenCount || 0) - cateringIncludedChildren,
    );
    const cateringExtraAdults = Math.max(
      0,
      Number(event.adultsCount || 0) - cateringIncludedAdults,
    );
    const childBase = group === 'children' ? cateringIncludedChildren : 0;
    const adultBase = group === 'adults' ? cateringIncludedAdults : 0;
    const childIncrement = Number(item.extraChildQuantity || 0);
    const adultIncrement = Number(item.extraAdultQuantity || 0);
    let base = Number(item.quantity || 0);
    if (basis === 'A persona') base *= childBase + adultBase;
    if (basis === 'A bambino') base *= childBase;
    if (basis === 'Ad adulto') base *= adultBase;
    if (basis === 'Una tantum') {
      const includedForGroup = group === 'children'
        ? cateringIncludedChildren
        : cateringIncludedAdults;
      base *= includedTotal > 0 ? includedForGroup / includedTotal : 0;
    }
    return Math.round((
      base
      + (group === 'children'
        ? childIncrement * cateringExtraChildren
        : adultIncrement * cateringExtraAdults)
    ) * 1000) / 1000;
  }
  const isCateringChildItem = (item) => ['children', 'split'].includes(cateringGroupFor(item));
  const isCateringAdultItem = (item) => ['adults', 'split'].includes(cateringGroupFor(item));
  const cateringChildrenItems = cateringPrintItems.filter(isCateringChildItem);
  const cateringAdultsItems = cateringPrintItems.filter(isCateringAdultItem);
  const cateringPrintQuantity = (item, group) => {
    const isPieces = String(item.unit || '').toLocaleLowerCase('it') === 'pz';
    const formatQuantity = (value) => printQuantityLabel(value, item.unit);
    if (cateringGroupFor(item) !== 'split') {
      if (!isPieces) return item.displayQuantity;
      return formatQuantity(cateringItemQuantityFor(item, group));
    }
    const groupedField = group === 'children' ? item.selectedAllocationsChildren : item.selectedAllocationsAdults;
    if (!Array.isArray(groupedField)) {
      const quantityLabel = formatQuantity(cateringItemQuantityFor(item, group));
      return `${item.categoryName || item.displayName || 'Tavola calda'}${quantityLabel ? `: ${quantityLabel}` : ''}`;
    }
    const allocations = groupedField.filter((allocation) => Number(allocation.quantity || 0) > 0);
    if (!allocations.length) {
      return formatQuantity(cateringItemQuantityFor(item, group));
    }
    const allocationTotal = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
    const groupTotal = cateringItemQuantityFor(item, group);
    const scaled = allocations.map((allocation, index) => {
      const raw = allocationTotal > 0 ? Number(allocation.quantity || 0) * groupTotal / allocationTotal : 0;
      return { allocation, index, raw, quantity: isPieces ? Math.floor(raw) : raw };
    });
    if (isPieces) {
      const remaining = Math.max(0, Math.round(groupTotal) - scaled.reduce((sum, entry) => sum + entry.quantity, 0));
      [...scaled]
        .sort((a, b) => (b.raw - b.quantity) - (a.raw - a.quantity))
        .slice(0, remaining)
        .forEach((entry) => { entry.quantity += 1; });
    }
    return scaled.map(({ allocation, quantity }) => {
      const quantityLabel = formatQuantity(quantity);
      return `${allocation.name}${quantityLabel ? `: ${quantityLabel}` : ''}`;
    }).join(' · ');
  };
  const cateringPrintDetails = (item, group) => {
    const groupedField = group === 'children' ? item.selectedAllocationsChildren : item.selectedAllocationsAdults;
    const allocations = (Array.isArray(groupedField)
      ? groupedField
      : item.selectedAllocations || []
    ).filter((allocation) => Number(allocation.quantity || 0) > 0);
    if (!allocations.length) return [];
    const total = cateringItemQuantityFor(item, group);
    const allocationTotal = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
    const isPieces = String(item.unit || '').toLocaleLowerCase('it') === 'pz';
    const values = printAllocationSplit(allocations, total, explicitCateringExtras.filter((extra) => extraCateringGroup(extra) === group)).map((allocation) => ({
      name: allocation.name,
      personalization: allocation.personalization || '',
      raw: allocation.included,
    }));
    values.forEach((entry) => { entry.quantity = isPieces ? Math.floor(entry.raw) : entry.raw; });
    if (isPieces) {
      const remaining = Math.max(0, Math.round(total) - values.reduce((sum, entry) => sum + entry.quantity, 0));
      [...values]
        .sort((a, b) => (b.raw - b.quantity) - (a.raw - a.quantity))
        .slice(0, remaining)
        .forEach((entry) => { entry.quantity += 1; });
    }
    return values;
  };
  const includedItemLabel = (item) => item.isExtra
    ? money(Number(item.unitPrice || 0) * Number(item.quantity || 0))
    : '';
  const paymentMethodLabel = (destination) => String(destination || '').toLocaleLowerCase('it') === 'banca'
    ? 'Bancomat'
    : 'Contanti';
  const optionalSectionFor = (item) => {
    const direct = specialType(item);
    if (direct) return direct;
    if (!item.isExtra) return 'varie';
    const packageOwner = cateringPackageOwnerFor(item);
    return specialType(packageOwner || item) || 'varie';
  };
  const optionalPrintSections = [
    ['Spettacoli', detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id) && optionalSectionFor(item) === 'show')],
    ['Mascotte', detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id) && optionalSectionFor(item) === 'mascot')],
    ['Gadget', detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id) && optionalSectionFor(item) === 'gadget')],
    ['Zucchero Filato', detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id) && optionalSectionFor(item) === 'candy')],
    ['Varie', detailItems.filter((item) => !explicitCateringExtraIds.has(item.rowId || item.id) && optionalSectionFor(item) === 'varie' && !isCatering(item))],
  ];
  const itemOriginLabel = (item) => item.source === 'listino'
    ? 'Listino PartyHouse'
    : item.source === 'manual'
      ? 'Voce manuale aggiunta'
      : item.isExtra
        ? 'Voce aggiunta'
        : 'Pacchetto';
  const printItemGroups = (items) => {
    const rows = items.flatMap((item) => {
      const allocations = [
        ...(item.selectedAllocationsChildren || []),
        ...(item.selectedAllocationsAdults || []),
      ];
      const selected = allocations.length ? allocations : item.selectedAllocations || [];
      if (!item.isExtra && selected.length) {
        return selected
          .filter((allocation) => Number(allocation.quantity || 0) > 0)
          .map((allocation) => ({
            key: allocation.sourceId || normalizePrintItemName(allocation.name),
            name: allocation.name,
            quantity: Number(allocation.quantity || 0),
            unit: item.unit || allocation.unit || '',
            included: true,
            price: 0,
            note: allocation.personalization || '',
            origin: itemOriginLabel(item),
          }));
      }
      const quantity = item.isExtra
        ? Number(item.quantity || 0)
        : packageItemTotalQuantity(item);
      const displayNote = String(item.displayNote || '').replace(/\bListino\s*[·-]\s*\w+\b/gi, '').trim();
      return [{
        key: item.itemId || item.sourceId || item.selectedSourceId || normalizePrintItemName(item.displayName || item.name),
        name: item.displayName || item.name,
        quantity,
        unit: item.unit || '',
        included: !item.isExtra,
        price: item.isExtra ? Number(item.lineTotal || Number(item.unitPrice || 0) * Number(item.quantity || 0)) : 0,
        note: displayNote || item.personalization || '',
        origin: itemOriginLabel(item),
      }];
    });
    return rows.reduce((groups, row) => {
      const existing = groups.find((group) => group.key === row.key);
      if (existing) {
        existing.rows.push(row);
      } else {
        groups.push({ key: row.key, name: row.name, unit: row.unit, rows: [row] });
      }
      return groups;
    }, []);
  };
  const renderPrintItemGroups = (items, label) => printItemGroups(items).map((group) => {
    const total = group.rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
    const unit = group.unit || group.rows[0]?.unit || '';
    const visibleDetails = group.rows.filter((row) => !row.included || group.rows.length > 1 || Boolean(row.note));
    return <div className="event-print-item-group" key={`${label}-${group.key}`}>
      <p><strong>{group.name}</strong>{printQuantitySuffix(total, unit)}</p>
      {visibleDetails.length > 0 && <div className="event-print-item-details">{visibleDetails.map((row, index) => <small key={`${group.key}-${index}`}>
        {(!row.included || group.rows.length > 1) ? printQuantityLabel(row.quantity, unit) : ''}
        {row.included ? '' : <> · <span className="event-print-extra-price">EXTRA {money(row.price)}</span></>}
        {row.note ? `${(!row.included || group.rows.length > 1) ? ' — ' : ''}${row.note}` : ''}
      </small>)}</div>}
    </div>;
  });
  const renderPrintHeader = (primary = false) => <header className="event-print-header">
    <div className="event-print-logo"><img src="/partyhouse-eventi-logo.png" alt="Party House Eventi" /></div>
    <div><p className="eyebrow">RIEPILOGO PRENOTAZIONE</p><h1 id={primary ? 'event-print-title' : undefined}>Scheda Evento</h1><span>Documento cliente</span></div>
    <div className="event-print-status">{event.settlement?.registered ? 'CONFERMATO' : 'PRENOTAZIONE'}</div>
    <section className="event-print-hero">
      <div><span>Data</span><strong>{formatDate(event.date)}</strong></div>
      <div><span>Orario</span><strong>{event.start} – {event.startEnd || getSlotEnd(event.start, event.duration)}</strong></div>
      <div><span>Sala</span><strong>{event.room}</strong></div>
      <div><span>Festeggiato</span><strong>{[event.celebrantFirstName, event.celebrantLastName].filter(Boolean).join(' ') || '—'}</strong></div>
      <div><span>Tipo evento</span><strong>{event.eventType || '—'}</strong></div>
      <div><span>Tema</span><strong>{event.theme || '—'}</strong></div>
    </section>
  </header>;

  return (
    <div className="modal-backdrop no-print-backdrop event-print-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="event-print-sheet" role="dialog" aria-modal="true" aria-labelledby="event-print-title" onMouseDown={(clickEvent) => clickEvent.stopPropagation()}>
        <div className="print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={printEvent}><Printer size={16} /> Stampa / Salva PDF</button></div>
        <div className={`event-print-document ${descriptionOnSecondPage ? 'event-print-description-on-second-page' : ''}`} ref={printDocumentRef}>
        {renderPrintHeader(true)}
        <section className="event-print-package-summary">
          <h2>Pacchetto scelto</h2>
          <div className="event-print-package-summary-grid">
            <div><span>Pacchetto</span><strong className="event-print-package-key-value">{event.packageName || '—'}</strong></div>
            <div className="event-print-package-price"><span>Prezzo pacchetto</span><strong className="event-print-package-key-value">{money(event.packagePrice)}</strong></div>
            <div><span className="event-print-package-label-wrap">Persone<br />comprese</span><strong className="event-print-package-key-value">{event.includedGuests ?? '—'}</strong></div>
            <div><span>Numero invitati</span><strong>{event.childrenCount ?? 0} bambini · {event.adultsCount ?? 0} adulti</strong></div>
            <div><span>Invitati extra</span><strong>{event.extraChildren ?? 0} bambini · {event.extraAdults ?? 0} adulti</strong></div>
          </div>
          {packageDescription && !descriptionOnSecondPage && <div className="event-print-package-summary-description">
            <span>Descrizione dettagliata del Pacchetto</span>
            <p>{packageDescription}</p>
          </div>}
        </section>
        <section className="event-print-catering-summary">
          <section className="event-print-guest-extras">
            <h2>Invitati extra</h2>
            <div>
              <p><strong>Bambini extra</strong> · {event.extraChildren ?? 0} × {money(packageExtraChildPrice)}</p>
              <p><strong>Adulti extra</strong> · {event.extraAdults ?? 0} × {money(packageExtraAdultPrice)}</p>
              <p className="event-print-section-total"><strong>Totale invitati extra</strong> · <span className="event-print-extra-cost">EXTRA {money(event.includedGuestCharge)}</span></p>
            </div>
          </section>
          <section className="event-print-catering-block">
            <h2>Servizio Catering</h2>
            <div className="event-print-catering-columns">
              {[['Catering Bambini', cateringChildrenItems], ['Catering Adulti', cateringAdultsItems]].map(([label, items]) => <div key={label}>
                <h3>{label}</h3>
                {label === 'Catering Adulti' && hasApericena && <p><strong>Apericena per {event.adultsCount ?? 0} invitati adulti</strong></p>}
                {items.map((item) => {
                  const group = label === 'Catering Bambini' ? 'children' : 'adults';
                  const details = cateringPrintDetails(item, group);
                  const quantity = cateringItemQuantityFor(item, group);
                  return <div className="event-print-catering-line" key={item.id || item.rowId}>
                    <p><strong>{item.displayName}</strong>{printQuantitySuffix(quantity, item.unit)}{item.displayNote ? ` — ${item.displayNote}` : ''}{includedItemLabel(item) && <> · <span className="event-print-extra-price">EXTRA {includedItemLabel(item)}</span></>}</p>
                    {details.length > 0 && <div className="event-print-catering-details">{details.map((detail) => <small key={detail.name}>{detail.name}{printQuantityLabel(detail.quantity, item.unit) ? `: ${printQuantityLabel(detail.quantity, item.unit)}` : ''}{detail.personalization ? ` — ${detail.personalization}` : ''}</small>)}</div>}
                  </div>;
                })}
                {normalizedCateringExtras(label === 'Catering Bambini' ? 'children' : 'adults').length > 0 && <div className="event-print-catering-extra">
                  <strong>Extra Tavola Calda</strong>
                  {printItemGroups(normalizedCateringExtras(label === 'Catering Bambini' ? 'children' : 'adults')).map((group) => <p key={group.key}>
                    {group.name}{printQuantitySuffix(group.rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0), group.unit)}
                    {' · '}<span className="event-print-extra-price">EXTRA {money(group.rows.reduce((sum, row) => sum + Number(row.price || 0), 0))}</span>
                  </p>)}
                </div>}
                {!items.length && !(label === 'Catering Adulti' && hasApericena) && <p className="event-print-empty">NON PREVISTO</p>}
              </div>)}
            </div>
          </section>
          <div className="event-print-optional-sections">
            {optionalPrintSections.map(([label, items]) => <section key={label}>
              <h2>{label}</h2>
              {renderPrintItemGroups(items, label)}
              {!items.length && <p className="event-print-empty">NON PREVISTO</p>}
            </section>)}
          </div>
          <section className="event-print-payments-summary">
            <h2>Pagamenti</h2>
            <div className="event-print-payments-grid">
              <div>
                <h3>Acconti e saldo</h3>
                {deposits.map((deposit) => <p key={deposit.id}><strong>{formatDate(deposit.date)}</strong> · Acconto · {money(deposit.amount)} · {paymentMethodLabel(deposit.destination)}</p>)}
                {event.settlement?.amount > 0 && <p><strong>{formatDate(event.settlement.date)}</strong> · Saldo · {money(event.settlement.amount)} · {paymentMethodLabel(event.settlement.destination)}</p>}
                {!deposits.length && !Number(event.settlement?.amount || 0) && <p className="event-print-empty">NESSUN PAGAMENTO REGISTRATO</p>}
              </div>
              <div className="event-print-payments-totals">
                <p><span>Totale evento</span><strong>{money(printedEventTotal)}</strong></p>
                <p><span>Acconti</span><strong>{money(totalPaid)}</strong></p>
                <p className="event-print-payment-balance"><span>Saldo residuo</span><strong>{money(paymentBalance)}</strong></p>
              </div>
            </div>
          </section>
          {descriptionOnSecondPage && <div className="event-print-continues-note">SEGUE DESCRIZIONE PACCHETTO SCELTO · <strong>{event.packageName || 'PACCHETTO'}</strong></div>}
        </section>
        {descriptionOnSecondPage && packageDescription && <section className="event-print-continuation-page">
          {renderPrintHeader()}
          <div className="event-print-package-summary-description">
            <div className="event-print-package-summary-description-heading">
              <span>Descrizione dettagliata del Pacchetto</span>
              <strong>{event.packageName || 'PACCHETTO'}</strong>
            </div>
            <p>{packageDescription}</p>
          </div>
        </section>}
        <div className="event-print-columns">
          <section className="event-print-block">
            <h2>Cliente</h2>
            <dl><div><dt>Nominativo</dt><dd>{event.clientName || '—'}</dd></div><div><dt>Telefono</dt><dd>{client?.phone1 || '—'}{client?.phone2 ? ` · ${client.phone2}` : ''}</dd></div><div><dt>Email</dt><dd>{client?.email || '—'}</dd></div><div><dt>Indirizzo</dt><dd>{[client?.address, client?.city, client?.province, client?.postalCode].filter(Boolean).join(', ') || '—'}</dd></div></dl>
          </section>
          <section className="event-print-block">
            <h2>Pacchetto e invitati</h2>
            <dl><div><dt>Pacchetto</dt><dd>{event.packageName || '—'}</dd></div><div><dt>Compresi</dt><dd>{event.includedGuests ?? '—'} persone</dd></div><div><dt>Invitati reali</dt><dd>{event.childrenCount ?? 0} bambini · {event.adultsCount ?? 0} adulti</dd></div><div><dt>Extra</dt><dd>{event.extraChildren ?? 0} bambini · {event.extraAdults ?? 0} adulti</dd></div></dl>
          </section>
        </div>
        <section className="event-print-block event-print-description">
          <h2>Descrizione dell'evento</h2>
          <p>{event.packageDescription || packageDefinition?.longDescription || '—'}</p>
        </section>
        <section className="event-print-package-items">
          <div className="event-print-package-grid event-print-catering-grid">
            {[['Catering Bambini', cateringChildren], ['Catering Adulti', cateringAdults]].map(([label, items]) => <section key={label}>
              <h3>{label}</h3>
              {label === 'Catering Adulti' && hasApericena && <div><strong>Apericena come da pacchetto</strong><p>Per {event.adultsCount ?? 0} invitati adulti</p></div>}
              {items.map((item) => <div key={item.id || item.rowId}><strong>{item.displayName}</strong><p>{item.displayQuantity}{item.isExtra && item.displayNote ? ` — ${item.displayNote}` : ''}</p></div>)}
              {!items.length && !(label === 'Catering Adulti' && hasApericena) && <p className="event-print-empty">NON PREVISTO</p>}
            </section>)}
          </div>
        </section>
        <section className="event-print-block event-print-extra-guests">
          <h2>Invitati extra</h2>
          <div className="event-print-extra-grid">
            <div><span>Bambini</span><strong>{event.extraChildren ?? 0}</strong><small>{packageExtraChildPrice ? `${money(packageExtraChildPrice)} cad.` : 'Prezzo non impostato'}</small></div>
            <div><span>Adulti</span><strong>{event.extraAdults ?? 0}</strong><small>{packageExtraAdultPrice ? `${money(packageExtraAdultPrice)} cad.` : 'Prezzo non impostato'}</small></div>
            <div className="event-print-extra-total"><span>Totale invitati extra</span><strong>{money(event.includedGuestCharge)}</strong></div>
          </div>
          {!Number(event.extraChildren || 0) && !Number(event.extraAdults || 0) && <p className="event-print-empty">NON PREVISTO</p>}
        </section>
        <div className="event-print-special-grid">
          {specialSections.map(([label, items]) => <section key={label} className="event-print-block">
            <h2>{label}</h2>
            {items.map((item) => <div className="event-print-special-item" key={item.id || item.rowId}><strong>{item.displayName}</strong><p>{item.displayQuantity}{item.isExtra && item.displayNote ? ` — ${item.displayNote}` : ''}</p></div>)}
            {!items.length && <p className="event-print-empty">NON PREVISTO</p>}
          </section>)}
          {otherItems.length > 0 && <section className="event-print-block event-print-other-items">
            <h2>Altre voci</h2>
            {otherItems.map((item) => <div className="event-print-special-item" key={item.id || item.rowId}><strong>{item.displayName}</strong><p>{item.displayQuantity}{item.isExtra && item.displayNote ? ` — ${item.displayNote}` : ''}</p></div>)}
          </section>}
        </div>
        <div className="event-print-columns">
          <section className="event-print-block">
            <h2>Pagamenti</h2>
            <table className="event-print-table compact"><thead><tr><th>Data</th><th>Tipo</th><th>Importo</th></tr></thead><tbody>{deposits.map((deposit) => <tr key={deposit.id}><td>{formatDate(deposit.date)}</td><td>Acconto · {deposit.destination === 'Cassa' ? 'Contanti' : deposit.destination || 'Contanti'}</td><td>{money(deposit.amount)}</td></tr>)}{event.settlement?.amount > 0 && <tr><td>{formatDate(event.settlement.date)}</td><td>Saldo · {event.settlement.destination === 'Cassa' ? 'Contanti' : event.settlement.destination || 'Contanti'}</td><td>{money(event.settlement.amount)}</td></tr>}</tbody></table>
          </section>
          <section className="event-print-totals">
            <h2>Totali</h2>
            <div><span>Prezzo pacchetto</span><strong>{money(event.packagePrice)}</strong></div>
            <div><span>Invitati extra</span><strong>{money(event.includedGuestCharge)}</strong></div>
            {Number(event.eveningCharge || 0) > 0 && <div><span>Extra serale</span><strong>{money(event.eveningCharge)}</strong></div>}
            <div><span>Voci aggiuntive</span><strong>{money(extras.reduce((sum, extra) => sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)), 0))}</strong></div>
            <div className="total"><span>Totale evento</span><strong>{money(printedEventTotal)}</strong></div>
            <div><span>Rimanenza</span><strong>{money(paymentBalance)}</strong></div>
          </section>
        </div>
        {event.notes && <section className="event-print-notes"><h2>Note</h2><p>{event.notes}</p></section>}
        <section className="event-print-privacy">
          <p>Il cliente dichiara di aver verificato i dati riportati e approva il presente riepilogo. Le personalizzazioni e le eventuali variazioni concordate verranno riportate nelle note dell’evento.</p>
          <div className="event-print-signatures"><div><span>Firma cliente</span><i /></div><div><span>Data firma</span><i /></div></div>
        </section>
        <footer className="event-print-footer">Gestionale · Scheda evento · generata il {new Date().toLocaleDateString('it-IT')}</footer>
        </div>
      </section>
    </div>
  );
}
const quantityText = (value) => {
  const rounded = Math.round(Number(value || 0) * 1000) / 1000;
  return new Intl.NumberFormat('it-IT', { maximumFractionDigits: 3 }).format(rounded);
};

function parseBookings() {
  return readEventBookings().filter((event) => !event.archived);
}

export function AnimationPrintModal({ event, onClose }) {
  const formatDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('it-IT') : '—';
  let externalServices = [];
  let listino = [];
  try { externalServices = JSON.parse(localStorage.getItem('external-services') ?? '[]'); } catch { externalServices = []; }
  try { listino = JSON.parse(localStorage.getItem('partyhouse-listino') ?? '[]'); } catch { listino = []; }
  const serviceFor = (item) => externalServices.find((service) => service.id === (item.itemId || item.selectedSourceId || item.sourceId));
  const listinoItemFor = (item) => listino.find((entry) => entry.id === (item.itemId || item.selectedSourceId || item.sourceId));
  const items = [
    ...(event.packageItems || []),
    ...(event.extras || []),
  ];
  const itemText = (item) => {
    const service = serviceFor(item);
    return [
      item.name, item.selectedName, item.detail, item.category, item.categoryName,
      service?.category, service?.categoryName, service?.service, service?.subcategory,
    ].filter(Boolean).join(' ').toLocaleLowerCase('it');
  };
  const matches = (item, terms) => terms.some((term) => itemText(item).includes(term));
  const itemDisplayName = (item) => cleanAnimationName(
    item.selectedName
    || listinoItemFor(item)?.article
    || serviceFor(item)?.subcategory
    || serviceFor(item)?.service
    || item.name
    || 'Servizio',
  );
  function cleanAnimationName(value) {
    return String(value || '').replace(/\blistino\b\s*[·:,-]?\s*/gi, '').trim();
  }
  const originalItemName = (item) => {
    if (!item?.modifiable) return '';
    const originalId = item.sourceId;
    const selectedId = item.selectedSourceId || item.sourceId;
    if (!originalId || originalId === selectedId) return '';
    return cleanAnimationName(item.name || '');
  };
  const cleanPrintText = (value) => String(value || '')
    .replace(/\blistino\s*[·:,-]?\s*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const projectedItemQuantity = (item) => {
    if (item.rowId) return Number(item.quantity || 0);
    const basis = item.calculationBasis || 'Una tantum';
    let quantity = Number(item.quantity || 0);
    if (basis === 'A persona') quantity *= Number(event.includedGuests || 0);
    if (basis === 'A bambino') quantity *= Number(event.includedChildren || 0);
    if (basis === 'Ad adulto') quantity *= Number(event.includedAdults || 0);
    quantity += Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
      + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
    return quantity;
  };
  const itemQuantity = (item) => {
    const allocations = item.selectedAllocations?.filter((entry) => Number(entry.quantity || 0) > 0) || [];
    if (allocations.length) return allocations.map((entry) => `${entry.name}: ${quantityText(entry.quantity)}`).join(' · ');
    if (item.quantity !== undefined) {
      const basis = item.calculationBasis || 'Una tantum';
      let quantity = Number(item.quantity || 0);
      if (basis === 'A persona') quantity *= Number(event.includedGuests || 0);
      if (basis === 'A bambino') quantity *= Number(event.includedChildren || 0);
      if (basis === 'Ad adulto') quantity *= Number(event.includedAdults || 0);
      quantity += Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
        + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
      return `${quantityText(quantity)} ${item.unit && item.unit !== 'Una tantum' ? item.unit : ''}`.trim();
    }
    return `${quantityText(item.quantity || 1)} ${item.unit && item.unit !== 'Una tantum' ? item.unit : ''}`.trim();
  };
  const printAnimationQuantity = (quantity, unit) => {
    const amount = Number(quantity || 0);
    const normalizedUnit = String(unit || '').trim().toLocaleLowerCase('it');
    if (normalizedUnit.includes('una tantum')) return '';
    if (normalizedUnit === 'pz' && Math.abs(amount - 1) < 0.000001) return '';
    return `${quantityText(amount)} ${unit && unit !== 'Una tantum' ? unit : ''}`.trim();
  };
  const itemDetails = (item, group = null) => {
    const allocations = (item.selectedAllocations || []).filter((entry) => Number(entry.quantity || 0) > 0);
    const groupedAllocations = group
      ? (item[group === 'children' ? 'selectedAllocationsChildren' : 'selectedAllocationsAdults'] || [])
        .filter((entry) => Number(entry.quantity || 0) > 0)
      : [];
    if (groupedAllocations.length) {
      const allocationRows = groupedAllocations.map((entry) =>
        `${entry.name}${printAnimationQuantity(entry.quantity, item.unit) ? `: ${printAnimationQuantity(entry.quantity, item.unit)}` : ''}`.trim()
        + (entry.personalization ? ` — ${entry.personalization}` : ''),
      );
      const detailedPieces = groupedAllocations.flatMap((entry) => {
        const allocatedService = externalServices.find((service) => service.id === entry.sourceId);
        if (!allocatedService?.composable || !allocatedService.components?.length) return [];
        return allocatedService.components.map((piece) =>
          `${piece.description}${printAnimationQuantity(Number(piece.quantity || 0) * Number(entry.quantity || 0), piece.unit) ? `: ${printAnimationQuantity(Number(piece.quantity || 0) * Number(entry.quantity || 0), piece.unit)}` : ''}`.trim(),
        );
      });
      return [...allocationRows, ...detailedPieces].join(' · ');
    }
    if (allocations.length) {
      return allocations.map((entry) =>
        `${entry.name}${printAnimationQuantity(entry.quantity, item.unit) ? `: ${printAnimationQuantity(entry.quantity, item.unit)}` : ''}`.trim()
        + (entry.personalization ? ` — ${entry.personalization}` : ''),
      ).join(' · ');
    }
    if (item.composable && item.components?.length) {
      const total = Number(event.includedChildren || 0) + Number(event.extraChildren || 0);
      return item.components.map((piece) => {
        const baseQuantity = Number(piece.quantity || 0) * total;
        const extraQuantity = Number(piece.extraChildQuantity || 0) * Number(event.extraChildren || 0);
        return `${piece.description}${printAnimationQuantity(baseQuantity + extraQuantity, piece.unit) ? `: ${printAnimationQuantity(baseQuantity + extraQuantity, piece.unit)}` : ''}`.trim();
      }).join(' · ');
    }
    return item.personalization || item.detail || '—';
  };
  const cateringItems = items.filter((item) => {
    const service = serviceFor(item);
    return service?.category === 'catering'
      || matches(item, ['catering', 'pizza', 'tranci', 'torta', 'pasticceria', 'panino', 'aperitivo', 'tavola calda', 'bevanda']);
  });
  const cateringChildren = cateringItems.filter((item) => !item.rowId && (
    item.calculationBasis === 'A bambino'
    || Array.isArray(item.selectedAllocationsChildren)
    || matches(item, ['bambin', 'nutella', 'tavola calda'])
  ));
  const cateringAdults = cateringItems.filter((item) =>
    item.rowId
    || item.isExtra
    ||
    item.calculationBasis === 'Ad adulto'
    || Array.isArray(item.selectedAllocationsAdults)
    || !cateringChildren.includes(item),
  );
  const mergeCateringRows = (rows, targetGroup) => {
    const merged = new Map();
    rows.forEach((item) => {
      const detailRows = (item[targetGroup === 'children' ? 'selectedAllocationsChildren' : 'selectedAllocationsAdults']
        || item.selectedAllocations
        || []).filter((entry) => Number(entry.quantity || 0) > 0);
      const sourceRows = detailRows.length ? detailRows : [{
        sourceId: item.itemId || item.selectedSourceId || item.sourceId,
        name: cleanPrintText(itemDisplayName(item)),
        quantity: projectedItemQuantity(item),
        personalization: cleanPrintText(item.personalization),
      }];
      sourceRows.forEach((entry) => {
        const key = String(entry.sourceId || entry.name || '').toLocaleLowerCase('it');
        const existing = merged.get(key);
        if (existing) {
          existing.quantity = Number(existing.quantity || 0) + Number(entry.quantity || 0);
          existing.personalization = [existing.personalization, entry.personalization].filter(Boolean).filter((value, index, values) => values.indexOf(value) === index).join(' · ');
        } else {
          merged.set(key, { ...entry, item, quantity: Number(entry.quantity || 0) });
        }
      });
    });
    return [...merged.values()];
  };
  const cateringChildrenRows = mergeCateringRows(cateringChildren, 'children');
  const cateringAdultsRows = mergeCateringRows(cateringAdults, 'adults');
  const operationalCateringGroups = (rows, group) => {
    const groups = new Map();
    rows.forEach((row) => {
      const category = cleanPrintText(
        row.item.categoryName
        || serviceFor(row.item)?.categoryName
        || serviceFor(row.item)?.subcategory
        || itemDisplayName(row.item),
      );
      const existing = groups.get(category);
      const detail = [
        `${cleanPrintText(row.name)}${printAnimationQuantity(row.quantity, row.item?.unit) ? `: ${printAnimationQuantity(row.quantity, row.item?.unit)}` : ''}`,
        row.personalization ? `Personalizzazione: ${cleanPrintText(row.personalization)}` : '',
      ].filter(Boolean).join(' — ');
      if (existing) {
        existing.quantity += Number(row.quantity || 0);
        if (detail && !existing.details.includes(detail)) existing.details.push(detail);
      } else {
        groups.set(category, {
          name: category,
          quantity: Number(row.quantity || 0),
          unit: row.item?.unit,
          details: detail ? [detail] : [],
          originalItem: row.item,
        });
      }
    });
    return [...groups.values()];
  };
  const cateringChildrenGroups = operationalCateringGroups(cateringChildrenRows, 'children');
  const cateringAdultsGroups = operationalCateringGroups(cateringAdultsRows, 'adults');
  const compactSectionRows = (rows) => {
    const merged = new Map();
    rows.forEach((item) => {
      const name = cleanPrintText(itemDisplayName(item));
      const quantity = projectedItemQuantity(item);
      const existing = merged.get(name);
      if (existing) {
        existing.quantity += quantity;
      } else {
        merged.set(name, {
          name,
          quantity,
          unit: item.unit,
          notes: [
            item.personalization ? `Personalizzazione: ${cleanPrintText(item.personalization)}` : '',
            '',
          ].filter(Boolean).join(' · '),
        });
      }
    });
    return [...merged.values()];
  };
  const renderCompactSection = (title, rows) => {
    const compactRows = compactSectionRows(rows);
    if (!compactRows.length) return null;
    return <>
      <h2>{title}</h2>
      <article className="animation-compact-section-row animation-three-column-row">
          <strong className="animation-category">{title}</strong>
          <span className="animation-total">{compactRows.length === 1 ? printAnimationQuantity(compactRows[0].quantity, compactRows[0].unit) : `${compactRows.length} voci`}</span>
          <small className="animation-detail">{compactRows.map((row) =>
            `${row.name}${row.notes ? ` — ${row.notes}` : ''}`,
          ).join(' · ')}</small>
      </article>
    </>;
  };
  const renderMascotSection = () => {
    const rows = animationServiceItems
      .filter((item) => matches(item, ['mascott', 'personaggio', 'paw patrol']))
      .reduce((merged, item) => {
        const name = cleanPrintText(item.selectedName || item.name || serviceFor(item)?.subcategory || serviceFor(item)?.service || 'Mascotte');
        const personalization = cleanPrintText(item.personalization);
        const originalName = cleanPrintText(item.modifiable && (item.selectedSourceId || item.sourceId) !== item.sourceId ? item.name : '');
        const originalDetail = originalName
          ? `${originalName}${item.originalPersonalization ? ` — ${cleanPrintText(item.originalPersonalization)}` : ''}`
          : '';
        const key = `${name}|${personalization}`;
        if (!merged.some((row) => row.key === key)) {
          merged.push({ key, name, personalization, originalName: originalDetail });
        }
        return merged;
      }, []);
    if (!rows.length) return null;
    return <>
      <h2>Mascotte</h2>
      {rows.map((row, index) => <article className="animation-compact-section-row animation-three-column-row" key={`mascot-${row.key}-${index}`}>
        <strong className="animation-category">Mascotte</strong>
        <span className="animation-total" />
        <small className="animation-detail">{row.originalName && <><del className="animation-replaced-item">{row.originalName}</del> — </>}{row.name}{row.personalization ? ` — ${row.personalization}` : ''}</small>
      </article>)}
    </>;
  };
  const renderGadgetSection = () => {
    const rows = gadgetItems.flatMap((item) => {
      const allocations = (item.selectedAllocations || []).filter((entry) => Number(entry.quantity || 0) > 0);
      const personalizations = [item.personalization, ...allocations.map((entry) => entry.personalization)]
        .filter(Boolean)
        .map(cleanPrintText);
      const detailNames = allocations.length
        ? [...new Set(allocations.map((entry) => cleanPrintText(entry.name || listino.find((catalog) => catalog.id === entry.sourceId)?.article || itemDisplayName(item))).filter(Boolean))]
        : [cleanPrintText(itemDisplayName(item))];
      const total = allocations.length
        ? allocations.reduce((sum, entry) => sum + Number(entry.quantity || 0), 0)
        : projectedItemQuantity(item);
      return [{
        article: detailNames.join(' · '),
        quantity: total,
        unit: item.unit,
        personalization: [...new Set(personalizations)].join(' · '),
      }];
    });
    if (!rows.length) return null;
    return <>
      <h2>Gadget</h2>
      {rows.map((row, index) => <article className="animation-compact-section-row animation-three-column-row" key={`gadget-row-${index}`}>
        <strong className="animation-category">Gadget</strong>
        <span className="animation-total">{printAnimationQuantity(row.quantity, row.unit)}</span>
        <small className="animation-detail">{row.article}{row.personalization ? ` — ${row.personalization}` : ''}</small>
      </article>)}
    </>;
  };
  const animationItems = items.filter((item) => serviceFor(item)?.category === 'animation'
    || matches(item, ['animaz', 'spettacol', 'mascott', 'personaggio', 'paw patrol']));
  const showItems = animationItems.filter((item) => matches(item, ['spettacol', 'show']));
  const animationServiceItems = animationItems.filter((item) => !showItems.includes(item));
  const gadgetItems = items.filter((item) => matches(item, ['gadget', 'bomboniera']));
  const candyItems = items.filter((item) => matches(item, ['zucchero filato', 'zucchero']));
  const manualExtraItems = (event.extras || []).filter((item) => item.source === 'manual');
  return (
    <div className="modal-backdrop animation-print-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="animation-print-sheet" role="dialog" aria-modal="true" aria-labelledby="animation-print-title" onMouseDown={(clickEvent) => clickEvent.stopPropagation()}>
        <div className="print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div>
        <header className="animation-print-header">
          <div className="animation-print-logo"><img src="/partyhouse-eventi-logo.png" alt="Party House Eventi" /></div>
          <div><p className="eyebrow">SCHEDA OPERATIVA</p><h1 id="animation-print-title">Scheda per Animazione</h1><span>Servizi, personaggi e attività</span></div>
          <b>ANIMAZIONE</b>
        </header>
        <div className="animation-print-grid">
          <div><span>Festeggiato</span><strong>{event.celebrantFirstName || '—'} {event.celebrantLastName || ''}</strong></div>
          <div><span>Data</span><strong>{formatDate(event.date)}</strong></div>
          <div><span>Orario</span><strong>{event.start || '—'} – {event.startEnd || getSlotEnd(event.start, event.duration)}</strong></div>
          <div><span>Sala</span><strong>{event.room || '—'}</strong></div>
          <div><span>Tipo evento</span><strong>{event.eventType || '—'}</strong></div>
          <div><span>Tema scelto</span><strong>{event.theme || '—'}</strong></div>
          <div><span>Bambini</span><strong>{event.childrenCount ?? 0}</strong></div>
          <div><span>Adulti</span><strong>{event.adultsCount ?? 0}</strong></div>
        </div>
        <section className="animation-print-services">
          <h2>Catering bambini</h2>
          {cateringChildrenGroups.length ? cateringChildrenGroups.map((group, index) => <article className="animation-compact-section-row animation-three-column-row" key={`children-${group.name}-${index}`}><strong className="animation-category">{group.name}</strong><span className="animation-total">{printAnimationQuantity(group.quantity, group.unit)}</span>          <small className="animation-detail">{originalItemName(group.originalItem) && <><del>{originalItemName(group.originalItem)}</del> · </>}{group.details.join(' · ')}</small></article>) : <p>Nessuna voce indicata.</p>}
          <h2>Catering adulti</h2>
          {cateringAdultsGroups.length ? cateringAdultsGroups.map((group, index) => <article className="animation-compact-section-row animation-three-column-row" key={`adults-${group.name}-${index}`}><strong className="animation-category">{group.name}</strong><span className="animation-total">{printAnimationQuantity(group.quantity, group.unit)}</span><small className="animation-detail">{group.details.join(' · ')}</small></article>) : <p>Nessuna voce indicata.</p>}
          {renderCompactSection('Spettacoli', showItems)}
          {renderMascotSection()}
          {renderGadgetSection()}
          {renderCompactSection('Zucchero filato', candyItems)}
          {renderCompactSection('Extra', manualExtraItems)}
        </section>
        <section className="animation-print-notes">
          <h2>Note</h2>
          <p>{event.notes?.trim() || '—'}</p>
        </section>
        <section className="animation-print-staff">
          <div><span>Animatore 1</span><i /></div>
          <div><span>Animatore 2</span><i /></div>
          <div><span>Assistente</span><i /></div>
        </section>
        <footer>Gestionale · Scheda per Animazione · generata il {new Date().toLocaleDateString('it-IT')}</footer>
      </section>
    </div>
  );
}

export function ReceptionPrintModal({ event, onClose }) {
  const formatDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('it-IT') : '—';
  return (
    <div className="modal-backdrop reception-print-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="reception-print-sheet" role="dialog" aria-modal="true" aria-labelledby="reception-print-title" onMouseDown={(clickEvent) => clickEvent.stopPropagation()}>
        <div className="print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div>
        <header className="reception-print-header">
          <div className="reception-print-logo"><img src="/partyhouse-eventi-logo.png" alt="Party House Eventi" /></div>
          <div><p className="eyebrow">CHECK-IN EVENTO</p><h1 id="reception-print-title">Scheda Accoglienza</h1><span>Riepilogo operativo</span></div>
          <b>ACCOGLIENZA</b>
        </header>
        <div className="reception-print-grid">
          <div><span>Festeggiato</span><strong>{event.celebrantFirstName || '—'} {event.celebrantLastName || ''}</strong></div>
          <div><span>Data</span><strong>{formatDate(event.date)}</strong></div>
          <div><span>Orario</span><strong>{event.start || '—'} – {event.startEnd || getSlotEnd(event.start, event.duration)}</strong></div>
          <div><span>Sala</span><strong>{event.room || '—'}</strong></div>
          <div><span>Tipo evento</span><strong>{event.eventType || '—'}</strong></div>
          <div><span>Tema</span><strong>{event.theme || '—'}</strong></div>
          <div><span>Bambini</span><strong>{event.childrenCount ?? 0}</strong></div>
          <div><span>Adulti</span><strong>{event.adultsCount ?? 0}</strong></div>
        </div>
        <section className="reception-presence-count">
          {[
            ['BIMBI', event.childrenCount ?? 0],
            ['ADULTI', event.adultsCount ?? 0],
          ].map(([label, expected]) => <div className="reception-presence-column" key={label}>
            <div className="reception-presence-title"><strong>{label}</strong><span>Previsti {expected}</span></div>
            <div className="reception-presence-grid">
              {Array.from({ length: 50 }, (_, index) => <div className="reception-presence-row" key={index + 1}><span>{index + 1}</span><i /></div>)}
            </div>
          </div>)}
        </section>
        <footer>Gestionale · Scheda Accoglienza · generata il {new Date().toLocaleDateString('it-IT')}</footer>
      </section>
    </div>
  );
}

export function OrdersPrintModal({ event, onClose }) {
  const printOrders = () => {
    const iframe = document.createElement('iframe');
    iframe.title = 'Stampa ordini';
    iframe.style.cssText = 'position:fixed;left:-10000px;top:0;width:297mm;height:210mm;border:0;';
    document.body.appendChild(iframe);
    const frame = iframe.contentWindow;
    const frameDocument = frame.document;
    const sheet = document.querySelector('.orders-print-sheet');
    const stylesheetRules = [...document.styleSheets].flatMap((stylesheet) => {
      try {
        return [...stylesheet.cssRules]
          .filter((rule) => [
            '.orders-print',
            '.order-a5',
            '.order-line',
            '.order-supplier',
            '.order-event',
            '.order-categories',
            '.order-deliver',
            '.eyebrow',
          ].some((selector) => rule.cssText.includes(selector)))
          .map((rule) => rule.cssText);
      } catch {
        return [];
      }
    }).join('\n');
    const clonedSheet = sheet.cloneNode(true);
    clonedSheet.querySelector('.print-actions')?.remove();
    frameDocument.open();
    frameDocument.write(`<!doctype html><html><head><meta charset="utf-8"><style>${stylesheetRules}
      @page { size: A4 landscape; margin: 0; }
      html, body { width: 297mm; height: auto; margin: 0; padding: 0; overflow: visible; background: #fff; }
      body .orders-print-sheet { display: block !important; width: 297mm !important; max-width: 297mm !important; height: auto !important; padding: 0 !important; margin: 0 !important; box-shadow: none !important; border-radius: 0 !important; }
      body .orders-print-page { width: 297mm !important; height: 176mm !important; min-height: 176mm !important; max-height: 176mm !important; grid-template-columns: 148.5mm 148.5mm !important; grid-template-rows: 176mm !important; break-after: page; page-break-after: always; page: orders-page; }
      body .orders-print-page:last-child { break-after: auto; page-break-after: auto; }
      body .order-a5 { width: 148.5mm !important; min-width: 148.5mm !important; max-width: 148.5mm !important; height: 176mm !important; min-height: 176mm !important; max-height: 176mm !important; padding: 7mm !important; transform: none; }
      body .order-a5 + .order-a5 { margin-left: -9mm; }
      body .orders-print-page::after { content: ""; position: absolute; top: 0; bottom: 0; left: 148.5mm; width: .25mm; background: #b8c0b1; }
      body .orders-print-page { position: relative; }
      body .order-a5-footer { display: none !important; }
      body .orders-print-sheet,
      body .orders-print-sheet *,
      body .orders-print-page,
      body .order-a5 { visibility: visible !important; display: revert !important; }
      body .orders-print-sheet { display: block !important; }
      body .orders-print-page { display: grid !important; }
      body .order-a5 { display: flex !important; }
      body .no-print { display: none !important; }
    </style></head><body>${clonedSheet.outerHTML}</body></html>`);
    frameDocument.close();
    let printed = false;
    const printFrame = () => {
      if (printed) return;
      printed = true;
      frame.focus();
      frame.print();
    };
    frame.addEventListener('afterprint', () => iframe.remove(), { once: true });
    frame.onload = printFrame;
    setTimeout(() => {
      if (frameDocument.readyState === 'complete') printFrame();
    }, 150);
  };
  const readList = (key) => {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };
  const services = readList('external-services');
  const suppliers = readList('external-service-suppliers');
  const listino = readList('partyhouse-listino');
  const orders = new Map();
  const quantityFor = (item) => {
    const basis = item.calculationBasis || 'Una tantum';
    const base = Number(item.quantity || 0);
    if (basis === 'A persona') return base * Number(event.includedGuests || 0);
    if (basis === 'A bambino') return base * Number(event.includedChildren || 0);
    if (basis === 'Ad adulto') return base * Number(event.includedAdults || 0);
    return base;
  };
  const itemTotalQuantity = (item) => quantityFor(item)
    + Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
    + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
  const lineCategory = (item, service, allocation = null, forcedGroup = null) => {
    const text = [item.categoryName, item.category, item.name, item.selectedName, service?.categoryName, service?.subcategory].filter(Boolean).join(' ').toLocaleLowerCase('it');
    if (text.includes('pasticceria') || text.includes('torta') || text.includes('dolce')) return 'Pasticceria';
    if (forcedGroup === 'adults' || text.includes('tavola calda')) return 'Catering Adulti';
    if (forcedGroup === 'children') return 'Catering Bambini';
    const isChildrenAllocation = allocation && (item.selectedAllocationsChildren || []).some((entry) => entry.sourceId === allocation.sourceId);
    const isAdultsAllocation = allocation && (item.selectedAllocationsAdults || []).some((entry) => entry.sourceId === allocation.sourceId);
    if (isChildrenAllocation || (!isAdultsAllocation && (
      item.calculationBasis === 'A bambino'
      || Array.isArray(item.selectedAllocationsChildren)
      || text.includes('bambini')
      || text.includes('nutella')
    ))) return 'Catering Bambini';
    if (service?.category === 'catering' || item.category === 'catering') return 'Catering Adulti';
    if (text.includes('gadget') || text.includes('bomboniera')) return 'Gadget';
    return service?.categoryName || item.categoryName || item.category || 'Altre voci';
  };
  const addLine = (supplierKey, supplier, category, line) => {
    if (!orders.has(supplierKey)) orders.set(supplierKey, { supplierKey, supplier, categories: new Map() });
    const order = orders.get(supplierKey);
    if (!order.categories.has(category)) order.categories.set(category, []);
    const lines = order.categories.get(category);
    const normalizedName = String(line.name || '').trim().toLocaleLowerCase('it');
    const existing = lines.find((entry) => String(entry.name || '').trim().toLocaleLowerCase('it') === normalizedName
      && String(entry.unit || '').trim().toLocaleLowerCase('it') === String(line.unit || '').trim().toLocaleLowerCase('it'));
    if (existing) {
      existing.quantity = Number(existing.quantity || 0) + Number(line.quantity || 0);
      existing.note = [...new Set([existing.note, line.note].filter(Boolean).flatMap((value) => String(value).split(' · ')))].join(' · ');
    } else {
      lines.push({ ...line });
    }
  };

  const allItems = [...(event.packageItems || []), ...(event.extras || [])];
  const serviceFor = (item) => services.find((service) => service.id === (item.itemId || item.selectedSourceId || item.sourceId));
  const listinoFor = (item) => listino.find((entry) => entry.id === (item.itemId || item.selectedSourceId || item.sourceId));
  const animationName = (item) => String(
    item.selectedName || listinoFor(item)?.article || serviceFor(item)?.subcategory || serviceFor(item)?.service || item.name || 'Servizio',
  ).replace(/\blistino\b\s*[·:,-]?\s*/gi, '').trim();
  const projectedQuantity = (item) => {
    if (item.rowId) return Number(item.quantity || 0);
    const basis = item.calculationBasis || 'Una tantum';
    let quantity = Number(item.quantity || 0);
    if (basis === 'A persona') quantity *= Number(event.includedGuests || 0);
    if (basis === 'A bambino') quantity *= Number(event.includedChildren || 0);
    if (basis === 'Ad adulto') quantity *= Number(event.includedAdults || 0);
    return quantity
      + Number(item.extraChildQuantity || 0) * Number(event.extraChildren || 0)
      + Number(item.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
  };
  const animationQuantity = (quantity, unit) => {
    const amount = Number(quantity || 0);
    const normalizedUnit = String(unit || '').toLocaleLowerCase('it');
    if (normalizedUnit.includes('una tantum') || (normalizedUnit === 'pz' && amount === 1)) return '';
    return `${quantityText(amount)}${unit ? ` ${unit}` : ''}`;
  };
  const animationRows = (rows, group, supplierId) => {
    const merged = new Map();
    rows.forEach((item) => {
      const detailRows = (item[group === 'children' ? 'selectedAllocationsChildren' : 'selectedAllocationsAdults']
        || item.selectedAllocations
        || []).filter((entry) => Number(entry.quantity || 0) > 0);
      const sourceRows = detailRows.length ? detailRows : [{
        sourceId: item.itemId || item.selectedSourceId || item.sourceId,
        name: animationName(item),
        quantity: projectedQuantity(item),
        personalization: item.personalization || '',
      }];
      sourceRows.forEach((entry) => {
        const entryService = services.find((service) => service.id === entry.sourceId) || serviceFor(item);
        if (entryService?.supplierId !== supplierId) return;
        const articleName = String(entry.name || animationName(item)).trim();
        const key = articleName.toLocaleLowerCase('it');
        const detail = String(entry.personalization || '').trim();
        if (merged.has(key)) {
          const existing = merged.get(key);
          existing.quantity += Number(entry.quantity || 0);
          if (detail && !existing.details.includes(detail)) existing.details.push(detail);
        } else {
          merged.set(key, {
            name: articleName,
            quantity: Number(entry.quantity || 0),
            unit: item.unit || entryService?.unit,
            details: detail ? [detail] : [],
            deliveryCategory: item.categoryName || entryService?.categoryName || entryService?.subcategory || 'Tutte le categorie',
          });
        }
      });
    });
    return [...merged.values()];
  };
  suppliers.forEach((supplier) => {
    const supplierItems = allItems.filter((item) => {
      const service = serviceFor(item);
      if (service?.category === 'catering' && service.supplierId === supplier.id) return true;
      return (item.selectedAllocations || []).some((allocation) =>
        services.some((service) => service.id === allocation.sourceId && service.category === 'catering' && service.supplierId === supplier.id),
      );
    });
    const children = supplierItems.filter((item) => !item.rowId && (
      item.calculationBasis === 'A bambino'
      || Array.isArray(item.selectedAllocationsChildren)
      || ['bambin', 'nutella'].some((term) => animationName(item).toLocaleLowerCase('it').includes(term))
    ));
    const adults = supplierItems.filter((item) =>
      item.rowId
      || item.isExtra
      || item.calculationBasis === 'Ad adulto'
      || Array.isArray(item.selectedAllocationsAdults)
      || !children.includes(item),
    );
    [
      ['Catering Bambini', children, 'children'],
      ['Catering Adulti', adults, 'adults'],
    ].forEach(([category, rows, group]) => {
      animationRows(rows, group, supplier.id).forEach((row) => {
        addLine(supplier.id, supplier, category, {
          name: row.name,
          quantity: row.quantity,
          unit: row.unit,
          note: row.details.join(' · '),
          deliveryCategory: row.deliveryCategory,
        });
      });
    });
  });

  (event.packageItems || []).forEach((item) => {
    const gadgetText = [item.category, item.categoryName, item.name, item.selectedName, animationName(item)].filter(Boolean).join(' ');
    const sourceId = item.selectedSourceId || item.sourceId;
    const article = listino.find((entry) => entry.id === sourceId);
    const allocations = (item.selectedAllocations || []).filter((entry) => Number(entry.quantity || 0) > 0);
    if (/gadget|bomboniera/i.test(gadgetText)) {
      const rows = allocations.length ? allocations : [{
        name: item.selectedName || item.name || article?.article,
        quantity: itemTotalQuantity(item),
        personalization: item.personalization,
      }];
      rows.forEach((row) => addLine('laboratorio', { company: 'Laboratorio', category: 'Produzione Gadget' }, 'Gadget', {
        name: row.name || animationName(item),
        quantity: Number(row.quantity || 0),
        unit: item.unit || article?.unit,
        note: row.personalization || item.personalization,
        deliveryCategory: 'Gadget',
      }));
    } else if (allocations.some((allocation) => /gadget|bomboniera/i.test(String(allocation.name || '')))) {
      allocations.filter((allocation) => /gadget|bomboniera/i.test(String(allocation.name || ''))).forEach((allocation) => {
        addLine('laboratorio', { company: 'Laboratorio', category: 'Produzione Gadget' }, 'Gadget', {
          name: allocation.name,
          quantity: Number(allocation.quantity || 0),
          unit: item.unit,
          note: allocation.personalization || item.personalization,
          deliveryCategory: 'Gadget',
        });
      });
    }
    if (article && /gadget|bomboniera/i.test([article.category, article.article].filter(Boolean).join(' ')) && !/gadget|bomboniera/i.test(gadgetText)) {
      addLine('laboratorio', { company: 'Laboratorio', category: 'Produzione Gadget' }, 'Gadget', {
        name: item.selectedName || item.name || article.article,
        quantity: itemTotalQuantity(item),
        unit: item.unit || article.unit,
        note: item.personalization,
        deliveryCategory: 'Gadget',
      });
    }
  });
  (event.extras || []).forEach((item) => {
    const article = listino.find((entry) => entry.id === item.itemId);
    if (/gadget|bomboniera/i.test([item.name, item.category, item.detail, article?.category, article?.article].filter(Boolean).join(' '))) {
      addLine('laboratorio', { company: 'Laboratorio', category: 'Produzione Gadget' }, 'Gadget', {
        name: item.name || article.article,
        quantity: Number(item.quantity || 0),
        unit: item.unit || article.unit,
        note: item.personalization,
        deliveryCategory: 'Gadget',
      });
    }
  });

  const orderList = [...orders.values()].sort((a, b) => a.supplier.company.localeCompare(b.supplier.company, 'it'));
  const deliveryRules = readEventSettings().supplierDeliveryRules || [];
  const deliveryFor = (supplierId, category) => {
    const rule = deliveryRules.find((item) => item.supplierId === supplierId && item.category === category)
      || deliveryRules.find((item) => item.supplierId === supplierId && item.category === 'Tutte le categorie');
    if (!rule || !event.date || !event.start) return null;
    const date = new Date(`${event.date}T${event.start}:00`);
    const multiplier = rule.unit === 'days' ? 1440 : rule.unit === 'hours' ? 60 : 1;
    const delta = rule.direction === '=' ? 0 : (rule.direction === '-' ? -1 : 1) * Number(rule.amount || 0) * multiplier;
    date.setMinutes(date.getMinutes() + delta);
    return `${date.toLocaleDateString('it-IT')} · ${date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}`;
  };
  const deliveriesForOrder = (order) => {
    const categories = [...new Set([...order.categories.values()].flat().map((line) => line.deliveryCategory || 'Tutte le categorie'))];
    const globalRule = deliveryRules.find((item) => item.supplierId === order.supplierKey && item.category === 'Tutte le categorie');
    if (globalRule) {
      const specificDeliveries = categories
        .map((category) => ({ category, value: deliveryFor(order.supplierKey, category) }))
        .filter((entry) => entry.value && deliveryRules.some((rule) => rule.supplierId === order.supplierKey && rule.category === entry.category));
      if (!specificDeliveries.length) {
        const value = deliveryFor(order.supplierKey, 'Tutte le categorie');
        return value ? [{ category: '', value }] : [];
      }
      return specificDeliveries.concat([{
        category: 'Altre categorie',
        value: deliveryFor(order.supplierKey, 'Tutte le categorie'),
      }]).filter((entry) => entry.value);
    }
    return categories.map((category) => ({ category, value: deliveryFor(order.supplierKey, category) })).filter((entry) => entry.value);
  };
  const pages = [];
  for (let index = 0; index < orderList.length; index += 2) pages.push(orderList.slice(index, index + 2));
  const formatDate = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString('it-IT') : '—';

  return createPortal(
    <div className="modal-backdrop orders-print-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="orders-print-sheet" role="dialog" aria-modal="true" aria-labelledby="orders-print-title" onMouseDown={(clickEvent) => clickEvent.stopPropagation()}>
        <div className="print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={printOrders} disabled={!orderList.length}><Printer size={16} /> Stampa / Salva PDF</button></div>
        {!orderList.length && <div className="orders-print-empty"><Printer size={32} /><h2 id="orders-print-title">Nessun ordine da stampare</h2><p>L’evento non contiene articoli Catering o Gadget per il Laboratorio.</p></div>}
        {pages.map((pageOrders, pageIndex) => <div className="orders-print-page" key={pageIndex}>
          {pageOrders.map((order) => <article className="order-a5" key={order.supplierKey}>
            <header className="order-a5-header">
              <img src="/partyhouse-eventi-logo.png" alt="Party House Eventi" />
              <div><p>PARTYHOUSE EVENTI</p><h1>Ordine Fornitore</h1><span>Evento del {formatDate(event.date)} · {event.start || '—'} · Sala {event.room || '—'}</span></div>
            </header>
            <section className="order-supplier">
              <div className="order-supplier-main">
                <div><span>Fornitore</span><strong>{order.supplier.company}</strong></div>
                <div className="order-deliveries">
                  {deliveriesForOrder(order).map((delivery) => <span key={`${order.supplierKey}-${delivery.category || 'all'}`}>
                    {delivery.category && <small>{delivery.category}</small>}
                    <strong>{delivery.value}</strong>
                  </span>)}
                </div>
              </div>
              {[order.supplier.address, [order.supplier.phone, order.supplier.email].filter(Boolean).join(' · ')].filter(Boolean).map((line) => <small key={line}>{line}</small>)}
            </section>
            <section className="order-event-summary">
              <span><small>Festeggiato</small><strong>{[event.celebrantFirstName, event.celebrantLastName].filter(Boolean).join(' ') || event.clientName || '—'}</strong></span>
              <span><small>Età</small><strong>{event.celebrantAge || '—'}</strong></span>
              <span><small>Tema</small><strong>{event.theme || '—'}</strong></span>
            </section>
            <div className="order-categories">
              {[...order.categories.entries()].map(([category, lines]) => <section key={category}>
                <h2>{category}</h2>
                {lines.map((line, index) => <div className="order-line" key={`${category}-${index}`}>
                  <span className="order-line-text"><strong>{line.name}</strong>{line.note && <strong> — {line.note}</strong>}</span>
                  <strong className="order-line-quantity">{Number(line.quantity || 0).toLocaleString('it-IT', { maximumFractionDigits: 3 })}{line.unit && !String(line.unit).toLocaleLowerCase('it').includes('una tantum') ? ` ${line.unit}` : ''}</strong>
                </div>)}
              </section>)}
            </div>
          </article>)}
          {pageOrders.length === 1 && <article className="order-a5 order-a5-blank" aria-hidden="true" />}
        </div>)}
      </section>
    </div>,
    document.body,
  );
}

export function BookingModal({ date: initialDate, room: initialRoom, start: initialStart, duration, initialEvent = null, onClose, onSave, onPrint, onAnimationPrint, onReceptionPrint, onOrdersPrint }) {
  const [bookingStep, setBookingStep] = useState(1);
  const [invitationOpen, setInvitationOpen] = useState(false);
  const [scheduledDate, setScheduledDate] = useState(initialEvent?.date || initialDate);
  const [scheduledRoom, setScheduledRoom] = useState(initialEvent?.room || initialRoom);
  const [scheduledStart, setScheduledStart] = useState(initialEvent?.start || initialStart);
  const [schedulePickerOpen, setSchedulePickerOpen] = useState(false);
  const [scheduleMonth, setScheduleMonth] = useState(() => {
    const selected = new Date(`${initialEvent?.date || initialDate}T12:00:00`);
    return new Date(selected.getFullYear(), selected.getMonth(), 1);
  });
  const [pickerDate, setPickerDate] = useState(initialEvent?.date || initialDate);
  const [pickerRoom, setPickerRoom] = useState(initialEvent?.room || initialRoom);
  const [eventSettings] = useState(readEventSettings);
  const [allBookings] = useState(readEventBookings);
  const [clients, setClients] = useState(() => {
    try { return JSON.parse(localStorage.getItem('partyhouse-clients') ?? '[]'); } catch { return []; }
  });
  const [packages] = useState(() => {
    try { return JSON.parse(localStorage.getItem('partyhouse-packages') ?? '[]'); } catch { return []; }
  });
  const [listino] = useState(() => {
    try { return JSON.parse(localStorage.getItem('partyhouse-listino') ?? '[]'); } catch { return []; }
  });
  const [externalServices] = useState(() => {
    try { return JSON.parse(localStorage.getItem('external-services') ?? '[]'); } catch { return []; }
  });
  const [externalSuppliers] = useState(() => {
    try { return JSON.parse(localStorage.getItem('external-service-suppliers') ?? '[]'); } catch { return []; }
  });
  const [clientId, setClientId] = useState(initialEvent?.clientId || '');
  const [clientSearch, setClientSearch] = useState(() => {
    if (!initialEvent?.clientName) return '';
    return initialEvent.clientName;
  });
  const [packageId, setPackageId] = useState(initialEvent?.packageId || '');
  const [editClient, setEditClient] = useState(!initialEvent?.clientId);
  const [showNewClient, setShowNewClient] = useState(false);
  const [editPackage, setEditPackage] = useState(!initialEvent?.packageId);
  const [editableComponents, setEditableComponents] = useState({});
  const [allocationDrafts, setAllocationDrafts] = useState({});
  const [allocationSearch, setAllocationSearch] = useState({});
  const [childrenCount, setChildrenCount] = useState(initialEvent?.childrenCount ?? '');
  const [adultsCount, setAdultsCount] = useState(initialEvent?.adultsCount ?? '');
  const [extraSource, setExtraSource] = useState('listino');
  const [extraId, setExtraId] = useState('');
  const [manualExtra, setManualExtra] = useState('');
  const [manualPrice, setManualPrice] = useState('');
  const [extraPickerOpen, setExtraPickerOpen] = useState(false);
  const [extraPickerSearch, setExtraPickerSearch] = useState('');
  const [extras, setExtras] = useState(initialEvent?.extras || []);
  const [packageItems, setPackageItems] = useState(initialEvent?.packageItems || []);
  const [deposits, setDeposits] = useState(initialEvent?.deposits || []);
  const [notes, setNotes] = useState(initialEvent?.notes || '');
  const [celebrantFirstName, setCelebrantFirstName] = useState(initialEvent?.celebrantFirstName || '');
  const [celebrantLastName, setCelebrantLastName] = useState(initialEvent?.celebrantLastName || '');
  const [celebrantAge, setCelebrantAge] = useState(initialEvent?.celebrantAge || '');
  const [eventType, setEventType] = useState(initialEvent?.eventType || '');
  const [theme, setTheme] = useState(initialEvent?.theme || '');
  const [isDirty, setIsDirty] = useState(false);
  const [newDeposit, setNewDeposit] = useState({ amount: '', date: getLocalDateKey(), notes: '', destination: 'Contanti' });
  const [settlement, setSettlement] = useState(initialEvent?.settlement || {
    amount: '',
    date: getLocalDateKey(),
    destination: 'Contanti',
    remainderAction: 'Sospeso',
    notes: '',
  });
  const settlementAmountEdited = useRef(Boolean(initialEvent?.settlement?.amount));
  const [warehouseLoads, setWarehouseLoads] = useState(initialEvent?.warehouseLoads || []);
  const [eveningChargeOverride, setEveningChargeOverride] = useState(
    initialEvent?.eveningChargeOverride === undefined || initialEvent?.eveningChargeOverride === null
      ? null
      : Number(initialEvent.eveningChargeOverride),
  );
  const [eveningChargeDraft, setEveningChargeDraft] = useState(null);
  const [editingExtraId, setEditingExtraId] = useState(null);
  const [extraDraft, setExtraDraft] = useState(null);
  const [warehouseUnloadConfirmed, setWarehouseUnloadConfirmed] = useState(Boolean(initialEvent?.warehouseUnloadConfirmed));
  const [eventActionMessage, setEventActionMessage] = useState('');
  const [warehousePicker, setWarehousePicker] = useState('');
  const [warehouseQuantity, setWarehouseQuantity] = useState(1);
  const [warehouseModal, setWarehouseModal] = useState(false);
  const [loadedServiceLines, setLoadedServiceLines] = useState(initialEvent?.loadedServiceLines || []);
  const [serviceCostsLoaded, setServiceCostsLoaded] = useState(Boolean(initialEvent?.serviceCostsLoaded));
  const [editingServiceCosts, setEditingServiceCosts] = useState(false);
  const [additionalCosts, setAdditionalCosts] = useState(initialEvent?.additionalCosts || []);
  const [newAdditionalCost, setNewAdditionalCost] = useState({ name: '', category: 'Altro', amount: '' });
  const [optionSavePending, setOptionSavePending] = useState(null);
  const [optionExpiresAt, setOptionExpiresAt] = useState(() => {
    if (initialEvent?.optionExpiresAt) return initialEvent.optionExpiresAt;
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return getLocalDateKey(tomorrow);
  });
  const [warehouseProducts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('warehouse-products') ?? '[]'); } catch { return []; }
  });
  const [warehouseMovements] = useState(() => {
    try { return JSON.parse(localStorage.getItem('warehouse-movements') ?? '[]'); } catch { return []; }
  });
  const cateringDisplayGroup = (savedComponent) => {
    const component = effectiveComponent(savedComponent);
    if (savedComponent.__displayGroup) return savedComponent.__displayGroup;
    const service = externalServices.find((item) => item.id === (component.selectedSourceId || component.sourceId));
    if (service?.category !== 'catering' && component.category !== 'catering') return 'other';
    return component.calculationBasis === 'A bambino' ? 'children' : 'adults';
  };
  const formattedDate = new Intl.DateTimeFormat('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${scheduledDate}T12:00:00`));
  const markDirty = () => setIsDirty(true);
  const requestClose = () => {
    if (
      !isDirty
      || window.confirm('Stai uscendo senza salvare, i dati inseriti non verranno salvati. Vuoi continuare?')
    ) {
      onClose();
    }
  };

  useEffect(() => {
    const warnOnEscape = (event) => {
      if (event.key === 'Escape' && !warehouseModal) {
        event.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', warnOnEscape);
    return () => window.removeEventListener('keydown', warnOnEscape);
  }, [isDirty, warehouseModal]);

  useEffect(() => {
    const warnOnUnload = (event) => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnOnUnload);
    return () => window.removeEventListener('beforeunload', warnOnUnload);
  }, [isDirty]);

  const normalizeItemName = (value) => String(value || '').trim().toLocaleLowerCase('it');
  const usedUnaTantumIds = new Set(
    packageItems
      .filter((component) => (component.calculationBasis || 'Una tantum') === 'Una tantum')
      .flatMap((component) => [
        component.selectedSourceId || component.sourceId,
        ...(component.selectedAllocations || []).map((item) => item.sourceId),
      ])
      .concat(
        extras
          .filter((extra) => normalizeItemName(extra.unit) === 'una tantum')
          .map((extra) => extra.itemId),
      )
      .filter(Boolean),
  );
  const usedUnaTantumNames = new Set([
    ...packageItems
      .filter((component) => (component.calculationBasis || 'Una tantum') === 'Una tantum')
      .map((component) => normalizeItemName(component.selectedName || component.name)),
    ...extras
      .filter((extra) => normalizeItemName(extra.unit) === 'una tantum')
      .map((extra) => normalizeItemName(extra.name)),
  ]);

  const extraOptions = extraSource === 'listino'
    ? listino.map((item) => ({
        id: item.id,
        label: `${item.article} · ${item.unit} · ${new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(item.price)}`,
        disabled: Boolean(
          usedUnaTantumIds.has(item.id)
          || (item.nonRepeatable && (
            packageItems.some((component) => (component.selectedSourceId || component.sourceId) === item.id)
            || extras.some((extra) => extra.itemId === item.id)
          ))
        ),
      }))
    : externalServices.map((item) => {
        const supplier = externalSuppliers.find((entry) => entry.id === item.supplierId);
        const category = item.category === 'animation' ? 'Animazione' : item.category === 'catering' ? 'Catering' : 'Altro';
        return {
          id: item.id,
          label: `${item.subcategory || item.service} · ${category} · ${supplier?.company || 'Fornitore'} · ${new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(item.salePrice)}`,
          disabled: usedUnaTantumIds.has(item.id),
        };
      });
  const filteredExtraOptions = extraOptions.filter((option) =>
    option.label.toLocaleLowerCase('it').includes(extraPickerSearch.trim().toLocaleLowerCase('it')),
  );

  const selectablePackages = initialEvent?.packageId
    ? packages.filter((item) => item.active !== false || item.id === initialEvent.packageId)
    : packages.filter((item) => item.active !== false);
  const selectedPackage = packages.find((item) => item.id === packageId);
  const selectedClient = clients.find((client) => client.id === clientId);
  const filteredClients = clientSearch.trim() ? clients.filter((client) =>
    `${client.surname} ${client.name} ${client.phone1} ${client.phone2 || ''}`
      .toLocaleLowerCase('it')
      .includes(clientSearch.trim().toLocaleLowerCase('it')),
  ).slice(0, 20) : [];
  const packagePrice = Number(selectedPackage?.price || 0);
  const eveningExtraEnabled = selectedPackage
    ? selectedPackage.eveningExtraEnabled === true
    : initialEvent?.eveningExtraEnabled === true;
  const eveningApplicable = eveningExtraEnabled && String(scheduledStart || '') >= '20:00';
  const defaultEveningCharge = Number(readEventSettings().eveningExtraPrice || 0);
  const eveningCharge = eveningApplicable
    ? (eveningChargeOverride ?? defaultEveningCharge)
    : 0;
  const commitEveningCharge = () => {
    const next = Math.max(0, Number(eveningChargeDraft ?? eveningCharge));
    if (!Number.isFinite(next) || next === eveningCharge) {
      setEditingExtraId(null);
      setEveningChargeDraft(null);
      return;
    }
    if (!window.confirm(`Stai modificando l’Extra serale previsto dalle impostazioni (${money(defaultEveningCharge)}).\nConfermare il nuovo importo di ${money(next)} per questo evento?`)) return;
    setEveningChargeOverride(next === defaultEveningCharge ? null : next);
    setEditingExtraId(null);
    setEveningChargeDraft(null);
    markDirty();
  };
  const commitExtraEdit = (extra) => {
    const quantity = Math.max(1, Number(extraDraft?.quantity));
    const unitPrice = Math.max(0, Number(extraDraft?.unitPrice));
    if (!Number.isFinite(quantity) || !Number.isFinite(unitPrice)) return;
    const changed = quantity !== Number(extra.quantity) || unitPrice !== Number(extra.unitPrice);
    if (changed) {
      const changes = [
        quantity !== Number(extra.quantity) ? `quantità ${extra.quantity} → ${quantity}` : null,
        unitPrice !== Number(extra.unitPrice) ? `prezzo ${money(extra.unitPrice)} → ${money(unitPrice)}` : null,
      ].filter(Boolean).join(', ');
      if (!window.confirm(`Stai modificando "${extra.name}" (${changes}).\nConfermare la modifica per questo evento?`)) return;
      setExtras((items) => items.map((entry) => entry.rowId === extra.rowId ? { ...entry, quantity, unitPrice } : entry));
      markDirty();
    }
    setEditingExtraId(null);
    setExtraDraft(null);
  };
  const cancelExtraEdit = () => {
    setEditingExtraId(null);
    setExtraDraft(null);
  };
  const includedGuests = Number(selectedPackage?.guestCount || 0);
  const children = Math.max(0, Number(childrenCount || 0));
  const adults = Math.max(0, Number(adultsCount || 0));
  const priority = selectedPackage?.countPriority || 'Bambini';
  let includedChildren = 0;
  let includedAdults = 0;
  if (priority === 'Bambini') {
    includedChildren = Math.min(children, includedGuests);
    includedAdults = Math.max(0, includedGuests - includedChildren);
  } else {
    includedAdults = Math.min(adults, includedGuests);
    includedChildren = Math.max(0, includedGuests - includedAdults);
  }
  const extraChildren = Math.max(0, children - includedChildren);
  const extraAdults = Math.max(0, adults - includedAdults);
  const missingChildren = Math.max(0, includedChildren - children);
  const missingAdults = Math.max(0, includedAdults - adults);
  const includedGuestCharge = (
    extraChildren * Number(selectedPackage?.extraChildPrice || 0)
    + extraAdults * Number(selectedPackage?.extraAdultPrice || 0)
  );
  const extrasTotal = extras.reduce((sum, extra) => sum + Number(extra.unitPrice || 0) * Number(extra.quantity || 0), 0);
  const eventTotal = packagePrice + includedGuestCharge + extrasTotal + eveningCharge;
  const depositsTotal = deposits.reduce((sum, deposit) => sum + Number(deposit.amount || 0), 0);
  const outstandingBalance = Math.max(0, eventTotal - depositsTotal);
  const settlementAmount = Math.min(outstandingBalance, Math.max(0, Number(settlement.amount || 0)));
  const settlementRemainder = Math.max(0, outstandingBalance - settlementAmount);
  const balance = settlement.registered ? 0 : outstandingBalance;
  useEffect(() => {
    if (settlement.registered || settlementAmountEdited.current) return;
    const amount = outstandingBalance > 0 ? outstandingBalance.toFixed(2) : '';
    setSettlement((current) => current.amount === amount ? current : { ...current, amount });
  }, [outstandingBalance, settlement.registered]);
  const warehouseStock = warehouseMovements.reduce((result, movement) => {
    result[movement.productId] = (result[movement.productId] || 0) + (movement.type === 'load' ? Number(movement.quantity) : -Number(movement.quantity));
    return result;
  }, {});
  const warehouseCost = warehouseLoads.reduce((sum, load) => sum + Number(load.unitCost || 0) * Number(load.quantity || 0), 0);
  const componentProjectedQuantity = (component) => {
    const base = componentBaseProjectedQuantity(component);
    return Math.round((base
      + Number(component.extraChildQuantity || 0) * extraChildren
      + Number(component.extraAdultQuantity || 0) * extraAdults) * 1000) / 1000;
  };

  const componentBaseProjectedQuantity = (component) => {
    const basis = component.calculationBasis || 'Una tantum';
    let baseQuantity = Number(component.quantity || 0);
    if (basis === 'A persona') baseQuantity *= includedGuests;
    if (basis === 'A bambino') baseQuantity *= includedChildren;
    if (basis === 'Ad adulto') baseQuantity *= includedAdults;
    return Math.round(baseQuantity * 1000) / 1000;
  };

  const effectiveComponent = (savedComponent) => {
    const latestDefinition = selectedPackage?.components?.find((item) => item.id === savedComponent.id);
    const sourceItem = [...listino, ...externalServices].find(
      (item) => item.id === (savedComponent.selectedSourceId || savedComponent.sourceId),
    );
    return latestDefinition
      ? {
          ...savedComponent,
          ...latestDefinition,
          selectedName: savedComponent.selectedName || latestDefinition.name,
          selectedSourceId: savedComponent.selectedSourceId || latestDefinition.sourceId,
          selectedAllocations: savedComponent.selectedAllocations,
          personalization: savedComponent.personalization ?? latestDefinition.personalization ?? '',
          customizable: Boolean(savedComponent.customizable || latestDefinition.customizable || sourceItem?.customizable),
        }
      : { ...savedComponent, customizable: Boolean(savedComponent.customizable || sourceItem?.customizable) };
  };

  const availableServiceLines = packageItems.reduce((lines, savedComponent) => {
    const component = effectiveComponent(savedComponent);
    const allocations = component.selectedAllocations?.length ? component.selectedAllocations : [{
      sourceId: component.selectedSourceId || component.sourceId,
      quantity: componentProjectedQuantity(component),
    }];
    allocations.forEach((allocation) => {
      const service = externalServices.find((item) => item.id === allocation.sourceId);
      if (!service) return;
      const category = service.category === 'animation' ? 'Animazione' : service.category === 'catering' ? 'Catering' : 'Altro';
      const group = service.categoryName || category;
      const componentSource = effectiveComponent(savedComponent);
      const composedPieces = componentSource.composable
        ? componentSource.components
        : service.composable
          ? service.components
          : [];
      if (composedPieces?.length) {
        composedPieces.forEach((piece) => {
          const baseServiceQuantity = componentBaseProjectedQuantity(component);
          const pieceBaseQuantity = Number(piece.quantity || 0);
          const pieceQuantity = pieceBaseQuantity * baseServiceQuantity
            + Number(piece.extraChildQuantity || 0) * extraChildren
            + Number(piece.extraAdultQuantity || 0) * extraAdults;
          const key = `${service.id}-${piece.id}`;
          if (!lines[key]) lines[key] = {
            key,
            serviceId: service.id,
            supplierId: service.supplierId,
            category,
            group: `${service.subcategory || service.service} · ${piece.description}`,
            unit: piece.unit,
            cost: 0,
            quantity: 0,
          };
          lines[key].cost += Number(piece.unitPrice || 0) * pieceQuantity;
          lines[key].quantity += pieceQuantity;
        });
      } else {
        const key = `${service.id}`;
        if (!lines[key]) lines[key] = { key, serviceId: service.id, supplierId: service.supplierId, category, group, unit: service.unit, cost: 0, quantity: 0 };
        lines[key].cost += Number(service.unitPrice || 0) * Number(allocation.quantity || 0);
        lines[key].quantity += Number(allocation.quantity || 0);
      }
    });
    return lines;
  }, {});
  extras.forEach((extra) => {
    const service = externalServices.find((item) => item.id === extra.itemId);
    if (!service) return;
    const category = service.category === 'animation' ? 'Animazione' : service.category === 'catering' ? 'Catering' : 'Altro';
    const group = service.categoryName || category;
    if (service.composable && service.components?.length) {
      service.components.forEach((piece) => {
        const pieceQuantity = Number(piece.quantity || 0) * Number(extra.quantity || 0);
        const key = `${service.id}-${piece.id}`;
        if (!availableServiceLines[key]) availableServiceLines[key] = {
          key,
          serviceId: service.id,
          supplierId: service.supplierId,
          category,
          group: `${service.subcategory || service.service} · ${piece.description}`,
          unit: piece.unit,
          cost: 0,
          quantity: 0,
        };
        availableServiceLines[key].cost += Number(piece.unitPrice || 0) * pieceQuantity;
        availableServiceLines[key].quantity += pieceQuantity;
      });
    } else {
      const key = `${service.id}`;
      if (!availableServiceLines[key]) availableServiceLines[key] = { key, serviceId: service.id, supplierId: service.supplierId, category, group, unit: service.unit, cost: 0, quantity: 0 };
      availableServiceLines[key].cost += Number(service.unitPrice || 0) * Number(extra.quantity || 0);
      availableServiceLines[key].quantity += Number(extra.quantity || 0);
    }
  });
  const additionalCostsTotal = additionalCosts.reduce((sum, line) => sum + Number(line.amount || 0), 0);
  const serviceCosts = loadedServiceLines.reduce((totals, line) => {
    const key = line.category === 'Animazione' ? 'animation' : line.category === 'Catering' ? 'catering' : 'other';
    totals[key] += Number(line.cost || 0);
    return totals;
  }, { catering: 0, animation: 0, other: 0 });
  additionalCosts.forEach((line) => {
    const key = line.category === 'Animazione' ? 'animation' : line.category === 'Catering' ? 'catering' : 'other';
    serviceCosts[key] += Number(line.amount || 0);
  });
  const recalculatedTotalCosts = warehouseCost + additionalCostsTotal + loadedServiceLines.reduce((sum, line) => sum + Number(line.cost || 0), 0);
  const firstMargin = eventTotal - recalculatedTotalCosts;
  const isClosed = Boolean(settlement.registered);
  // "Archivia" si attiva solo dopo: 1. evento saldato, 2. scarico magazzino, 3. carica costi.
  const canArchiveEvent = Boolean(initialEvent) && isClosed && warehouseUnloadConfirmed && serviceCostsLoaded && !initialEvent?.archived;
  const packageDisplayOrder = { children: 0, adults: 1, other: 2 };
  const displayedPackageItems = packageItems.flatMap((item) => {
    const component = effectiveComponent(item);
    const service = externalServices.find((entry) => entry.id === (component.selectedSourceId || component.sourceId));
    const isCatering = service?.category === 'catering' || component.category === 'catering';
    const group = cateringGroupFor(component);
    if (isCatering && group === 'children') return [{ ...item, __displayGroup: 'children' }];
    if (isCatering && group === 'adults') return [item];
    if (isCatering && group === 'split') {
      const groups = [];
      if (includedChildren > 0 || (Number(component.extraChildQuantity || 0) > 0 && extraChildren > 0)) {
        groups.push({ ...item, __displayGroup: 'children' });
      }
      if (includedAdults > 0 || (Number(component.extraAdultQuantity || 0) > 0 && extraAdults > 0)) {
        groups.push({ ...item, __displayGroup: 'adults' });
      }
      return groups;
    }
    return [item];
  }).sort(
    (a, b) => packageDisplayOrder[cateringDisplayGroup(a)] - packageDisplayOrder[cateringDisplayGroup(b)],
  );

  const componentProjectedQuantityForGroup = (component, displayGroup) => {
    if (!displayGroup) return componentProjectedQuantity(component);
    const base = Number(component.quantity || 0);
    const group = cateringGroupFor(component);
    if (group === 'children') {
      return Math.round((
        base
        + Number(component.extraChildQuantity || 0) * extraChildren
      ) * 1000) / 1000;
    }
    if (group === 'adults') {
      return Math.round((
        base
        + Number(component.extraAdultQuantity || 0) * extraAdults
      ) * 1000) / 1000;
    }
    const includedTotal = Math.max(1, includedGuests);
    if (displayGroup === 'children') {
      return Math.round((
        base * (component.calculationBasis === 'A persona'
          ? includedChildren
          : includedChildren / includedTotal)
        + Number(component.extraChildQuantity || 0) * extraChildren
      ) * 1000) / 1000;
    }
    return Math.round((
      base * (component.calculationBasis === 'A persona'
        ? includedAdults
        : includedAdults / includedTotal)
      + Number(component.extraAdultQuantity || 0) * extraAdults
    ) * 1000) / 1000;
  };

  const componentAllocations = (component, displayGroup = null) => {
    const projected = componentProjectedQuantityForGroup(component, displayGroup);
    const grouped = displayGroup
      ? component[`selectedAllocations${displayGroup === 'children' ? 'Children' : 'Adults'}`]
      : null;
    if (Array.isArray(grouped)) return grouped;
    const saved = (component.selectedAllocations || []).filter((allocation) =>
      (component.compositionMode || 'article') !== 'category'
      || Boolean([...listino, ...externalServices].find((item) => item.id === allocation.sourceId)),
    );
    if (saved.length) {
      if (!displayGroup) return saved;
      const savedTotal = saved.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
      const scale = savedTotal > 0 ? projected / savedTotal : 0;
      return saved.map((allocation) => ({
        ...allocation,
        quantity: Math.round(Number(allocation.quantity || 0) * scale * 1000) / 1000,
      }));
    }
    if ((component.compositionMode || 'article') === 'category') return [];
    return [{ sourceId: component.sourceId, name: component.name, quantity: projected }];
  };

  const storeComponentAllocations = (component, displayGroup, allocations) => {
    if (!displayGroup) return { ...component, selectedAllocations: allocations };
    const field = displayGroup === 'children' ? 'selectedAllocationsChildren' : 'selectedAllocationsAdults';
    const otherField = displayGroup === 'children' ? 'selectedAllocationsAdults' : 'selectedAllocationsChildren';
    const otherGroup = displayGroup === 'children' ? 'adults' : 'children';
    const otherAllocations = componentAllocations(component, otherGroup).map((allocation) => ({ ...allocation }));
    const combined = [...allocations, ...otherAllocations].reduce((rows, allocation) => {
      const existing = rows.find((row) => row.sourceId === allocation.sourceId);
      if (existing) {
        existing.quantity = Math.round((Number(existing.quantity || 0) + Number(allocation.quantity || 0)) * 1000) / 1000;
        existing.personalization = allocation.personalization || existing.personalization || '';
      } else {
        rows.push({ ...allocation, quantity: Number(allocation.quantity || 0) });
      }
      return rows;
    }, []);
    return {
      ...component,
      [field]: allocations.map((allocation) => ({ ...allocation })),
      [otherField]: otherAllocations,
      selectedAllocations: combined,
    };
  };

  const evenlyDistributedAllocations = (allocations, total, unit) => {
    if (!allocations.length) return [];
    const isPieces = String(unit || '').toLocaleLowerCase('it') === 'pz';
    const count = allocations.length;
    const pieces = Math.max(0, Math.floor(Number(total || 0)));
    if (isPieces) {
      const base = Math.floor(pieces / count);
      let remainder = pieces % count;
      return allocations.map((allocation) => ({
        ...allocation,
        quantity: base + (remainder-- > 0 ? 1 : 0),
      }));
    }
    return allocations.map((allocation) => ({
      ...allocation,
      quantity: Math.round((Number(total || 0) / count) * 1000) / 1000,
    }));
  };
  const sequentialAllocations = (allocations, total) => {
    let remaining = Math.max(0, Number(total || 0));
    return allocations.map((allocation) => {
      const desired = Math.max(0, Number(allocation.quantity || 0));
      const quantity = Math.min(desired, remaining);
      remaining = Math.max(0, remaining - quantity);
      return { ...allocation, quantity: Math.round(quantity * 1000) / 1000 };
    });
  };

  const getComponentAlternatives = (component) => {
    const latestDefinition = selectedPackage?.components?.find((item) => item.id === component.id) || {};
    const configured = latestDefinition.alternatives ?? component.alternatives ?? [];
    const sameCategory = latestDefinition.sameCategory ?? component.sameCategory;
    const catalogItem = [...listino, ...externalServices].find(
      (item) => item.id === (latestDefinition.sourceId ?? component.sourceId),
    );
    const category = latestDefinition.category ?? component.category ?? catalogItem?.category;
    const categoryName = latestDefinition.categoryName ?? component.categoryName ?? catalogItem?.categoryName;
    const sourceId = latestDefinition.sourceId ?? component.sourceId;
    const usedByOtherLines = new Set([
      ...packageItems
        .filter((item) => item.id !== component.id && (item.calculationBasis || 'Una tantum') === 'Una tantum')
        .flatMap((item) => (item.selectedAllocations?.length
          ? item.selectedAllocations.filter((allocation) => Number(allocation.quantity || 0) > 0).map((allocation) => allocation.sourceId)
          : [item.selectedSourceId || item.sourceId])),
      ...extras
        .filter((extra) => normalizeItemName(extra.unit) === 'una tantum')
        .map((extra) => extra.itemId),
    ].filter(Boolean));
    const isListinoCategory = Boolean(component.source === 'listino')
      || Boolean(catalogItem?.article)
      || component.compositionMode === 'category' && !['animation', 'catering'].includes(category);
    const categoryKey = categoryName || category || catalogItem?.category;
    const serviceCategoryItems = sameCategory
      ? externalServices
          .filter((item) => (
            item.id !== sourceId
            && item.category === category
            && (
              !categoryName
              || item.categoryName === categoryName
              || item.categoryName?.localeCompare(categoryName, 'it', { sensitivity: 'base' }) === 0
            )
          ))
          .map((item) => ({
            id: `same-${item.id}`,
            source: 'external',
            sourceId: item.id,
            name: item.subcategory || item.service,
            detail: `${item.categoryName || item.category} · ${item.unit}`,
          }))
      : [];
    const listinoCategoryItems = sameCategory
      ? listino
          .filter((item) => (
            item.id !== sourceId
            && (
              item.category === categoryKey
              || item.category?.localeCompare(categoryKey || '', 'it', { sensitivity: 'base' }) === 0
            )
            && (String(item.unit).toLowerCase() === String(component.unit || catalogItem?.unit || '').toLowerCase())
          ))
          .map((item) => ({
            id: `same-list-${item.id}`,
            source: 'listino',
            sourceId: item.id,
            name: item.article,
            detail: `${item.category} · ${item.unit}`,
          }))
      : [];
    const sameCategoryItems = isListinoCategory ? listinoCategoryItems : serviceCategoryItems;
    return [...configured, ...sameCategoryItems]
      .filter((item) => !usedByOtherLines.has(item.sourceId))
      .filter((item, index, items) => items.findIndex((entry) => entry.sourceId === item.sourceId) === index);
  };

  useEffect(() => {
    if (initialEvent?.packageItems && initialEvent.packageId === packageId) return;
    setPackageItems((selectedPackage?.components || []).map((component) => ({
      ...component,
      selectedName: component.name,
      selectedSourceId: component.sourceId,
    })));
  }, [packageId, selectedPackage]);

  useEffect(() => {
    setPackageItems((items) => items.map((savedComponent) => {
      if (!effectiveComponent(savedComponent).sameCategory) return savedComponent;
      const component = effectiveComponent(savedComponent);
      if ((component.compositionMode || 'article') === 'category') {
        const validAllocations = (savedComponent.selectedAllocations || []).filter((allocation) =>
          Boolean([...listino, ...externalServices].find((item) => item.id === allocation.sourceId)),
        );
        if (validAllocations.length !== (savedComponent.selectedAllocations || []).length) {
          return { ...savedComponent, selectedAllocations: validAllocations };
        }
      }
      const projected = componentProjectedQuantity(component);
      const current = componentAllocations(component);
      const isBeingEdited = Object.values(allocationDrafts).some((draft) => draft.startsWith(`${savedComponent.id}:`));
      const hasManualDistribution = (savedComponent.selectedAllocations || []).length > 1;
      if ((component.compositionMode || 'article') === 'category') return savedComponent;
      if (
        isBeingEdited
        || hasManualDistribution
        || Math.abs(current.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0) - projected) < 0.000001
      ) {
        return savedComponent;
      }
      return {
        ...savedComponent,
        selectedAllocations: [{ sourceId: component.sourceId, name: component.name, quantity: projected }],
      };
    }));
  }, [childrenCount, adultsCount, includedChildren, includedAdults, extraChildren, extraAdults, allocationDrafts]);

  const addExtra = () => {
    if (extraSource === 'manual') {
      if (!manualExtra.trim()) return;
      if (usedUnaTantumNames.has(normalizeItemName(manualExtra))) {
        window.alert('Questa voce Una tantum è già presente nell’evento e non può essere inserita nuovamente.');
        return;
      }
      setExtras((items) => [...items, {
        rowId: crypto.randomUUID(),
        source: 'manual',
        itemId: '',
        name: manualExtra.trim(),
        detail: 'Voce manuale',
        unit: 'Una tantum',
        unitPrice: Number(manualPrice || 0),
        quantity: 1,
      }]);
      setManualExtra('');
      setManualPrice('');
      return;
    }

    const items = extraSource === 'listino' ? listino : externalServices;
    const item = items.find((entry) => entry.id === extraId);
    if (!item) return;
    const supplier = extraSource === 'external'
      ? externalSuppliers.find((entry) => entry.id === item.supplierId)
      : null;
    if (usedUnaTantumIds.has(item.id)) {
      window.alert('Questa voce Una tantum è già presente nell’evento e non può essere inserita nuovamente.');
      return;
    }
    const packageComponents = packages.find((entry) => entry.id === packageId)?.components || [];
    const includedInPackage = packageItems.length
      ? packageItems.some((component) => (component.selectedSourceId || component.sourceId) === item.id)
      : packageComponents.some((component) => component.sourceId === item.id);
    const alreadyAdded = extras.some((extra) => extra.itemId === item.id);
    if (extraSource === 'listino' && item.nonRepeatable && (includedInPackage || alreadyAdded)) {
      window.alert(`${item.article} è marcato come non ripetibile ed è già presente nell’evento.`);
      return;
    }
    setExtras((current) => [...current, {
      rowId: crypto.randomUUID(),
      source: extraSource,
      itemId: item.id,
      name: extraSource === 'listino' ? item.article : (item.subcategory || item.service),
      detail: extraSource === 'listino' ? `Listino · ${item.unit}` : `${supplier?.company || 'Servizio esterno'} · ${item.unit}`,
      unit: item.unit,
      unitPrice: Number(extraSource === 'listino' ? item.price : item.salePrice),
      quantity: 1,
      nonRepeatable: Boolean(extraSource === 'listino' && item.nonRepeatable),
      customizable: Boolean(item.customizable),
      personalization: '',
    }]);
    setExtraId('');
  };

  const saveEvent = (allowIncomplete = false, saveAsOption = false, confirmModification = true, archiveAfterSave = false) => {
    const conflict = findBookingConflict({
      bookings: allBookings,
      date: scheduledDate,
      room: scheduledRoom,
      start: scheduledStart,
      duration,
      excludeId: initialEvent?.id,
    });
    if (conflict) {
      window.alert(`Data o orario non disponibili: ${conflict.reason}.`);
      return;
    }
    const invalidAllocation = packageItems.map(effectiveComponent).find((component) => {
      const categoryControlled = Boolean(component.sameCategory)
        || component.compositionMode === 'category'
        || Array.isArray(component.selectedAllocationsChildren)
        || Array.isArray(component.selectedAllocationsAdults);
      if (!categoryControlled) return false;
      const total = componentAllocations(component).reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
      return componentProjectedQuantity(component) > 0
        && (componentAllocations(component).length === 0
          || Math.abs(total - componentProjectedQuantity(component)) >= 0.000001);
    });
    const allocationValidationRequired = !initialEvent || bookingStep <= 2;
    const blockingInvalidAllocation = allocationValidationRequired ? invalidAllocation : null;
    const incomplete = !packageId
      || Boolean(blockingInvalidAllocation);
    const totalDeposits = deposits.reduce((sum, deposit) => sum + Number(deposit.amount || 0), 0);
    if (totalDeposits < 50 && !saveAsOption) {
      setOptionSavePending({ allowIncomplete });
      return;
    }
    if (confirmModification && initialEvent && !window.confirm('Confermare il salvataggio delle modifiche apportate?')) return;
    if (saveAsOption && !optionExpiresAt) {
      window.alert('Indica la data entro cui mantenere l’opzione.');
      return;
    }
    if (saveAsOption && optionExpiresAt < getLocalDateKey()) {
      window.alert('La scadenza dell’opzione non può essere precedente a oggi.');
      return;
    }
    if (!allowIncomplete && !saveAsOption) {
      if (!deposits.some((deposit) => Number(deposit.amount || 0) > 0)) {
        window.alert('Per salvare la prenotazione è necessario registrare un acconto minimo di 50,00 €.');
        return;
      }
      if (blockingInvalidAllocation) {
        window.alert(`Le quantità di "${blockingInvalidAllocation.name}" devono coincidere con il totale previsto per il pacchetto.`);
        return;
      }
    }
    const client = clients.find((item) => item.id === clientId);
    const detailedExtras = extras.map((extra) => ({
      ...extra,
      lineTotal: Number(extra.unitPrice) * extra.quantity,
    }));
    onSave({
      clientId,
      clientName: client ? `${client.surname} ${client.name}` : initialEvent?.clientName || '',
      packageId,
      packageName: selectedPackage?.name || initialEvent?.packageName || '',
      packagePrice: Number(selectedPackage?.price || initialEvent?.packagePrice || 0),
      eveningExtraEnabled,
      eveningExtraPrice: Number(readEventSettings().eveningExtraPrice || 0),
      eveningCharge,
      eveningChargeOverride: eveningApplicable ? eveningChargeOverride : null,
      packageDescription: selectedPackage?.longDescription || initialEvent?.packageDescription || '',
      date: scheduledDate,
      room: scheduledRoom,
      start: scheduledStart,
      startEnd: getSlotEnd(scheduledStart, duration),
      duration: Number(duration),
      packageItems,
      childrenCount: children,
      adultsCount: adults,
      includedGuests,
      includedChildren,
      includedAdults,
      missingChildren,
      missingAdults,
      extraChildren,
      extraAdults,
      extraChildPrice: Number(selectedPackage?.extraChildPrice || 0),
      extraAdultPrice: Number(selectedPackage?.extraAdultPrice || 0),
      includedGuestCharge,
      extras: detailedExtras,
      deposits: deposits.map((deposit) => ({ ...deposit, amount: Number(deposit.amount) })),
      depositsTotal,
      balance,
      settlement: {
        ...settlement,
        amount: settlementAmount,
        remainder: settlementRemainder,
      },
      loadedServiceLines,
      serviceCostsLoaded,
      additionalCosts,
      warehouseLoads,
      warehouseUnloadConfirmed,
      warehouseCost,
      serviceCosts,
      totalCosts: recalculatedTotalCosts,
      firstMargin,
      total: eventTotal,
      title: client ? `${client.surname} ${client.name}` : initialEvent?.title || 'Evento',
      celebrantFirstName: celebrantFirstName.trim(),
      celebrantLastName: celebrantLastName.trim(),
      celebrantAge: celebrantAge === '' ? '' : Number(celebrantAge),
      eventType: eventType.trim(),
      theme: theme.trim(),
      notes: notes.trim(),
      completionStatus: saveAsOption
        ? 'option'
        : (initialEvent && bookingStep > 2 && invalidAllocation
          ? initialEvent.completionStatus
          : (incomplete || allowIncomplete && blockingInvalidAllocation ? 'incomplete' : 'complete')),
      bookingType: saveAsOption || totalDeposits < 50 ? 'option' : 'reservation',
      optionExpiresAt: saveAsOption ? optionExpiresAt : null,
      archived: archiveAfterSave || Boolean(initialEvent?.archived),
      archivedAt: archiveAfterSave ? new Date().toISOString() : initialEvent?.archivedAt || null,
    });
    setIsDirty(false);
  };

  return (
    <div className="modal-backdrop booking-page-backdrop" role="presentation" onMouseDown={requestClose}>
      <section className={`client-modal booking-modal booking-page-step-${bookingStep}`} role="dialog" aria-modal="true" aria-labelledby="booking-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div className="booking-heading-title"><p className="eyebrow">{initialEvent ? 'MODIFICA EVENTO' : 'NUOVO EVENTO'}</p><div className="booking-title-row"><h2 id="booking-title">{initialEvent ? 'Scheda evento' : 'Conferma prenotazione'}</h2>{initialEvent && <button type="button" className="secondary-button booking-schedule-edit-button" onClick={() => {
            setPickerDate(scheduledDate);
            setPickerRoom(scheduledRoom);
            setScheduleMonth(new Date(new Date(`${scheduledDate}T12:00:00`).getFullYear(), new Date(`${scheduledDate}T12:00:00`).getMonth(), 1));
            setSchedulePickerOpen(true);
          }}><CalendarDays size={16} /> MODIFICA</button>}</div></div>
          <div className="event-protected-field package-picker-field booking-header-packages">
            <div className="booking-package-guests-summary">
              <span><strong>Bambini:</strong> {children} <small>({includedChildren} da pacchetto)</small></span>
              <span><strong>Adulti:</strong> {adults} <small>({includedAdults} da pacchetto)</small></span>
            </div>
            <div className="package-picker" role="radiogroup" aria-label="Seleziona pacchetto">
              {selectablePackages.map((item) => <button type="button" role="radio" aria-checked={packageId === item.id} className={packageId === item.id ? 'selected' : ''} key={item.id} onClick={() => {
                if (packageId === item.id) return;
                if (packageId && !window.confirm('Sostituire il pacchetto selezionato? Le voci del pacchetto verranno aggiornate.')) return;
                setPackageId(item.id);
                setEditPackage(false);
                markDirty();
              }}>
                <span className="package-picker-check">{packageId === item.id ? '✓' : ''}</span>
                <strong>{item.name}</strong>
                <small>{item.guestCount} persone</small>
                <b>{money(item.price)}</b>
              </button>)}
            </div>
          </div>
          <button className="icon-button" onClick={requestClose} aria-label="Chiudi"><X size={19} /></button>
        </div>
        <div className="booking-summary">
          <span><CalendarDays size={16} />{formattedDate}</span>
          <span><DoorOpen size={16} />Sala {scheduledRoom}</span>
          <span><Clock3 size={16} />{scheduledStart} – {getSlotEnd(scheduledStart, duration)}</span>
        </div>
        <div className="booking-progress" aria-label="Fasi conferma prenotazione">
          {[
            ['Dati evento', 1],
            ['Pacchetto', 2],
            ['Servizi extra', 3],
            ['Pagamenti', 4],
            ['Costi', 5],
          ].map(([label, step]) => <button type="button" key={step} className={bookingStep === step ? 'active' : bookingStep > step ? 'complete' : ''} onClick={() => setBookingStep(step)}><span>{step}</span>{label}</button>)}
        </div>
        <form id="booking-event-form" className={`booking-step-${bookingStep}`} onChange={markDirty} onClick={(event) => {
          if (event.target.closest('button[type="button"]')) markDirty();
        }} onSubmit={(event) => {
          event.preventDefault();
          saveEvent(false);
        }}>
          <div className="event-identity-fields form-grid">
            <label>Nome festeggiato<input value={celebrantFirstName} onChange={(event) => { setCelebrantFirstName(event.target.value); markDirty(); }} placeholder="Nome" /></label>
            <label>Cognome festeggiato<input value={celebrantLastName} onChange={(event) => { setCelebrantLastName(event.target.value); markDirty(); }} placeholder="Cognome" /></label>
            <label>Età festeggiato<input type="number" min="0" max="120" value={celebrantAge} onChange={(event) => { setCelebrantAge(event.target.value); markDirty(); }} placeholder="Età" /></label>
            <label>Tipo di evento<input value={eventType} onChange={(event) => { setEventType(event.target.value); markDirty(); }} placeholder="Es. Compleanno" /></label>
            <label>Tema scelto<input value={theme} onChange={(event) => { setTheme(event.target.value); markDirty(); }} placeholder="Es. Principesse" /></label>
          </div>
          <div className="form-grid booking-fields-grid">
            <select className="client-required-value" value={packageId} onChange={() => {}} required aria-hidden="true" tabIndex="-1">
              <option value="">Seleziona pacchetto</option>
              {selectablePackages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            <div className="event-protected-field client-search-field full-width"><div>
              <label>Cliente *</label>
              {selectedClient && <div className="selected-client-pill"><span>{selectedClient.surname} {selectedClient.name}</span><small>{selectedClient.phone1}</small></div>}
              {editClient && <>
                <input value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} placeholder="Cerca per cognome, nome o telefono..." autoFocus aria-label="Cerca cliente" />
                {clientSearch.trim() && <div className="client-search-results">
                  {filteredClients.map((client) => <button key={client.id} type="button" className={client.id === clientId ? 'selected' : ''} onClick={() => { setClientId(client.id); setClientSearch(`${client.surname} ${client.name}`); setEditClient(false); }}><strong>{client.surname} {client.name}</strong><small>{client.phone1}{client.email ? ` · ${client.email}` : ''}</small></button>)}
                  {!filteredClients.length && <p>Nessun cliente trovato.</p>}
                </div>}
              </>}
              <input className="client-required-value" tabIndex="-1" aria-hidden="true" value={clientId} onChange={() => {}} required readOnly />
            </div><div className="client-field-actions"><button type="button" className={`secondary-button client-edit-button${editClient ? ' active' : ''}`} onClick={() => { setEditClient((value) => !value); if (!editClient && selectedClient) setClientSearch(`${selectedClient.surname} ${selectedClient.name}`); }}>{editClient ? <><X size={16} /> Fine</> : <><Pencil size={16} /> Modifica</>}</button><button type="button" className="secondary-button new-client-shortcut" onClick={() => setShowNewClient(true)}><Plus size={16} /> Nuovo cliente</button></div></div>
            {selectedPackage && <div className="event-guests-box full-width">
              <div className="package-included-guests"><span>Compresi nel pacchetto</span><strong>{includedGuests}</strong><small>{selectedPackage.guestType} · conteggio prima {priority}</small></div>
              <label>Bambini reali<input type="number" min="0" step="1" value={childrenCount} onChange={(event) => setChildrenCount(event.target.value)} placeholder="0" /></label>
              <label>Adulti reali<input type="number" min="0" step="1" value={adultsCount} onChange={(event) => setAdultsCount(event.target.value)} placeholder="0" /></label>
              <div className="guest-allocation included-allocation"><span>Invitati compresi</span><strong>{includedChildren} bambini</strong><strong>{includedAdults} adulti</strong>{(missingChildren > 0 || missingAdults > 0) && <small>Posti mancanti assegnati al pacchetto: {missingChildren} bambini · {missingAdults} adulti</small>}</div>
              <div className="guest-allocation extra-allocation"><span>Invitati extra</span><strong>{extraChildren} bambini</strong><strong>{extraAdults} adulti</strong></div>
            </div>}
            {packageItems.length > 0 && <div className="event-package-components full-width"><span className="event-section-title">Voci comprese nel pacchetto</span>{displayedPackageItems.map((savedComponent, displayIndex) => {
              const displayGroup = cateringDisplayGroup(savedComponent);
              const previousGroup = displayIndex > 0 ? cateringDisplayGroup(displayedPackageItems[displayIndex - 1]) : null;
              const groupLabel = displayGroup === 'children' ? 'Catering Bambini' : displayGroup === 'adults' ? 'Catering Adulti' : 'Altre voci';
              const component = effectiveComponent(savedComponent);
              const alternatives = getComponentAlternatives(component);
              const isEditable = Boolean(component.modifiable || component.sameCategory);
              const rowKey = `${component.id}:${displayGroup}`;
              const componentEditEnabled = Boolean(editableComponents[rowKey]);
              const projected = componentProjectedQuantityForGroup(component, savedComponent.__displayGroup || null);
              const allocations = componentAllocations(component, savedComponent.__displayGroup || null);
              const allocationTotal = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
              const allocationDifference = Math.round((projected - allocationTotal) * 1000) / 1000;
              const categoryMode = (component.compositionMode || 'article') === 'category';
              const allocationOptions = [
                ...(!categoryMode && component.sourceId
                  ? [{ id: component.sourceId, sourceId: component.sourceId, name: component.name, unit: component.unit }]
                  : []),
                ...alternatives,
              ].filter((item, index, items) =>
                item.sourceId
                && items.findIndex((entry) => entry.sourceId === item.sourceId) === index,
              );
              const searchTerm = allocationSearch[rowKey] || '';
              const searchResults = categoryMode
                ? allocationOptions.filter((option) =>
                    option.name.toLocaleLowerCase('it').includes(searchTerm.toLocaleLowerCase('it'))
                    && !allocations.some((allocation) => allocation.sourceId === option.sourceId),
                  ).slice(0, 10)
                : [];
              const selectedCatalogItem = [...listino, ...externalServices].find(
                (item) => item.id === (component.selectedSourceId || component.sourceId),
              );
              const directPersonalizationMissing = Boolean(
                (component.selectedSourceId && component.selectedSourceId !== component.sourceId
                  ? selectedCatalogItem?.customizable
                  : component.customizable || selectedCatalogItem?.customizable)
                && !String(component.personalization || savedComponent.personalization || '').trim(),
              );
              const allocationPersonalizationMissing = (Boolean(component.sameCategory) || categoryMode) && allocations.some((allocation) => {
                const catalogItem = [...listino, ...externalServices].find((item) => item.id === allocation.sourceId);
                return Number(allocation.quantity || 0) > 0
                  && Boolean(catalogItem?.customizable)
                  && !String(allocation.personalization || '').trim();
              });
              const sameCategoryIncomplete = Boolean(component.sameCategory)
                && categoryMode
                && projected > 0
                && (
                  allocations.length === 0
                  || Math.abs(allocationDifference) >= 0.000001
                  || allocations.every((allocation) => !allocation.sourceId || Number(allocation.quantity || 0) <= 0)
                );
              const hasSavedPersonalization = Boolean(
                String(component.personalization || savedComponent.personalization || '').trim()
                || allocations.some((allocation) => String(allocation.personalization || '').trim()),
              );
              const slotIncomplete = (!hasSavedPersonalization && (directPersonalizationMissing || allocationPersonalizationMissing))
                || sameCategoryIncomplete;
              return <div className="event-component-group-item" key={`${component.id}-${displayGroup}`}>{previousGroup !== displayGroup && <div className={`event-catering-section ${displayGroup}`}><span>{groupLabel}</span></div>}<div className={`${isEditable ? 'event-component editable' : 'event-component'}${slotIncomplete ? ' slot-incomplete' : ''}`}><div className="event-component-name"><strong>{quantityText(projected)} {component.unit || ''} · {categoryMode ? component.categoryName || component.category || component.selectedName : component.selectedName || component.name}</strong><small>{quantityText(component.quantity)} {component.unit || ''} · {component.calculationBasis || 'Una tantum'} + {quantityText(component.extraChildQuantity || 0)} {component.unit || ''} per bambino extra + {quantityText(component.extraAdultQuantity || 0)} {component.unit || ''} per adulto extra</small>{isEditable && <span>Modificabile{component.sameCategory ? ' · stessa categoria' : ''}</span>}{isEditable && <button type="button" className={componentEditEnabled ? 'component-edit active' : 'component-edit'} onClick={() => {
                if (componentEditEnabled && allocationTotal > projected) {
                  const excess = Math.round((allocationTotal - projected) * 1000) / 1000;
                  if (!window.confirm(`Le quantità distribuite superano il totale di ${quantityText(excess)} ${component.unit || ''}.\nPremi OK per aggiungerle come extra al prezzo di listino, oppure Annulla per tornare alla modifica.`)) return;
                  const baseline = sequentialAllocations(
                    allocations.map((allocation) => ({ ...allocation })),
                    projected,
                  );
                  let excessRemaining = excess;
                  const extraRows = allocations.map((allocation) => {
                    const base = baseline.find((entry) => entry.sourceId === allocation.sourceId);
                    const positiveDifference = Math.max(0, Number(allocation.quantity || 0) - Number(base?.quantity || 0));
                    const quantity = Math.min(positiveDifference, excessRemaining);
                    excessRemaining = Math.max(0, excessRemaining - quantity);
                    const catalogItem = [...listino, ...externalServices].find((entry) => entry.id === allocation.sourceId);
                    if (!quantity || !catalogItem) return null;
                    return {
                      rowId: crypto.randomUUID(),
                      source: catalogItem.article ? 'listino' : 'external',
                      itemId: allocation.sourceId,
                      name: allocation.name,
                      detail: `Extra da ${component.categoryName || component.name}`,
                      unit: component.unit || catalogItem.unit,
                      unitPrice: Number(catalogItem.article ? catalogItem.price : catalogItem.salePrice || 0),
                      quantity,
                      lineTotal: Number(catalogItem.article ? catalogItem.price : catalogItem.salePrice || 0) * quantity,
                      personalization: allocation.personalization || '',
                      extraGroup: savedComponent.__displayGroup || (Number(component.extraChildQuantity || 0) > 0 ? 'children' : 'adults'),
                    };
                  }).filter(Boolean);
                  setExtras((items) => [...items, ...extraRows]);
                  setPackageItems((items) => items.map((item) => item.id === component.id
                    ? storeComponentAllocations(item, savedComponent.__displayGroup || null, baseline)
                    : item));
                }
                setEditableComponents((current) => ({ ...current, [rowKey]: !current[rowKey] }));
              }}>{componentEditEnabled ? 'Fine' : 'Modifica'}</button>}</div>{component.composable && component.components?.length > 0 && <div className="event-composed-pieces">{component.components.map((piece) => {
                const childExtra = displayGroup === 'adults' ? 0 : Number(piece.extraChildQuantity || 0) * extraChildren;
                const adultExtra = displayGroup === 'children' ? 0 : Number(piece.extraAdultQuantity || 0) * extraAdults;
                const componentBase = savedComponent.__displayGroup
                  ? projected - Number(component.extraChildQuantity || 0) * (displayGroup === 'children' ? extraChildren : 0) - Number(component.extraAdultQuantity || 0) * (displayGroup === 'adults' ? extraAdults : 0)
                  : componentBaseProjectedQuantity(component);
                return <div key={`${piece.id}-${displayGroup}`}><span>{piece.description}</span><strong>{quantityText(
                  Number(piece.quantity || 0) * componentBase
                    + childExtra
                    + adultExtra,
                )} {piece.unit}</strong></div>;
              })}</div>}{component.sameCategory ? <div className={`same-category-allocation ${componentEditEnabled ? '' : 'locked'}`}>
                {categoryMode && componentEditEnabled && <div className="category-article-search"><input value={searchTerm} onChange={(event) => setAllocationSearch((current) => ({ ...current, [rowKey]: event.target.value }))} placeholder="Cerca articolo della categoria..." aria-label={`Cerca articoli ${component.categoryName || component.name}`} /><div>{searchResults.map((option) => <button type="button" key={option.sourceId} onClick={() => {
                  setPackageItems((items) => items.map((item) => item.id === component.id
                    ? storeComponentAllocations(item, savedComponent.__displayGroup || null, evenlyDistributedAllocations([...componentAllocations(item, savedComponent.__displayGroup || null), {
                      sourceId: option.sourceId,
                      name: option.name,
                      quantity: 0,
                      personalization: '',
                    }], projected, component.unit))
                    : item));
                  setAllocationSearch((current) => ({ ...current, [rowKey]: '' }));
                }}><span>{option.name}</span><small>{component.unit || ''}</small></button>)}</div></div>}
                {(categoryMode ? allocations
                  .filter((allocation) => Boolean([...listino, ...externalServices].find((item) => item.id === allocation.sourceId)))
                  .map((allocation) => ({ sourceId: allocation.sourceId, name: allocation.name }))
                  : allocationOptions).map((option) => {
                  const allocation = allocations.find((entry) => entry.sourceId === option.sourceId);
                  return <label key={option.sourceId}><span>{option.name} ({component.unit || ''})</span><input
                    type={['kg', 'lt', 'l'].includes(String(component.unit).toLowerCase()) ? 'text' : 'number'}
                    inputMode="decimal"
                    min="0"
                    value={allocationDrafts[`${rowKey}:${option.sourceId}`] ?? allocation?.quantity ?? 0}
                    disabled={!componentEditEnabled}
                    aria-label={`Quantità ${option.name}`}
                    onChange={(event) => {
                      const draftKey = `${rowKey}:${option.sourceId}`;
                      const text = event.target.value;
                      setAllocationDrafts((drafts) => ({ ...drafts, [draftKey]: text }));
                      if (text === '' || text.endsWith(',') || text.endsWith('.')) return;
                      const normalized = text.replace(',', '.');
                      if (!/^\d*\.?\d*$/.test(normalized)) return;
                      const quantity = Math.max(0, Number(normalized));
                      if (!Number.isFinite(quantity)) return;
                      if (
                        quantity > 0
                        && option.sourceId !== component.sourceId
                        && usedUnaTantumIds.has(option.sourceId)
                        && !getComponentAlternatives(component).some((alternative) => alternative.sourceId === option.sourceId)
                      ) return;
                      setPackageItems((items) => items.map((item) => {
                        if (item.id !== component.id) return item;
                        const base = componentAllocations(item, savedComponent.__displayGroup || null);
                        const choices = categoryMode
                          ? base.map((entry) => ({ sourceId: entry.sourceId, name: entry.name }))
                          : allocationOptions;
                        const next = choices.map((choice) => {
                          const previous = base.find((entry) => entry.sourceId === choice.sourceId);
                          return {
                            ...previous,
                            sourceId: choice.sourceId,
                            name: choice.name,
                            quantity: choice.sourceId === option.sourceId
                              ? quantity
                              : Number(previous?.quantity || 0),
                          };
                        });
                        return storeComponentAllocations(item, savedComponent.__displayGroup || null, next);
                      }));
                    }}
                    onBlur={() => {
                      const draftKey = `${rowKey}:${option.sourceId}`;
                      const text = allocationDrafts[draftKey];
                      if (text !== undefined) {
                        const quantity = Math.max(0, Number(text.replace(',', '.')) || 0);
                        setPackageItems((items) => items.map((item) => {
                          if (item.id !== component.id) return item;
                          return storeComponentAllocations(
                            item,
                            savedComponent.__displayGroup || null,
                            componentAllocations(item, savedComponent.__displayGroup || null).map((entry) =>
                              entry.sourceId === option.sourceId ? { ...entry, quantity } : entry,
                            ),
                          );
                        }));
                        setAllocationDrafts((drafts) => {
                          const next = { ...drafts };
                          delete next[draftKey];
                          return next;
                        });
                      }
                    }}
                  />{(() => {
                    const catalogItem = [...listino, ...externalServices].find((item) => item.id === option.sourceId);
                    const customizable = Boolean(catalogItem?.customizable);
                    return customizable ? <textarea
                      value={allocation?.personalization || ''}
                      disabled={!componentEditEnabled}
                      placeholder="Personalizzazione: nome, età, tema..."
                      aria-label={`Personalizzazione ${option.name}`}
                      onChange={(event) => setPackageItems((items) => items.map((item) => item.id === component.id
                        ? storeComponentAllocations(
                            item,
                            savedComponent.__displayGroup || null,
                            componentAllocations(item, savedComponent.__displayGroup || null).map((entry) =>
                              entry.sourceId === option.sourceId ? { ...entry, personalization: event.target.value } : entry,
                            ),
                          )
                        : item))}
                    /> : null;
                  })()}{categoryMode && componentEditEnabled && <button
                    type="button"
                    className="allocation-remove-button"
                    aria-label={`Rimuovi ${option.name}`}
                    onClick={() => {
                      if (!window.confirm(`Rimuovere "${option.name}" dalla categoria?`)) return;
                      setPackageItems((items) => items.map((item) => {
                        if (item.id !== component.id) return item;
                        const remaining = componentAllocations(item, savedComponent.__displayGroup || null)
                          .filter((entry) => entry.sourceId !== option.sourceId);
                        return storeComponentAllocations(
                          item,
                          savedComponent.__displayGroup || null,
                          evenlyDistributedAllocations(remaining, projected, component.unit),
                        );
                      }));
                      setAllocationDrafts((drafts) => Object.fromEntries(
                        Object.entries(drafts).filter(([key]) => key !== `${rowKey}:${option.sourceId}`),
                      ));
                    }}
                  ><Trash2 size={13} /></button>}</label>;
                })}
                <div className={Math.abs(allocationDifference) < 0.000001 ? 'allocation-total valid' : 'allocation-total invalid'}>
                  <span>Totale distribuito</span>
                  <strong>{quantityText(allocationTotal)} / {quantityText(projected)} {component.unit || ''}</strong>
                  {Math.abs(allocationDifference) >= 0.000001 && <em>{allocationDifference > 0 ? `Mancano ${quantityText(allocationDifference)} ${component.unit || ''}` : `Eccedono ${quantityText(Math.abs(allocationDifference))} ${component.unit || ''}`}</em>}
                </div>
              </div> : component.modifiable && alternatives.length > 0 &&               <select aria-label={`Sostituisci ${component.name}`} disabled={!componentEditEnabled} value={component.selectedSourceId || component.sourceId} onChange={(event) => {
              const sourceId = event.target.value;
              const alternative = alternatives.find((item) => item.sourceId === sourceId);
              setPackageItems((items) => items.map((item) => item.id === component.id ? {
                ...item,
                selectedName: alternative?.name || component.name,
                selectedSourceId: sourceId,
                selectedUnit: alternative?.unit || component.unit,
              } : item));
            }}><option value={component.sourceId}>{component.name}</option>{alternatives.map((alternative) => {
              const listItem = listino.find((item) => item.id === alternative.sourceId);
              const usedElsewhere = packageItems.some((item) => item.id !== component.id && item.selectedSourceId === alternative.sourceId)
                || extras.some((extra) => extra.itemId === alternative.sourceId);
              const unavailable = Boolean(listItem?.nonRepeatable && usedElsewhere);
              return <option key={alternative.id} value={alternative.sourceId} disabled={unavailable}>{alternative.name}{unavailable ? ' · già presente' : ''}</option>;
            })}</select>}{component.customizable && !component.sameCategory && <label className="personalization-field"><span>Personalizzazione</span><textarea value={component.personalization || ''} rows="2" placeholder="Nome, età, tema, personaggio..." onChange={(event) => setPackageItems((items) => items.map((item) => item.id === component.id ? { ...item, personalization: event.target.value } : item))} /></label>}{isEditable && alternatives.length === 0 && !component.sameCategory && <small className="no-alternatives">Nessuna alternativa disponibile. Configurala nel pacchetto.</small>}</div></div>;
            })}</div>}
            <div className="extra-editor full-width">
              <span className="extra-title event-section-title">Voci aggiuntive</span>
              <div className="component-source-picker">
                <button type="button" className={extraSource === 'listino' ? 'active' : ''} onClick={() => { setExtraSource('listino'); setExtraId(''); }}>Listino</button>
                <button type="button" className={extraSource === 'external' ? 'active' : ''} onClick={() => { setExtraSource('external'); setExtraId(''); }}>Servizi esterni</button>
                <button type="button" className={extraSource === 'manual' ? 'active' : ''} onClick={() => { setExtraSource('manual'); setExtraId(''); }}>Voce manuale</button>
              </div>
              <div className="extra-add-row">
                {extraSource === 'manual'
                  ? <><input value={manualExtra} onChange={(event) => setManualExtra(event.target.value)} placeholder="Es. Sala riservata per 3 ore" aria-label="Descrizione voce manuale" /><input className="manual-extra-price" type="number" min="0" step="0.01" value={manualPrice} onChange={(event) => setManualPrice(event.target.value)} placeholder="Prezzo" aria-label="Prezzo voce manuale" /><button className="secondary-button" type="button" disabled={!manualExtra.trim()} onClick={addExtra}><Plus size={15} /> Aggiungi</button></>
                  : <button className="extra-picker-launcher" type="button" onClick={() => { setExtraPickerSearch(''); setExtraPickerOpen(true); }}><span><strong>Aggiungi da {extraSource === 'listino' ? 'Listino' : 'Servizi esterni'}</strong><small>Apri ricerca avanzata e seleziona la voce</small></span><Plus size={18} /></button>}
              </div>
              {eveningApplicable && <div className="extra-row extra-row-5 automatic-evening-extra">
                <div><strong>Extra serale</strong><small>{eveningChargeOverride !== null ? `Importo modificato · da impostazioni ${money(defaultEveningCharge)}` : 'Applicato automaticamente · inizio dalle 20:00'}</small></div>
                <label>Qtà<strong>1</strong></label>
                {editingExtraId === 'evening'
                  ? <label className="extra-inline-edit">Importo<input autoFocus type="number" min="0" step="0.01" value={eveningChargeDraft ?? ''} onChange={(event) => setEveningChargeDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitEveningCharge(); } if (event.key === 'Escape') { setEditingExtraId(null); setEveningChargeDraft(null); } }} aria-label="Importo extra serale" /></label>
                  : <strong>{money(eveningCharge)}</strong>}
                {eveningChargeOverride !== null
                  ? <button type="button" className="automatic-extra-badge modified" title={`Ripristina il valore delle impostazioni (${money(defaultEveningCharge)})`} onClick={() => { if (window.confirm(`Ripristinare l’Extra serale al valore delle impostazioni (${money(defaultEveningCharge)})?`)) { setEveningChargeOverride(null); setEveningChargeDraft(null); setEditingExtraId(null); markDirty(); } }}>MODIFICATO</button>
                  : <span className="automatic-extra-badge">AUTO</span>}
                <div className="extra-row-actions">
                  {editingExtraId === 'evening'
                    ? <><button type="button" className="confirm" onClick={commitEveningCharge} aria-label="Conferma importo extra serale"><Check size={15} /></button><button type="button" onClick={() => { setEditingExtraId(null); setEveningChargeDraft(null); }} aria-label="Annulla modifica extra serale"><X size={15} /></button></>
                    : <button type="button" onClick={() => { setEditingExtraId('evening'); setEveningChargeDraft(String(eveningCharge)); }} aria-label="Modifica importo extra serale"><Pencil size={14} /></button>}
                </div>
              </div>}
              {extras.map((extra) => {
                const isEditing = editingExtraId === extra.rowId;
                const draftQuantity = isEditing ? Math.max(1, Number(extraDraft?.quantity || 1)) : extra.quantity;
                const draftPrice = isEditing ? Math.max(0, Number(extraDraft?.unitPrice || 0)) : Number(extra.unitPrice);
                return <div className="extra-row extra-row-5" key={extra.rowId}>
                  <div><strong>{extra.name}</strong><small>{money(extra.unitPrice)} / {extra.unit} · {extra.detail}</small>{extra.customizable && <textarea className="extra-personalization" value={extra.personalization || ''} onChange={(event) => setExtras((items) => items.map((entry) => entry.rowId === extra.rowId ? { ...entry, personalization: event.target.value } : entry))} placeholder="Personalizzazione: nome, età, tema..." aria-label={`Personalizzazione ${extra.name}`} />}</div>
                  {isEditing
                    ? <label className="extra-inline-edit">Qtà<input autoFocus type="number" min="1" value={extraDraft?.quantity ?? ''} onChange={(event) => setExtraDraft((current) => ({ ...current, quantity: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitExtraEdit(extra); } if (event.key === 'Escape') cancelExtraEdit(); }} aria-label={`Quantità ${extra.name}`} /></label>
                    : <label>Qtà<strong>{extra.quantity}</strong></label>}
                  {isEditing
                    ? <label className="extra-inline-edit">Prezzo<input type="number" min="0" step="0.01" value={extraDraft?.unitPrice ?? ''} onChange={(event) => setExtraDraft((current) => ({ ...current, unitPrice: event.target.value }))} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitExtraEdit(extra); } if (event.key === 'Escape') cancelExtraEdit(); }} aria-label={`Prezzo unitario ${extra.name}`} /></label>
                    : <label>Prezzo<strong>{money(extra.unitPrice)}</strong></label>}
                  <strong>{money(draftPrice * draftQuantity)}</strong>
                  <div className="extra-row-actions">
                    {isEditing
                      ? <><button type="button" className="confirm" onClick={() => commitExtraEdit(extra)} aria-label={`Conferma modifiche ${extra.name}`}><Check size={15} /></button><button type="button" onClick={cancelExtraEdit} aria-label={`Annulla modifiche ${extra.name}`}><X size={15} /></button></>
                      : <><button type="button" onClick={() => { setEditingExtraId(extra.rowId); setExtraDraft({ quantity: String(extra.quantity), unitPrice: String(extra.unitPrice) }); }} aria-label={`Modifica ${extra.name}`}><Pencil size={14} /></button><button type="button" className="danger" onClick={() => { if (window.confirm(`Rimuovere "${extra.name}" dalle voci aggiuntive?`)) setExtras((items) => items.filter((entry) => entry.rowId !== extra.rowId)); }} aria-label={`Rimuovi ${extra.name}`}><Trash2 size={14} /></button></>}
                  </div>
                </div>;
              })}
            </div>
            <label className="full-width event-notes-label">Note<textarea value={notes} onChange={(event) => setNotes(event.target.value)} rows="3" placeholder="Informazioni aggiuntive..." /></label>
            <div className="event-financials full-width">
              <div className="event-totals"><span>Prezzo pacchetto<strong>{money(packagePrice)}</strong></span><span>Invitati extra<strong>{money(includedGuestCharge)}</strong><small>{extraChildren} bambini · {extraAdults} adulti</small></span><span>Extra serale<strong>{money(eveningCharge)}</strong><small>{eveningCharge > 0 ? 'Inizio dalle 20:00' : 'Non applicato'}</small></span><span>Extra aggiuntivi<strong>{money(extrasTotal)}</strong></span><span className="grand-total">Totale<strong>{money(eventTotal)}</strong></span></div>
              <div className="deposit-editor">
                <div className="deposit-editor-heading"><strong>Acconti</strong><span>Prenotazione da 50,00 €</span></div>
                <p className="deposit-editor-help">Con acconti totali uguali o superiori a 50,00 € la scheda si salva come prenotazione. Sotto 50,00 € viene salvata soltanto come opzione con data di scadenza.</p>
                <div className="deposit-add">
                  <input type="number" min="0.01" step="0.01" value={newDeposit.amount} onChange={(event) => setNewDeposit({ ...newDeposit, amount: event.target.value })} placeholder="Importo" aria-label="Importo acconto" />
                  <input type="date" value={newDeposit.date} onChange={(event) => setNewDeposit({ ...newDeposit, date: event.target.value })} aria-label="Data acconto" />
                  <select value={newDeposit.destination} onChange={(event) => setNewDeposit({ ...newDeposit, destination: event.target.value })} aria-label="Destinazione acconto"><option>Contanti</option><option>Banca</option><option>Altro</option></select>
                  <input value={newDeposit.notes} onChange={(event) => setNewDeposit({ ...newDeposit, notes: event.target.value })} placeholder="Nota" aria-label="Nota acconto" />
                  <button type="button" className="secondary-button" disabled={!newDeposit.amount} onClick={() => { setDeposits((items) => [...items, { id: crypto.randomUUID(), ...newDeposit, amount: Number(newDeposit.amount) }]); setNewDeposit({ amount: '', date: getLocalDateKey(), notes: '', destination: 'Cassa' }); }}><Plus size={14} /> Aggiungi</button>
                </div>
                {deposits.map((deposit) => <div className="deposit-row" key={deposit.id}><span>{new Date(`${deposit.date}T12:00:00`).toLocaleDateString('it-IT')}</span><strong>{money(deposit.amount)}</strong><span className={`payment-destination ${String(deposit.destination || 'Contanti').toLowerCase()}`}>{deposit.destination === 'Cassa' ? 'Contanti' : deposit.destination || 'Contanti'}</span><small>{deposit.notes || '—'}</small><button type="button" onClick={() => { if (window.confirm(`Rimuovere l’acconto di ${money(deposit.amount)}?`)) setDeposits((items) => items.filter((item) => item.id !== deposit.id)); }} aria-label="Rimuovi acconto"><Trash2 size={13} /></button></div>)}
                <div className="balance-row"><span>Rimanenza a saldo</span><strong>{money(balance)}</strong></div>
                <div className="settlement-editor">
                  <div className="settlement-title"><strong>Salda evento</strong><small>Registra l’incasso finale o parziale.</small></div>
                  <div className="settlement-grid">
                    <label>Importo saldato<input type="number" min="0" max={settlement.registered ? eventTotal : outstandingBalance} step="0.01" value={settlement.amount} disabled={Boolean(settlement.registered)} onChange={(event) => { settlementAmountEdited.current = true; setSettlement({ ...settlement, amount: event.target.value }); }} /></label>
                    <label>Data<input type="date" value={settlement.date} onChange={(event) => setSettlement({ ...settlement, date: event.target.value })} /></label>
                    <label>Destinazione<select value={settlement.destination === 'Cassa' ? 'Contanti' : settlement.destination} onChange={(event) => setSettlement({ ...settlement, destination: event.target.value })}><option>Contanti</option><option>Banca</option><option>Altro</option></select></label>
                    <label className="settlement-notes">Note<input value={settlement.notes} onChange={(event) => setSettlement({ ...settlement, notes: event.target.value })} placeholder="Riferimento incasso" /></label>
                  </div>
                  {settlementAmount < balance && settlementAmount > 0 && (
                    <div className="remainder-choice">
                      <span>Rimanenza di {money(settlementRemainder)}:</span>
                      <label><input type="radio" name="remainder-action" checked={settlement.remainderAction === 'Sospeso'} onChange={() => setSettlement({ ...settlement, remainderAction: 'Sospeso' })} /> Sospeso</label>
                      <label><input type="radio" name="remainder-action" checked={settlement.remainderAction === 'Sconto'} onChange={() => setSettlement({ ...settlement, remainderAction: 'Sconto' })} /> Sconto</label>
                    </div>
                  )}
                  {settlementAmount >= balance && balance > 0 && <p className="settlement-status complete">Evento saldato completamente</p>}
                  {settlementAmount < balance && settlementAmount > 0 && <p className={`settlement-status ${settlement.remainderAction === 'Sconto' ? 'discount' : 'pending'}`}>{settlement.remainderAction === 'Sconto' ? `Sconto di ${money(settlementRemainder)}` : `${money(settlementRemainder)} restano sospesi`}</p>}
                  {settlement.registered && settlementRemainder > 0 && <p className={`settlement-status ${settlement.remainderAction === 'Sconto' ? 'discount' : 'pending'}`}>{settlement.remainderAction === 'Sconto' ? `Sconto registrato: ${money(settlementRemainder)}` : `Sospeso registrato: ${money(settlementRemainder)}`}</p>}
                  <button className="primary-button settle-event-button" type="button" disabled={settlement.registered || settlementAmount <= 0} onClick={() => {
                    if (!window.confirm(`Procedere al saldo dell’evento per ${money(settlementAmount)}, accreditato in ${settlement.destination === 'Cassa' ? 'Contanti' : settlement.destination || 'Contanti'}?\n\nConfermare per procedere oppure annullare.`)) return;
                    setSettlement((current) => ({ ...current, registered: true, amount: settlementAmount, remainder: settlementRemainder }));
                  }}>
                    {settlement.registered ? 'EVENTO SALDATO' : 'SALDA'}
                  </button>
                  {settlement.registered && <button className="secondary-button reopen-event-button" type="button" onClick={() => {
                    if (window.confirm('Riaprire questo evento? Le modifiche saranno salvate nella scheda.')) {
                      settlementAmountEdited.current = true;
                      setSettlement((current) => ({ ...current, registered: false }));
                    }
                  }}>Riapri evento</button>}
                </div>
              </div>
            </div>
            <div className="event-costs-page full-width">
              <div className="event-costs-heading"><div><span className="event-section-title">Costi della festa</span><small>Carica magazzino e servizi, poi aggiungi o modifica i costi effettivi.</small></div><div>
                <button className="secondary-button warehouse-unload-button" type="button" onClick={() => setWarehouseModal(true)}>SCARICO MAGAZZINO</button>
                <button className="secondary-button" type="button" onClick={() => {
                  if (loadedServiceLines.length && !window.confirm('Ricaricare tutti i servizi e sostituire i costi modificati?')) return;
                  setLoadedServiceLines(Object.values(availableServiceLines));
                  setServiceCostsLoaded(true);
                  setEventActionMessage('Costi caricati. Salva l’evento per confermare i dati di costo.');
                }}>CARICA COSTI</button>
              </div></div>
              {eventActionMessage && <div className="event-action-message" role="status">{eventActionMessage}</div>}
              {warehouseLoads.length > 0 && <div className="loaded-cost-lines"><span>Scarico magazzino</span>{warehouseLoads.map((load) => <div key={load.id}><strong>{load.quantity} × {load.description}</strong><small>{money(load.unitCost)} ciascuno</small><b>{money(load.quantity * load.unitCost)}</b><button type="button" onClick={() => { if (window.confirm(`Rimuovere il costo "${load.description}"?`)) setWarehouseLoads((items) => items.filter((item) => item.id !== load.id)); }} aria-label={`Rimuovi costo ${load.description}`}><Trash2 size={14} /></button></div>)}</div>}
              {loadedServiceLines.length > 0 && <div className="loaded-cost-lines service-lines"><div className="service-lines-heading"><span>Servizi caricati</span><button type="button" onClick={() => setEditingServiceCosts((value) => !value)}>{editingServiceCosts ? 'Fine' : 'Modifica costi'}</button></div>{loadedServiceLines.map((line) => <div key={line.key}><strong>{line.group}</strong><small>{line.category} · {quantityText(line.quantity)} {line.unit || ''}</small>{editingServiceCosts ? <label className="manual-service-cost">Costo <input type="number" min="0" step="0.01" value={line.cost} onChange={(event) => setLoadedServiceLines((items) => items.map((item) => item.key === line.key ? { ...item, cost: Number(event.target.value), manual: true } : item))} /></label> : <b>{money(line.cost)}{line.manual && <small>modificato</small>}</b>}</div>)}</div>}
              <div className="additional-costs-editor">
                <span className="event-section-title">Costi extra</span>
                <div className="additional-cost-add"><input value={newAdditionalCost.name} onChange={(event) => setNewAdditionalCost((current) => ({ ...current, name: event.target.value }))} placeholder="Descrizione costo" aria-label="Descrizione costo extra" /><select value={newAdditionalCost.category} onChange={(event) => setNewAdditionalCost((current) => ({ ...current, category: event.target.value }))} aria-label="Categoria costo extra"><option>Catering</option><option>Animazione</option><option>Altro</option></select><input type="number" min="0.01" step="0.01" value={newAdditionalCost.amount} onChange={(event) => setNewAdditionalCost((current) => ({ ...current, amount: event.target.value }))} placeholder="Importo" aria-label="Importo costo extra" /><button className="secondary-button" type="button" disabled={!newAdditionalCost.name.trim() || !Number(newAdditionalCost.amount)} onClick={() => { setAdditionalCosts((items) => [...items, { id: crypto.randomUUID(), ...newAdditionalCost, amount: Number(newAdditionalCost.amount) }]); setNewAdditionalCost({ name: '', category: 'Altro', amount: '' }); }}><Plus size={15} /> Aggiungi</button></div>
                {additionalCosts.map((cost) => <div className="additional-cost-row" key={cost.id}><strong>{cost.name}</strong><small>{cost.category}</small><input type="number" min="0" step="0.01" value={cost.amount} onChange={(event) => setAdditionalCosts((items) => items.map((item) => item.id === cost.id ? { ...item, amount: Number(event.target.value) } : item))} aria-label={`Importo ${cost.name}`} /><button type="button" onClick={() => { if (window.confirm(`Rimuovere il costo "${cost.name}"?`)) setAdditionalCosts((items) => items.filter((item) => item.id !== cost.id)); }} aria-label={`Rimuovi ${cost.name}`}><Trash2 size={14} /></button></div>)}
              </div>
              <div className="event-cost-summary"><span>Riepilogo costi</span><div><small>Magazzino</small><strong>{money(warehouseCost)}</strong></div><div><small>Catering</small><strong>{money(serviceCosts.catering)}</strong></div><div><small>Animazione</small><strong>{money(serviceCosts.animation)}</strong></div><div><small>Altro</small><strong>{money(serviceCosts.other)}</strong></div><div><small>Totale costi</small><strong>{money(recalculatedTotalCosts)}</strong></div><div className="first-margin"><small>Primo margine</small><strong>{money(firstMargin)}</strong></div></div>
            </div>
          </div>
          {!clients.length && <p className="form-notice">Crea almeno un cliente nella cartella Clienti prima di confermare l’evento.</p>}
          {!packages.length && <p className="form-notice">Crea almeno un pacchetto nella sezione Pacchetti prima di confermare l’evento.</p>}
          <div className="modal-actions booking-footer-actions">
            {initialEvent && (onPrint || onAnimationPrint || onReceptionPrint || onOrdersPrint) && <div className="booking-print-group">
              {onPrint && <button className="secondary-button booking-print-button" type="button" onClick={() => {
                if (isDirty && !window.confirm('Ci sono modifiche non salvate. Stampare la versione salvata dell’evento?')) return;
                onPrint(initialEvent);
              }}><Printer size={17} /> Stampa Scheda</button>}
              {onAnimationPrint && <button className="secondary-button booking-print-button booking-animation-print-button" type="button" onClick={() => {
                if (isDirty && !window.confirm('Ci sono modifiche non salvate. Stampare la versione salvata dell’evento?')) return;
                onAnimationPrint(initialEvent);
              }}><Printer size={17} /> Scheda Animazione</button>}
              {onReceptionPrint && <button className="secondary-button booking-print-button booking-reception-print-button" type="button" onClick={() => {
                if (isDirty && !window.confirm('Ci sono modifiche non salvate. Stampare la versione salvata dell’evento?')) return;
                onReceptionPrint(initialEvent);
              }}><Printer size={17} /> Scheda Accoglienza</button>}
              {onOrdersPrint && <button className="secondary-button booking-print-button booking-orders-print-button" type="button" onClick={() => {
                if (isDirty && !window.confirm('Ci sono modifiche non salvate. Stampare la versione salvata dell’evento?')) return;
                onOrdersPrint(initialEvent);
              }}><Printer size={17} /> Stampa Ordini</button>}
            </div>}
            {initialEvent && <button className="secondary-button booking-invitation-button" type="button" onClick={() => setInvitationOpen(true)}><Sparkles size={17} /> GENERA INVITO</button>}
            <button className="secondary-button booking-cancel-button" type="button" onClick={requestClose}><X size={17} /> Annulla</button>
            <div className="booking-nav-group">
              {bookingStep > 1 && <button className="secondary-button" type="button" onClick={() => setBookingStep((step) => step - 1)}><ChevronLeft size={17} /> Indietro</button>}
              {bookingStep < 5
                ? <button className="secondary-button booking-next-button" type="button" onClick={() => setBookingStep((step) => step + 1)}>Avanti <ChevronRight size={17} /></button>
                : initialEvent
                  ? <button className="primary-button archive-event-button" type="button" disabled={!canArchiveEvent} title={canArchiveEvent ? 'Sposta l’evento nella tabella Archivio' : 'Si attiva dopo saldo evento, scarico magazzino e carica costi'} onClick={() => {
                    if (!window.confirm('Archiviare definitivamente questo evento? Verrà spostato dalla tabella Eventi alla tabella Archivio.')) return;
                    saveEvent(true, false, false, true);
                  }}><CalendarCheck size={17} /> Archivia</button>
                  : <button className="primary-button" type="submit"><CalendarCheck size={17} /> Conferma evento</button>}
              <button className="secondary-button booking-save-button" type="button" onClick={() => saveEvent(true)}><Save size={17} /> SALVA</button>
            </div>
          </div>
        </form>
        {optionSavePending && <div className="extra-picker-overlay option-save-overlay" role="presentation" onMouseDown={() => setOptionSavePending(null)}>
          <section className="extra-picker-modal option-save-modal" role="dialog" aria-modal="true" aria-labelledby="option-save-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading">
              <div><p className="eyebrow">ACCONTO INFERIORE A 50,00 €</p><h2 id="option-save-title">Salva come opzione</h2></div>
              <button className="icon-button" type="button" onClick={() => setOptionSavePending(null)} aria-label="Chiudi salvataggio opzione"><X size={19} /></button>
            </div>
            <p className="option-save-message">L’opzione blocca la sala e la fascia fino alla data indicata. Alla scadenza verrà cancellata automaticamente e la disponibilità tornerà libera.</p>
            <label className="option-expiry-field">
              <span>Valida fino al</span>
              <input type="date" min={getLocalDateKey()} value={optionExpiresAt} onChange={(event) => setOptionExpiresAt(event.target.value)} aria-label="Data scadenza opzione" />
            </label>
            <div className="extra-picker-actions">
              <button className="secondary-button" type="button" onClick={() => setOptionSavePending(null)}>Annulla</button>
              <button className="primary-button" type="button" disabled={!optionExpiresAt || optionExpiresAt < getLocalDateKey()} onClick={() => {
                const pending = optionSavePending;
                setOptionSavePending(null);
                saveEvent(pending.allowIncomplete, true, false);
              }}>Conferma opzione</button>
            </div>
          </section>
        </div>}
        {invitationOpen && <InvitationEditor event={{
          ...initialEvent,
          celebrantFirstName,
          celebrantLastName,
          celebrantAge: celebrantAge || initialEvent?.age || '',
          date: scheduledDate,
          start: scheduledStart,
          room: scheduledRoom,
          clientPhone: selectedClient?.phone1 || initialEvent?.clientPhone || initialEvent?.phone || '',
          notes,
          theme,
          eventType,
        }} onClose={() => setInvitationOpen(false)} />}
        {schedulePickerOpen && <div className="modal-backdrop booking-schedule-picker-backdrop" role="presentation" onMouseDown={() => setSchedulePickerOpen(false)}>
          <section className="booking-schedule-picker" role="dialog" aria-modal="true" aria-label="Modifica data e fascia" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading">
              <div><p className="eyebrow">MODIFICA EVENTO</p><h2>Seleziona la nuova data e fascia</h2></div>
              <button type="button" className="icon-button" onClick={() => setSchedulePickerOpen(false)} aria-label="Chiudi calendario"><X size={19} /></button>
            </div>
            <div className="booking-schedule-picker-layout">
              <div className="booking-schedule-picker-calendar">
                <div className="booking-schedule-month">
                  <button type="button" className="icon-button" onClick={() => setScheduleMonth((current) => new Date(current.getFullYear(), current.getMonth() - 1, 1))} aria-label="Mese precedente"><ChevronLeft size={18} /></button>
                  <strong>{scheduleMonth.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })}</strong>
                  <button type="button" className="icon-button" onClick={() => setScheduleMonth((current) => new Date(current.getFullYear(), current.getMonth() + 1, 1))} aria-label="Mese successivo"><ChevronRight size={18} /></button>
                </div>
                <div className="calendar-weekdays">{weekDays.map((day) => <span key={day}>{day}</span>)}</div>
                <div className="calendar-grid">
                  {getMonthDays(scheduleMonth).map((day, index) => {
                    if (!day) return <span className="calendar-empty-day" key={`empty-${index}`} />;
                    const key = getLocalDateKey(day);
                    const dayBookings = allBookings.filter((booking) => booking.date === key && booking.id !== initialEvent?.id);
                    return <button type="button" key={key} className={key === pickerDate ? 'selected' : ''} onClick={() => setPickerDate(key)} aria-label={day.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}>
                      <strong>{day.getDate()}</strong>
                      {dayBookings.length > 0 && <span className="calendar-bookings">{rooms.filter((roomName) => dayBookings.some((booking) => booking.room === roomName)).map((roomName) => <small className={roomName === 'Fenice' ? 'booking-fenice' : 'booking-event'} key={roomName}>{roomName}</small>)}</span>}
                    </button>;
                  })}
                </div>
              </div>
              <aside className="booking-panel">
                <div className="booking-date"><p className="eyebrow">GIORNO SELEZIONATO</p><h2>{new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${pickerDate}T12:00:00`))}</h2></div>
                <div className="room-picker" aria-label="Seleziona sala">{rooms.map((roomName) => <button type="button" key={roomName} className={pickerRoom === roomName ? 'active' : ''} onClick={() => setPickerRoom(roomName)}><DoorOpen size={16} /> Sala {roomName}</button>)}</div>
                <div className="slot-heading"><span>Orari disponibili</span><small>{Number(duration) / 60} ore · turni coordinati</small></div>
                <div className="slot-list">
                  {eventSettings.startTimes.map((time) => {
                    const conflict = findBookingConflict({
                      bookings: allBookings,
                      date: pickerDate,
                      room: pickerRoom,
                      start: time,
                      duration,
                      excludeId: initialEvent?.id,
                    });
                    return <button type="button" key={time} className={conflict ? 'unavailable' : ''} disabled={Boolean(conflict)} onClick={() => {
                      setScheduledDate(pickerDate);
                      setScheduledRoom(pickerRoom);
                      setScheduledStart(time);
                      setSchedulePickerOpen(false);
                      markDirty();
                    }}><span><Clock3 size={15} />{time} – {getSlotEnd(time, duration)}</span>{conflict ? <small>{conflict.reason}</small> : <Plus size={15} />}</button>;
                  })}
                </div>
              </aside>
            </div>
          </section>
        </div>}
        {extraPickerOpen && <div className="extra-picker-overlay" role="presentation" onMouseDown={() => setExtraPickerOpen(false)}>
          <section className="extra-picker-modal" role="dialog" aria-modal="true" aria-labelledby="extra-picker-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading"><div><p className="eyebrow">VOCI EXTRA</p><h2 id="extra-picker-title">Aggiungi da {extraSource === 'listino' ? 'Listino' : 'Servizi esterni'}</h2></div><button className="icon-button" type="button" onClick={() => setExtraPickerOpen(false)} aria-label="Chiudi ricerca voci"><X size={19} /></button></div>
            <div className="extra-picker-search"><input autoFocus value={extraPickerSearch} onChange={(event) => setExtraPickerSearch(event.target.value)} placeholder="Cerca per nome, categoria, fornitore o unità..." aria-label="Cerca voce extra" /><span>{filteredExtraOptions.length} risultati</span></div>
            <div className="extra-picker-list">
              {filteredExtraOptions.map((option) => <button type="button" key={option.id} disabled={option.disabled} onClick={() => setExtraId(option.id)}><span><strong>{option.label}</strong>{option.disabled && <small>Già presente nell’evento o non ripetibile</small>}</span><span className="extra-picker-add">{extraId === option.id ? 'Selezionato' : 'Seleziona'}</span></button>)}
              {!filteredExtraOptions.length && <p className="extra-picker-empty">Nessuna voce trovata. Modifica la ricerca.</p>}
            </div>
            <div className="extra-picker-actions"><button className="secondary-button" type="button" onClick={() => setExtraPickerOpen(false)}>Annulla</button><button className="primary-button" type="button" disabled={!extraId} onClick={() => { addExtra(); setExtraPickerOpen(false); }}><Plus size={16} /> Aggiungi voce</button></div>
          </section>
        </div>}
        {warehouseModal && <div className="warehouse-unload-overlay"><section className="warehouse-unload-modal"><div className="modal-heading"><div><p className="eyebrow">EVENTO</p><h2>Scarico magazzino</h2></div><button className="icon-button" onClick={() => setWarehouseModal(false)} aria-label="Chiudi"><X size={19} /></button></div>
          <div className="warehouse-unload-add"><select value={warehousePicker} onChange={(event) => setWarehousePicker(event.target.value)} aria-label="Articolo magazzino"><option value="">Seleziona articolo</option>{warehouseProducts.map((product) => <option key={product.id} value={product.id}>{product.code} · {product.description} · disponibili {warehouseStock[product.id] || 0} · {money(product.price)}</option>)}</select><input type="number" min="1" step="1" value={warehouseQuantity} onChange={(event) => setWarehouseQuantity(event.target.value)} aria-label="Quantità prelevata" /><button className="primary-button" type="button" disabled={!warehousePicker} onClick={() => {
            const product = warehouseProducts.find((item) => item.id === warehousePicker);
            const available = warehouseStock[product?.id] || 0;
            if (Number(warehouseQuantity) > available) {
              window.alert(`Giacenza insufficiente. Disponibili: ${available}`);
              return;
            }
            setWarehouseLoads((items) => [...items, { id: crypto.randomUUID(), productId: product.id, code: product.code, description: product.description, quantity: Number(warehouseQuantity), unitCost: Number(product.price) }]);
            setWarehousePicker('');
            setWarehouseQuantity(1);
          }}><Plus size={15} /> Aggiungi</button></div>
          <div className="warehouse-unload-list">{warehouseLoads.map((load) => <div key={load.id}><span><strong>{load.code} · {load.description}</strong><small>{load.quantity} × {money(load.unitCost)}</small></span><strong>{money(load.quantity * load.unitCost)}</strong><button type="button" onClick={() => { if (window.confirm(`Rimuovere "${load.description}" dallo scarico magazzino?`)) setWarehouseLoads((items) => items.filter((item) => item.id !== load.id)); }}><Trash2 size={14} /></button></div>)}</div>
          <div className="warehouse-unload-total"><span>Costo magazzino</span><strong>{money(warehouseCost)}</strong></div>
          <div className="modal-actions"><button className="primary-button" type="button" onClick={() => { setWarehouseUnloadConfirmed(true); setEventActionMessage('Scarico magazzino confermato. Salva l’evento per confermare il movimento.'); setWarehouseModal(false); }}>Conferma articoli</button></div>
        </section></div>}
        {showNewClient && <ClientModal onClose={() => setShowNewClient(false)} onSave={(client) => {
          const saved = { ...client, id: crypto.randomUUID() };
          const next = [...clients, saved];
          localStorage.setItem('partyhouse-clients', JSON.stringify(next));
          setClients(next);
          setClientId(saved.id);
          setClientSearch(`${saved.surname} ${saved.name}`);
          setEditClient(false);
          setShowNewClient(false);
          setIsDirty(true);
        }} />}
      </section>
    </div>
  );
}

function getMonthDays(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: mondayOffset }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(new Date(month.getFullYear(), month.getMonth(), day));
  }
  while (cells.length % 7) cells.push(null);
  return cells;
}

function getRotationGroup(start) {
  const startMinutes = timeToMinutes(start);
  if (startMinutes < timeToMinutes('16:00')) return null;
  const hour = Math.floor(startMinutes / 60);
  return hour % 2 === 0 ? 'A' : 'B';
}

function findBookingConflict({ bookings, date, room, start, duration, excludeId = null }) {
  const dayBookings = bookings.filter((booking) => booking.date === date && booking.id !== excludeId);
  const sameTime = dayBookings.find((booking) => booking.start === start);
  if (sameTime) {
    return { ...sameTime, reason: `Orario già prenotato in sala ${sameTime.room}` };
  }

  const candidateStart = timeToMinutes(start);
  const candidateEnd = candidateStart + Number(duration);
  const sameRoomOverlap = dayBookings.find((booking) => {
    if (booking.room !== room) return false;
    const bookedStart = timeToMinutes(booking.start);
    const bookedEnd = bookedStart + Number(booking.duration || duration);
    return candidateStart < bookedEnd && candidateEnd > bookedStart;
  });
  if (sameRoomOverlap) {
    return { ...sameRoomOverlap, reason: 'Sovrapposizione con un evento nella stessa sala' };
  }

  const candidateGroup = getRotationGroup(start);
  if (!candidateGroup) return null;

  const roomBooking = dayBookings.find(
    (booking) => booking.room === room && getRotationGroup(booking.start),
  );
  if (roomBooking && getRotationGroup(roomBooking.start) !== candidateGroup) {
    return { ...roomBooking, reason: 'Turno già assegnato a questa sala' };
  }

  const oppositeRoom = rooms.find((roomName) => roomName !== room);
  const oppositeBooking = dayBookings.find(
    (booking) => booking.room === oppositeRoom && getRotationGroup(booking.start),
  );
  if (oppositeBooking && getRotationGroup(oppositeBooking.start) === candidateGroup) {
    return { ...oppositeBooking, reason: `Turno riservato alla sala ${oppositeRoom}` };
  }

  return null;
}

function startOfWeek(date) {
  const value = new Date(`${getLocalDateKey(date)}T12:00:00`);
  value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
  return value;
}

function EventCalendar() {
  const todayKey = getLocalDateKey();
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(todayKey);
  const [selectedRoom, setSelectedRoom] = useState(rooms[0]);
  const [bookingSlot, setBookingSlot] = useState(null);
  const [editingEvent, setEditingEvent] = useState(null);
  const [printingEvent, setPrintingEvent] = useState(null);
  const [animationPrintingEvent, setAnimationPrintingEvent] = useState(null);
  const [receptionPrintingEvent, setReceptionPrintingEvent] = useState(null);
  const [ordersPrintingEvent, setOrdersPrintingEvent] = useState(null);
  const [bookings, setBookings] = useState(parseBookings);
  const [settings, setSettings] = useState(readEventSettings);
  const [calendarView, setCalendarView] = useState('month');
  const [calendarCustomFrom, setCalendarCustomFrom] = useState(getLocalDateKey());
  const [calendarCustomTo, setCalendarCustomTo] = useState(getLocalDateKey());
  const monthDays = useMemo(() => getMonthDays(month), [month]);
  const selectedDateObject = new Date(`${selectedDate}T12:00:00`);
  const weekStart = startOfWeek(selectedDateObject);
  const weekDaysInView = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(weekStart.getDate() + index);
    return date;
  });
  const dayTimeSlots = Array.from(new Set([
    ...settings.startTimes,
    ...bookings.filter((booking) => booking.date === selectedDate).map((booking) => booking.start),
  ])).sort((a, b) => timeToMinutes(a) - timeToMinutes(b));

  useEffect(() => {
    const archived = readEventBookings().filter((event) => event.archived);
    localStorage.setItem(EVENT_BOOKINGS_KEY, JSON.stringify([...archived, ...bookings]));
  }, [bookings]);
  useEffect(() => {
    const refreshBookings = () => setBookings(readEventBookings().filter((event) => !event.archived));
    let midnightTimeout;
    const scheduleMidnightRefresh = () => {
      midnightTimeout = window.setTimeout(() => {
        refreshBookings();
        scheduleMidnightRefresh();
      }, millisecondsUntilNextLocalMidnight() + 50);
    };
    scheduleMidnightRefresh();
    window.addEventListener('focus', refreshBookings);
    return () => {
      window.clearTimeout(midnightTimeout);
      window.removeEventListener('focus', refreshBookings);
    };
  }, []);
  useEffect(() => {
    const refreshSettings = () => setSettings(readEventSettings());
    window.addEventListener('storage', refreshSettings);
    return () => window.removeEventListener('storage', refreshSettings);
  }, []);

  const dayBookings = bookings
    .filter((booking) => booking.date === selectedDate)
    .sort((a, b) => a.start.localeCompare(b.start));

  const slotConflict = (start) => {
    return findBookingConflict({
      bookings,
      date: selectedDate,
      room: selectedRoom,
      start,
      duration: settings.duration,
      excludeId: editingEvent?.id,
    });
  };

  const saveBooking = (details) => {
    const conflict = findBookingConflict({
      bookings,
      date: details.date,
      room: details.room,
      start: details.start,
      duration: details.duration,
      excludeId: editingEvent?.id,
    });
    if (conflict) {
      window.alert(`Orario non disponibile: ${conflict.reason}.`);
      return;
    }
    const eventId = editingEvent?.id || crypto.randomUUID();
    const savedEvent = editingEvent
      ? { ...editingEvent, ...details }
      : {
        id: eventId,
        date: selectedDate,
        room: selectedRoom,
        start: bookingSlot,
        startEnd: getSlotEnd(bookingSlot, settings.duration),
        duration: Number(settings.duration),
        ...details,
      };
    synchronizeEventWarehouse(savedEvent);
    setBookings((items) => editingEvent
      ? items.map((item) => item.id === editingEvent.id ? savedEvent : item)
      : [...items, savedEvent]);
    setBookingSlot(null);
    setEditingEvent(null);
  };

  const removeBooking = (booking) => {
    if (window.confirm(`Eliminare l’evento di sala ${booking.room} delle ${booking.start}?`)) {
      setBookings((items) => items.filter((item) => item.id !== booking.id));
    }
  };

  const changeMonth = (amount) => {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + amount, 1));
  };
  const changeCalendarPeriod = (amount) => {
    if (calendarView === 'month') {
      changeMonth(amount);
      return;
    }
    if (calendarView === 'year') {
      const next = new Date(month);
      setMonth(new Date(next.getFullYear() + amount, 0, 1));
      return;
    }
    const next = new Date(selectedDateObject);
    next.setDate(next.getDate() + amount * (calendarView === 'week' ? 7 : 1));
    setSelectedDate(getLocalDateKey(next));
    setMonth(new Date(next.getFullYear(), next.getMonth(), 1));
  };
  const calendarPeriodLabel = calendarView === 'day'
    ? new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(selectedDateObject)
    : calendarView === 'week'
      ? `${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(weekStart)} – ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6))}`
      : calendarView === 'year'
        ? String(month.getFullYear())
        : `${calendarCustomFrom} – ${calendarCustomTo}`;
  const customBookings = bookings.filter((booking) => booking.date >= calendarCustomFrom && booking.date <= calendarCustomTo);
  const openBooking = (booking) => {
    setEditingEvent(booking);
    setBookingSlot(booking.start);
  };
  const eventCelebrant = (booking) => [booking.celebrantFirstName, booking.celebrantLastName].filter(Boolean).join(' ')
    || booking.clientName
    || booking.title
    || 'Evento';
  const renderDetailedEvent = (booking) => <button
    type="button"
    key={booking.id}
    className={`calendar-detail-event ${booking.room === 'Fenice' ? 'fenice' : 'event'} ${eventBookingType(booking) === 'option' ? 'option' : ''}`}
    onClick={() => openBooking(booking)}
  >
    <span className="calendar-detail-time">{booking.start} – {booking.startEnd || getSlotEnd(booking.start, booking.duration || settings.duration)}</span>
    <strong>{eventCelebrant(booking)}</strong>
    {booking.eventType && <small>{booking.eventType}</small>}
    <span>{booking.packageName || 'Pacchetto non selezionato'}</span>
    <span className="calendar-detail-guests">
      Invitati: {(booking.childrenCount ?? 0) + (booking.adultsCount ?? 0)}
      {(booking.childrenCount !== undefined || booking.adultsCount !== undefined) && ` · ${booking.childrenCount ?? 0} bambini · ${booking.adultsCount ?? 0} adulti`}
    </span>
    <span>Sala {booking.room}</span>
    {eventBookingType(booking) === 'option' && <b>OPZIONE{booking.optionExpiresAt ? ` · scade ${new Date(`${booking.optionExpiresAt}T12:00:00`).toLocaleDateString('it-IT')}` : ''}</b>}
  </button>;

  const selectedDateLabel = new Intl.DateTimeFormat('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${selectedDate}T12:00:00`));
  const monthBookings = bookings.filter((booking) => {
    const date = new Date(`${booking.date}T12:00:00`);
    return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
  });
  const completedMonthBookings = monthBookings.filter((booking) => booking.date < todayKey).length;
  const upcomingMonthBookings = monthBookings.length - completedMonthBookings;

  return (
    <div className="calendar-module">
      <section className="calendar-card">
        <div className="calendar-toolbar">
          <div>
            <p className="eyebrow">CALENDARIO EVENTI</p>
            <h2>{calendarPeriodLabel}</h2>
            <div className="calendar-month-counts">
              <span><strong>{monthBookings.length}</strong> totali nel mese</span>
              <span><strong>{upcomingMonthBookings}</strong> da fare</span>
              <span><strong>{completedMonthBookings}</strong> fatti</span>
            </div>
          </div>
          <div className="calendar-toolbar-actions">
            <div className="period-chip-switch" aria-label="Visualizzazione calendario">
              {[
                ['day', 'Giorno'],
                ['week', 'Settimana'],
                ['month', 'Mese'],
                ['year', 'Anno'],
                ['custom', 'Personalizzato'],
              ].map(([value, label]) => <button
                type="button"
                key={value}
                data-period={value}
                className={calendarView === value ? 'active' : ''}
                onClick={() => setCalendarView(value)}
              >{label}</button>)}
            </div>
            <button className="icon-button" onClick={() => changeCalendarPeriod(-1)} aria-label="Periodo precedente"><ChevronLeft size={18} /></button>
            <button className="calendar-today" onClick={() => { setMonth(new Date()); setSelectedDate(todayKey); }}>Oggi</button>
            <button className="icon-button" onClick={() => changeCalendarPeriod(1)} aria-label="Periodo successivo"><ChevronRight size={18} /></button>
            {calendarView === 'custom' && <div className="period-custom-dates"><input type="date" value={calendarCustomFrom} max={calendarCustomTo} onChange={(event) => setCalendarCustomFrom(event.target.value)} aria-label="Dal" /><input type="date" value={calendarCustomTo} min={calendarCustomFrom} onChange={(event) => setCalendarCustomTo(event.target.value)} aria-label="Al" /></div>}
          </div>
        </div>
        {calendarView === 'year' && <div className="calendar-year-view">{Array.from({ length: 12 }, (_, index) => {
          const monthDate = new Date(month.getFullYear(), index, 1);
          const entries = bookings.filter((booking) => {
            const date = new Date(`${booking.date}T12:00:00`);
            return date.getFullYear() === monthDate.getFullYear() && date.getMonth() === index;
          });
          const options = entries.filter((booking) => eventBookingType(booking) === 'option').length;
          return <button type="button" key={index} className="calendar-year-month" onClick={() => { setMonth(monthDate); setCalendarView('month'); }}><span>{monthDate.toLocaleDateString('it-IT', { month: 'long' })}</span><strong>{entries.length}</strong><small>{entries.length - options} eventi · {options} opzioni</small></button>;
        })}</div>}
        {calendarView === 'custom' && <div className="calendar-custom-view">{customBookings.length ? customBookings.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`)).map(renderDetailedEvent) : <p className="calendar-no-events">Nessun evento nell’intervallo selezionato.</p>}</div>}
        {calendarView === 'month' && <><div className="calendar-weekdays">{weekDays.map((day) => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">
          {monthDays.map((date, index) => {
            if (!date) return <span className="calendar-empty-day" key={`empty-${index}`} />;
            const key = getLocalDateKey(date);
            const dateBookings = bookings.filter((booking) => booking.date === key);
            const count = dateBookings.length;
            const bookedRooms = rooms.filter((room) => dateBookings.some((booking) => booking.room === room));
            return (
              <button
                key={key}
                className={`${key === selectedDate ? 'selected' : ''} ${key === todayKey ? 'today' : ''}`}
                onClick={() => { setSelectedDate(key); setBookingSlot(null); }}
                aria-label={`${date.getDate()} ${new Intl.DateTimeFormat('it-IT', { month: 'long' }).format(date)}${count ? `, ${count} eventi` : ''}`}
              >
                <strong>{date.getDate()}</strong>
                {count > 0 && (
                  <span className="calendar-bookings">
                    {bookedRooms.map((room) => (
                      <span key={room}>
                        <small className={room === 'Fenice' ? 'booking-fenice' : 'booking-event'}>
                          {room}
                          {dateBookings.filter((booking) => booking.room === room).length > 1 && ` · ${dateBookings.filter((booking) => booking.room === room).length}`}
                        </small>
                        {dateBookings.some((booking) => booking.room === room && eventBookingType(booking) === 'option') && <small className="booking-option">OPZIONE</small>}
                      </span>
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div></>}
        {calendarView === 'week' && <div className="calendar-week-view">
          {weekDaysInView.map((date) => {
            const key = getLocalDateKey(date);
            const entries = bookings.filter((booking) => booking.date === key).sort((a, b) => a.start.localeCompare(b.start));
            return <section key={key} className={`calendar-week-day${key === selectedDate ? ' selected' : ''}${key === todayKey ? ' today' : ''}`}>
              <button type="button" className="calendar-week-day-heading" onClick={() => setSelectedDate(key)}>
                <span>{new Intl.DateTimeFormat('it-IT', { weekday: 'short' }).format(date)}</span>
                <strong>{date.getDate()}</strong>
              </button>
              <div className="calendar-week-day-events">
                {entries.length ? entries.map(renderDetailedEvent) : <small className="calendar-no-events">Nessun evento</small>}
              </div>
            </section>;
          })}
        </div>}
        {calendarView === 'day' && <div className="calendar-day-view">
          <div className="calendar-day-view-heading">
            <strong>{new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(selectedDateObject)}</strong>
            <span>{dayBookings.length} {dayBookings.length === 1 ? 'evento' : 'eventi'}</span>
          </div>
          <div className="calendar-day-timeline">
            {dayTimeSlots.map((start) => {
              const entries = dayBookings.filter((booking) => booking.start === start);
              return <section key={start} className="calendar-day-slot">
                <time>{start}</time>
                <div>{entries.length ? entries.map(renderDetailedEvent) : <button type="button" className="calendar-free-slot" onClick={() => setBookingSlot(start)}><Plus size={14} /> Fascia disponibile</button>}</div>
              </section>;
            })}
          </div>
        </div>}
      </section>

      <aside className="booking-panel">
        <div className="booking-date"><p className="eyebrow">GIORNO SELEZIONATO</p><h2>{selectedDateLabel}</h2></div>
        <div className="room-picker" aria-label="Seleziona sala">
          {rooms.map((room) => (
            <button key={room} className={selectedRoom === room ? 'active' : ''} onClick={() => { setSelectedRoom(room); setBookingSlot(null); }}>
              <DoorOpen size={16} /> Sala {room}
            </button>
          ))}
        </div>
        <div className="slot-heading"><span>Orari disponibili</span><small>{settings.duration / 60} ore · turni coordinati</small></div>
        <div className="slot-list">
          {settings.startTimes.map((start) => {
            const conflict = slotConflict(start);
            return (
              <button
                key={start}
                className={conflict ? 'unavailable' : ''}
                disabled={Boolean(conflict)}
                onClick={() => setBookingSlot(start)}
              >
                <span><Clock3 size={15} />{start} – {getSlotEnd(start, settings.duration)}</span>
                {conflict ? <small>{conflict.reason}</small> : <Plus size={15} />}
              </button>
            );
          })}
        </div>
        <div className="day-events">
          <div className="day-events-heading"><strong>Eventi del giorno</strong><span>{dayBookings.length}</span></div>
          {!dayBookings.length && <p>Nessun evento registrato.</p>}
          {dayBookings.map((booking) => (
            <article key={booking.id} className="editable-event" onClick={() => { setEditingEvent(booking); setBookingSlot(booking.start); }}>
              <i className={booking.room === 'Fenice' ? 'fenice' : 'event'} />
              <div><strong>{booking.clientName || booking.title || `Evento sala ${booking.room}`}</strong>{eventBookingType(booking) === 'option' && <span className="calendar-option-inline">OPZIONE</span>}<span>{booking.room} · {booking.start} – {getSlotEnd(booking.start, booking.duration || settings.duration)}</span>{booking.notes && <small>{booking.notes}</small>}</div>
              <button onClick={(event) => { event.stopPropagation(); removeBooking(booking); }} aria-label={`Elimina evento ${booking.start}`}><Trash2 size={14} /></button>
            </article>
          ))}
        </div>
      </aside>

      {bookingSlot && (
        <BookingModal
          date={editingEvent?.date || selectedDate}
          room={editingEvent?.room || selectedRoom}
          start={bookingSlot}
          duration={editingEvent?.duration || settings.duration}
          initialEvent={editingEvent}
          onClose={() => { setBookingSlot(null); setEditingEvent(null); }}
          onSave={saveBooking}
          onPrint={setPrintingEvent}
          onAnimationPrint={setAnimationPrintingEvent}
          onReceptionPrint={setReceptionPrintingEvent}
          onOrdersPrint={setOrdersPrintingEvent}
        />
      )}
      {printingEvent && <EventPrintModal event={printingEvent} onClose={() => setPrintingEvent(null)} />}
      {animationPrintingEvent && <AnimationPrintModal event={animationPrintingEvent} onClose={() => setAnimationPrintingEvent(null)} />}
      {receptionPrintingEvent && <ReceptionPrintModal event={receptionPrintingEvent} onClose={() => setReceptionPrintingEvent(null)} />}
      {ordersPrintingEvent && <OrdersPrintModal event={ordersPrintingEvent} onClose={() => setOrdersPrintingEvent(null)} />}
    </div>
  );
}

export default EventCalendar;
