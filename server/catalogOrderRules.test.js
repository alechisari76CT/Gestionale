import test from 'node:test';
import assert from 'node:assert/strict';
import { addWorkingDays, configurationFeasibility, machineRequirementsFeasible, processMachineAvailability, resolveCatalogCommercials, validateCatalogQuantity } from './catalogOrderRules.js';

const calamitaOffer = {
  minimumQuantity: 10,
  maximumQuantity: null,
  quantityMultiple: 1,
  standardWorkingDays: 5,
  urgentAvailable: true,
  urgentWorkingDays: 3,
  urgentSurchargeType: 'percentage',
  urgentSurchargeValue: 20,
  priceTiers: [
    { minimumQuantity: 10, maximumQuantity: 49, unitPrice: 1.8 },
    { minimumQuantity: 50, maximumQuantity: 99, unitPrice: 1.4 },
    { minimumQuantity: 100, maximumQuantity: 249, unitPrice: 1.2 },
    { minimumQuantity: 250, maximumQuantity: null, unitPrice: .95 },
  ],
  deliveryTiers: [
    { minimumQuantity: 10, maximumQuantity: 100, workingDays: 5 },
    { minimumQuantity: 101, maximumQuantity: 500, workingDays: 7 },
  ],
};

test('ACC-06 blocks quantities below the catalog minimum', () => {
  assert.throws(() => validateCatalogQuantity(calamitaOffer, 5), /minima.*10/);
});

test('ACC-07 selects the 100-piece price tier', () => {
  const result = resolveCatalogCommercials(calamitaOffer, 100);
  assert.equal(result.unitPrice, 1.2);
  assert.equal(result.salePrice, 120);
  assert.equal(result.workingDays, 5);
});

test('ACC-09 urgency updates total and delivery', () => {
  const result = resolveCatalogCommercials(calamitaOffer, 100, true);
  assert.equal(result.salePrice, 144);
  assert.equal(result.workingDays, 3);
});

test('ACC-08 delivery tier changes above 100 pieces', () => {
  assert.equal(resolveCatalogCommercials(calamitaOffer, 101).workingDays, 7);
});

test('required quantity multiples are blocking', () => {
  assert.throws(
    () => validateCatalogQuantity({ ...calamitaOffer, quantityMultiple: 10 }, 55),
    /multipla di 10/,
  );
});

test('delivery date excludes weekends', () => {
  assert.equal(addWorkingDays('2026-12-04', 5), '2026-12-11');
});

test('one available alternative keeps a required process feasible', () => {
  const result = processMachineAvailability([
    { name: 'Plotter', status: 'maintenance' },
    { name: 'M2', status: 'available' },
  ], true);
  assert.equal(result.status, 'limited');
  assert.deepEqual(result.usable.map((machine) => machine.name), ['M2']);
});

test('a required process is unavailable without any machine alternative', () => {
  const result = processMachineAvailability([
    { name: 'Plotter', status: 'maintenance' },
    { name: 'M2', status: 'out_of_service' },
  ], true);
  assert.equal(result.status, 'unavailable');
});

test('material and technique are separate required machine groups', () => {
  const result = configurationFeasibility([
    { requirement: 'materiale:Legno', machines: [
      { name: 'M2', status: 'maintenance' },
      { name: 'CO2', status: 'available' },
    ] },
    { requirement: 'tecnica:UV', machines: [
      { name: 'OM1', status: 'available' },
    ] },
  ]);
  assert.equal(result.feasible, true);
  assert.deepEqual(result.missing, []);
});

test('a missing processing machine blocks despite material alternatives', () => {
  const result = configurationFeasibility([
    { requirement: 'materiale:Legno', machines: [{ name: 'CO2', status: 'available' }] },
    { requirement: 'lavorazione:UV', machines: [{ name: 'OM1', status: 'maintenance' }] },
  ]);
  assert.equal(result.feasible, false);
  assert.deepEqual(result.missing, ['lavorazione:UV']);
});

test('material and processing machines are resolved independently', () => {
  const result = machineRequirementsFeasible(
    [{ name: 'M2', status: 'maintenance' }, { name: 'CO2', status: 'available' }],
    [{ name: 'OM1', status: 'available' }],
  );
  assert.equal(result.feasible, true);
});
