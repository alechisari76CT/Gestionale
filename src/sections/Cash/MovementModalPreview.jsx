import { useState } from 'react';
import MovementModal from './MovementModal';
import { createMovementDraft } from './movementUtils';

const suppliers = [
  { id: 'warehouse:demo-1', company: 'Fornitore Demo', group: 'Fornitori' },
  { id: 'external:demo-2', company: 'Catering Demo', group: 'Servizi' },
  { id: 'warehouse:demo-3', company: 'Laboratorio Materiali', group: 'Fornitori' },
];
const clients = [
  { id: 'demo-client-1', name: 'Mario', surname: 'Rossi', phone1: '+39 333 0000000' },
];

export default function MovementModalPreview() {
  const params = new URLSearchParams(window.location.search);
  const origin = params.get('preview') === 'satellite' ? 'satellite' : 'official';
  const mode = params.get('mode') === 'edit' ? 'edit' : 'create';
  const status = params.get('status') || (origin === 'satellite' ? 'open' : 'official');
  const [open, setOpen] = useState(true);
  const [message, setMessage] = useState('');
  const source = mode === 'edit'
    ? createMovementDraft({
        id: 'preview-movement',
        date: '2026-12-01',
        direction: 'expense',
        register: 'cash',
        area: 'partyhouse',
        supplierId: 'warehouse:demo-1',
        supplier: 'Fornitore Demo',
        description: 'Acquisto materiali',
        amount: 120,
        allocations: { partyhouse: 80, laboratorio: 40, mascotte: 0 },
        audit: { createdByName: 'Amministratore', createdAt: '01/12/2026 18:30', updatedByName: 'Amministratore', updatedAt: '01/12/2026 19:10' },
        history: [{ id: 'history-1', userName: 'Amministratore', timestamp: '2026-12-01T18:10:00', reason: 'Correzione descrizione', changes: { description: { before: 'Acquisto', after: 'Acquisto materiali' } } }],
        satelliteCashId: origin === 'satellite' || origin === 'official' ? 'preview-cash' : null,
        satelliteMovementId: origin === 'satellite' ? 'preview-satellite' : null,
        officialMovementId: origin === 'satellite' ? 'preview-official' : null,
        transferType: 'movement',
      }, { origin })
    : createMovementDraft({ direction: 'expense', register: 'cash', area: 'partyhouse', allocations: { partyhouse: '', laboratorio: '', mascotte: '' } }, { origin });

  return <div className="movement-preview-page">
    {!open && <button className="primary-button" onClick={() => setOpen(true)}>Apri MovementModal</button>}
    {message && <div className="settings-user-message movement-preview-result">{message}</div>}
    <MovementModal
      open={open}
      mode={mode}
      origin={origin}
      status={status}
      initialMovement={source}
      suppliers={suppliers}
      clients={clients}
      user={{ id: 'preview-user', display_name: 'Amministratore' }}
      readOnly={status === 'approved'}
      onClose={() => setOpen(false)}
      onSubmit={(movement, options) => {
        setMessage(`Validazione completata: ${movement.description} · € ${movement.amount}`);
        if (!options?.saveAndNew) setOpen(false);
      }}
      onOpenSatellite={() => setMessage('Anteprima: apertura Cassa Satellite Origine')}
      onOpenOfficial={() => setMessage('Anteprima: apertura Movimento Ufficiale')}
    />
  </div>;
}
