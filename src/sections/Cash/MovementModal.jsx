import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock3, ExternalLink, History, Link2, Save, ShieldCheck, X } from 'lucide-react';
import MovementAmount from './MovementAmount';
import MovementAllocation from './MovementAllocation';
import MovementAttachment from './MovementAttachment';
import MovementFields from './MovementFields';
import SupplierPicker from './SupplierPicker';
import { MOVEMENT_AREAS, createHistoryEntry, createMovementDraft, finalDescription, preserveMovementMetadata, validateMovement } from './movementUtils';

const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));

export default function MovementModal({
  open,
  mode = 'create',
  origin = 'official',
  status = 'open',
  initialMovement = null,
  suppliers = [],
  clients = [],
  user = null,
  readOnly = false,
  onClose,
  onSubmit,
  onOpenSatellite,
  onOpenOfficial,
}) {
  const initial = useMemo(() => createMovementDraft(initialMovement || {}, { origin }), [initialMovement, origin, open]);
  const [draft, setDraft] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [attachmentError, setAttachmentError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [recentSuppliers, setRecentSuppliers] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem('movement-recent-suppliers') || '[]'); } catch { return []; }
  });
  useEffect(() => {
    if (open) {
      setDraft(initial);
      setErrors({});
      setSaving(false);
      setAttachmentError('');
      setDirty(false);
    }
  }, [open, initial]);
  const updateDraft = (next) => {
    setDraft(next);
    setDirty(true);
    setErrors({});
  };
  const close = () => {
    if (dirty && !window.confirm('Chiudere senza salvare le modifiche?')) return;
    onClose?.();
  };
  const submitMovement = async (saveAndNew) => {
    const nextErrors = validateMovement(draft, { suppliers, clients, mode });
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      window.setTimeout(() => {
        const order = ['direction', 'date', 'register', 'counterpartyId', 'description', 'amount', 'allocations', 'reason'];
        const first = order.find((field) => nextErrors[field]);
        document.querySelector(`.movement-modal [data-movement-field="${first}"]`)?.focus();
      }, 0);
      return;
    }
    setSaving(true);
    const normalized = preserveMovementMetadata(initial, draft);
    const history = mode === 'edit'
      ? [...(initial.history || []), createHistoryEntry({ user, reason: draft.reason, previous: initial, next: draft })]
      : normalized.history;
    try {
      await onSubmit?.({ ...normalized, history }, { saveAndNew });
      const nextRecent = [draft.counterpartyId, ...recentSuppliers.filter((id) => id !== draft.counterpartyId)].filter(Boolean).slice(0, 5);
      setRecentSuppliers(nextRecent);
      sessionStorage.setItem('movement-recent-suppliers', JSON.stringify(nextRecent));
      sessionStorage.setItem('movement-default-register', draft.register);
      sessionStorage.setItem('movement-default-area', draft.area);
      sessionStorage.setItem('movement-default-direction', draft.direction);
      if (saveAndNew && mode === 'create') {
        setDraft(createMovementDraft({
          direction: draft.direction,
          register: draft.register,
          area: draft.area,
          allocations: {},
        }, { origin }));
        setErrors({});
        setDirty(false);
        window.setTimeout(() => document.querySelector('.movement-modal [data-movement-field="counterpartyId"]')?.focus(), 0);
      }
    } finally {
      setSaving(false);
    }
  };
  const submit = (event) => {
    event.preventDefault();
    submitMovement(false);
  };
  useEffect(() => {
    if (!open) return;
    const handleShortcut = (event) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        close();
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submitMovement(false);
      }
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [open, saving, draft, mode, origin, initial, recentSuppliers]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const field = document.querySelector('.movement-modal .movement-direction button') || document.querySelector('.movement-modal input:not([disabled])');
      field?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);
  if (!open) return null;
  const detailMode = mode === 'detail';
  const title = detailMode
    ? 'Dettaglio movimento'
    : mode === 'edit'
    ? (readOnly ? 'Dettaglio movimento' : 'Modifica movimento')
    : origin === 'satellite' ? 'Nuovo movimento satellite' : 'Nuovo movimento';
  const subtitle = origin === 'satellite'
    ? `Cassa satellite${draft.audit?.operatorName ? ` · ${draft.audit.operatorName}` : ''}`
    : `Cassa ufficiale · ${draft.register === 'cash' ? 'Contanti' : draft.register === 'bank' ? 'Banca' : 'Altro'}`;
  const stateLabel = origin === 'satellite'
    ? status === 'pending_approval' ? 'IN APPROVAZIONE' : status === 'approved' ? 'APPROVATA' : 'PROVVISORIO'
    : 'CASSA UFFICIALE';

  return <div className="modal-backdrop movement-modal-backdrop" role="presentation" onMouseDown={close}>
    <section className="client-modal movement-modal" role="dialog" aria-modal="true" aria-labelledby="movement-modal-title" onMouseDown={(event) => event.stopPropagation()}>
      <header className="movement-modal-header">
        <div><p className="eyebrow">{subtitle}</p><h2 id="movement-modal-title">{title}</h2></div>
        <div className="movement-header-actions"><span className={`movement-context-badge ${origin} ${status}`}>{stateLabel}</span><button className="icon-button" type="button" onClick={close} aria-label="Chiudi"><X size={19} /></button></div>
      </header>
      <form onSubmit={submit} noValidate>
        <div className="movement-modal-body">
          {Object.keys(errors).length > 0 && <div className="movement-error-summary" role="alert"><strong>Controlla i campi evidenziati</strong><span>{Object.values(errors).join(' ')}</span></div>}
          {readOnly && <div className="movement-info-banner"><ShieldCheck size={17} /><span>Movimento in sola lettura. I dati contabili e la cronologia restano consultabili.</span></div>}
          <section className="movement-section movement-data-section">
            <MovementFields draft={draft} setDraft={updateDraft} errors={errors} disabled={readOnly} areas={MOVEMENT_AREAS} />
          </section>
          <SupplierPicker suppliers={suppliers} clients={clients} type={draft.counterpartyType} value={draft.counterpartyId} name={draft.counterpartyName} direction={draft.direction} onChange={(counterparty) => updateDraft({
            ...draft,
            counterpartyType: counterparty.type,
            counterpartyId: counterparty.id,
            counterpartyName: counterparty.name,
            supplierId: counterparty.id === 'other' || !counterparty.id ? '' : counterparty.id,
            supplier: counterparty.name,
          })} error={errors.counterpartyId} disabled={readOnly} recent={recentSuppliers} />
          <section className="movement-section movement-description-section">
            <label>Descrizione<input data-movement-field="description" value={draft.description} onChange={(event) => updateDraft({ ...draft, description: event.target.value })} placeholder="Fattura, servizio o altra voce" disabled={readOnly} required /></label>
            {errors.description && <small className="movement-field-error">{errors.description}</small>}
            <div className="movement-description-preview"><span>Anteprima registro</span><strong>{finalDescription(draft) || 'Descrizione non ancora disponibile'}</strong></div>
          </section>
          <MovementAmount value={draft.amount} onChange={(event) => updateDraft({ ...draft, amount: event.target.value })} error={errors.amount} disabled={readOnly} />
          <MovementAllocation draft={draft} setDraft={updateDraft} error={errors.allocations} disabled={readOnly} />
          <MovementAttachment attachment={draft.attachment} onChange={(attachment, error) => { setAttachmentError(error); if (!error) updateDraft({ ...draft, attachment }); }} error={attachmentError} disabled={readOnly} collapsible={mode === 'create'} />
          {(mode === 'edit' || detailMode) && <section className="movement-audit-grid">
            <div><Clock3 size={16} /><span><small>Creato da</small><strong>{draft.audit?.createdByName || user?.display_name || 'Utente corrente'}</strong><small>{draft.audit?.createdAt || 'Alla creazione'}</small></span></div>
            <div><CheckCircle2 size={16} /><span><small>Ultima modifica</small><strong>{draft.audit?.updatedByName || 'Nessuna'}</strong><small>{draft.audit?.updatedAt || 'Non ancora modificato'}</small></span></div>
          </section>}
          {(mode === 'edit' || detailMode) && (draft.satelliteCashId || draft.officialMovementId) && <section className="movement-links-panel">
            <div><Link2 size={17} /><span><strong>Movimento collegato</strong><small>{draft.origin === 'official' ? 'Origine da Cassa Satellite' : 'Destinazione in Cassa Ufficiale'}</small></span></div>
            {draft.origin === 'official' && <button className="secondary-button" type="button" onClick={() => onOpenSatellite?.(draft.satelliteCashId)}><ExternalLink size={15} /> Apri Cassa Satellite Origine</button>}
            {draft.origin === 'satellite' && draft.officialMovementId && <button className="secondary-button" type="button" onClick={() => onOpenOfficial?.(draft.officialMovementId)}><ExternalLink size={15} /> Apri Movimento Ufficiale</button>}
          </section>}
          {mode === 'edit' && !readOnly && <section className="movement-change-reason">
            <div className="movement-change-reason-copy"><strong>Per modificare un movimento è obbligatorio indicare una motivazione.</strong><small>Il testo verrà conservato nella cronologia con valori precedenti e nuovi.</small></div>
            <label>Motivazione modifica *<textarea data-movement-field="reason" value={draft.reason} onChange={(event) => updateDraft({ ...draft, reason: event.target.value })} rows="3" placeholder="Indica perché il movimento viene corretto..." required /></label>
            {errors.reason && <small className="movement-field-error">{errors.reason}</small>}
          </section>}
          {(mode === 'edit' || detailMode) && <section className="movement-history-panel">
            <button type="button" className="movement-history-toggle" onClick={() => setHistoryOpen((value) => !value)}><span><History size={17} /> Cronologia modifiche <small>{draft.history.length}</small></span><strong>{historyOpen ? 'Nascondi' : 'Mostra'}</strong></button>
            {historyOpen && <div className="movement-history-list">
              {!draft.history.length && <p>Nessuna modifica registrata.</p>}
              {[...draft.history].sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).map((entry) => <article key={entry.id}><div><strong>{entry.userName}</strong><span>{new Date(entry.timestamp).toLocaleString('it-IT')}</span></div><p>{entry.reason}</p><small>{Object.keys(entry.changes || {}).length} campi modificati</small></article>)}
            </div>}
          </section>}
        </div>
        <footer className="movement-modal-footer">
          <span className="movement-footer-state">{dirty ? 'Modifiche non salvate' : mode === 'edit' ? 'Nessuna modifica rilevata' : 'Nuovo movimento'}</span>
          <div><button className="secondary-button" type="button" onClick={close}>Annulla</button>{!readOnly && mode === 'create' && <button className="secondary-button movement-save-new-button" type="button" disabled={saving} onClick={() => submitMovement(true)}><Save size={16} /> Salva e Nuovo</button>}{!readOnly && <button className="primary-button" disabled={saving}><Save size={16} /> {saving ? 'Salvataggio...' : mode === 'edit' ? 'Salva Modifiche' : 'Salva Movimento'}</button>}</div>
        </footer>
      </form>
    </section>
  </div>;
}
