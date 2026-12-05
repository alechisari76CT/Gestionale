const asQuantity = (value) => {
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('La quantità deve essere un numero intero maggiore di zero.');
  }
  return quantity;
};

const tierMatches = (tier, quantity) =>
  quantity >= Number(tier.minimumQuantity)
  && (tier.maximumQuantity == null || quantity <= Number(tier.maximumQuantity));

export function validateCatalogOffer(offer) {
  const minimum = Number(offer.minimumQuantity || 1);
  const maximum = offer.maximumQuantity == null ? null : Number(offer.maximumQuantity);
  if (!Number.isInteger(minimum) || minimum <= 0) throw new Error('Quantità minima catalogo non valida.');
  if (maximum != null && (!Number.isInteger(maximum) || maximum < minimum)) {
    throw new Error('Quantità massima catalogo non valida.');
  }
  if (!Array.isArray(offer.priceTiers) || !offer.priceTiers.length) {
    throw new Error('Ogni configurazione catalogo richiede almeno una fascia prezzo.');
  }
  for (const [key, tiers] of [['prezzo', offer.priceTiers], ['consegna', offer.deliveryTiers || []]]) {
    const sorted = [...tiers].sort((a, b) => Number(a.minimumQuantity) - Number(b.minimumQuantity));
    let previousMaximum = minimum - 1;
    for (const tier of sorted) {
      const tierMinimum = Number(tier.minimumQuantity);
      const tierMaximum = tier.maximumQuantity == null ? null : Number(tier.maximumQuantity);
      if (!Number.isInteger(tierMinimum) || tierMinimum <= 0 || (tierMaximum != null && (!Number.isInteger(tierMaximum) || tierMaximum < tierMinimum))) {
        throw new Error(`Fascia ${key} non valida.`);
      }
      if (tierMinimum <= previousMaximum) throw new Error(`Le fasce ${key} non possono sovrapporsi.`);
      previousMaximum = tierMaximum == null ? Number.POSITIVE_INFINITY : tierMaximum;
    }
  }
  if (offer.urgentAvailable && (offer.urgentWorkingDays == null || !offer.urgentSurchargeType)) {
    throw new Error('L’urgenza richiede tempo e supplemento.');
  }
  return offer;
}

export function validateCatalogQuantity(offer, value) {
  const quantity = asQuantity(value);
  const minimum = Number(offer.minimumQuantity || 1);
  const maximum = offer.maximumQuantity == null ? null : Number(offer.maximumQuantity);
  const multiple = Number(offer.quantityMultiple || 1);
  if (quantity < minimum) throw new Error(`Quantità minima per questa configurazione: ${minimum} pezzi.`);
  if (maximum != null && quantity > maximum) throw new Error(`Quantità massima per questa configurazione: ${maximum} pezzi.`);
  if (quantity % multiple !== 0) throw new Error(`La quantità deve essere multipla di ${multiple}.`);
  return quantity;
}

export function resolveCatalogCommercials(offer, value, urgent = false) {
  validateCatalogOffer(offer);
  const quantity = validateCatalogQuantity(offer, value);
  const priceTier = [...(offer.priceTiers || [])].sort((a, b) =>
    Number(a.minimumQuantity) - Number(b.minimumQuantity)).find((tier) => tierMatches(tier, quantity));
  if (!priceTier) throw new Error('Nessuna fascia prezzo catalogo copre la quantità richiesta.');
  const deliveryTier = [...(offer.deliveryTiers || [])].sort((a, b) =>
    Number(a.minimumQuantity) - Number(b.minimumQuantity)).find((tier) => tierMatches(tier, quantity));
  const baseWorkingDays = deliveryTier ? Number(deliveryTier.workingDays) : Number(offer.standardWorkingDays || 0);
  if (urgent && !offer.urgentAvailable) throw new Error('La lavorazione urgente non è disponibile per questa configurazione.');
  const unitBasePrice = Number(priceTier.unitPrice);
  const surcharge = urgent
    ? offer.urgentSurchargeType === 'per_piece'
      ? Number(offer.urgentSurchargeValue || 0) * quantity
      : unitBasePrice * quantity * Number(offer.urgentSurchargeValue || 0) / 100
    : 0;
  return {
    quantity,
    priceTier: {
      minimumQuantity: Number(priceTier.minimumQuantity),
      maximumQuantity: priceTier.maximumQuantity == null ? null : Number(priceTier.maximumQuantity),
      unitPrice: unitBasePrice,
    },
    unitPrice: unitBasePrice,
    baseTotal: unitBasePrice * quantity,
    urgentSurcharge: surcharge,
    salePrice: unitBasePrice * quantity + surcharge,
    deliveryTier: deliveryTier ? {
      minimumQuantity: Number(deliveryTier.minimumQuantity),
      maximumQuantity: deliveryTier.maximumQuantity == null ? null : Number(deliveryTier.maximumQuantity),
      workingDays: Number(deliveryTier.workingDays),
    } : null,
    standardWorkingDays: baseWorkingDays,
    workingDays: urgent ? Number(offer.urgentWorkingDays) : baseWorkingDays,
    urgent,
  };
}

export function addWorkingDays(value, workingDays) {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) throw new Error('Data ordine non valida.');
  let remaining = Number(workingDays || 0);
  while (remaining > 0) {
    date.setDate(date.getDate() + 1);
    if (date.getDay() !== 0 && date.getDay() !== 6) remaining -= 1;
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function processMachineAvailability(machines, required = true) {
  const usable = (machines || []).filter((machine) => machine.status === 'available');
  if (required && !usable.length) return { status: 'unavailable', usable };
  if (usable.length && usable.length < (machines || []).length) return { status: 'limited', usable };
  return { status: 'available', usable };
}

export function configurationFeasibility(requirementGroups) {
  const missing = requirementGroups.filter((group) =>
    !(group.machines || []).some((machine) => machine.status === 'available'));
  if (missing.length) return { feasible: false, missing: missing.map((group) => group.requirement) };
  return { feasible: true, missing: [] };
}

export function machineRequirementsFeasible(materialMachines, processMachines) {
  return configurationFeasibility([
    { requirement: 'materiale', machines: materialMachines },
    { requirement: 'lavorazione', machines: processMachines },
  ]);
}
