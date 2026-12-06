import { useEffect, useState } from 'react';
import { Boxes, CalendarClock, Clock3, FileImage, Plus, RotateCcw, Save, Settings as SettingsIcon, ShieldCheck, Trash2, Truck, Type, WalletCards, Wrench } from 'lucide-react';
import {
  DEFAULT_EVENT_SETTINGS,
  EVENT_SETTINGS_KEY,
  getSlotEnd,
  readEventSettings,
} from '../../eventConfig';
import {
  addArchivedBackgrounds,
  imageFileToDataUrl,
  readArchivedBackgrounds,
  removeArchivedBackgrounds,
} from '../../invitationArchive';
import UsersSettings from './UsersSettings';
import ProductionResourcesSettings from './ProductionResourcesSettings';
import DeliverySettings from './DeliverySettings';

function Settings() {
  const [activeTab, setActiveTab] = useState('events');
  const [settings, setSettings] = useState(readEventSettings);
  const [saved, setSaved] = useState(false);
  const [openingBalances, setOpeningBalances] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('cash-opening-balances') ?? '{}');
    } catch {
      return {};
    }
  });
  const [cashSaved, setCashSaved] = useState(false);
  const [inventorySaved, setInventorySaved] = useState(false);
  const [invitationSaved, setInvitationSaved] = useState(false);
  const [invitationSettings, setInvitationSettings] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-invitation-settings') ?? '{"phrases":[],"fonts":[],"backgrounds":[]}');
    } catch {
      return { phrases: [], fonts: [], backgrounds: [] };
    }
  });
  const [phraseDraft, setPhraseDraft] = useState('');
  const [backgroundTag, setBackgroundTag] = useState('');
  const [archivedBackgrounds, setArchivedBackgrounds] = useState([]);
  const [backgroundUploading, setBackgroundUploading] = useState(false);
  const [backgroundFolderOpen, setBackgroundFolderOpen] = useState(true);
  const [backgroundArchiveSearch, setBackgroundArchiveSearch] = useState('');
  const [backgroundTagFilter, setBackgroundTagFilter] = useState('');
  const [backgroundSort, setBackgroundSort] = useState('newest');
  const [backgroundPage, setBackgroundPage] = useState(1);
  const [selectedBackgrounds, setSelectedBackgrounds] = useState([]);
  const [products] = useState(() => {
    try { return JSON.parse(localStorage.getItem('warehouse-products') ?? '[]'); } catch { return []; }
  });
  const [deliverySuppliers] = useState(() => {
    try {
      return [
        ...JSON.parse(localStorage.getItem('external-service-suppliers') ?? '[]'),
        { id: 'laboratorio', company: 'Laboratorio' },
      ];
    } catch {
      return [{ id: 'laboratorio', company: 'Laboratorio' }];
    }
  });
  const [deliveryCategories] = useState(() => {
    try {
      const services = JSON.parse(localStorage.getItem('external-services') ?? '[]');
      return [...new Set(['Tutte le categorie', ...services.map((item) => item.categoryName).filter(Boolean), 'Gadget'])];
    } catch {
      return ['Tutte le categorie', 'Gadget'];
    }
  });
  const [inventoryOpenings, setInventoryOpenings] = useState(() => {
    try { return JSON.parse(localStorage.getItem('warehouse-opening-stock') ?? '{}'); } catch { return {}; }
  });
  useEffect(() => {
    let active = true;
    readArchivedBackgrounds().then((items) => { if (active) setArchivedBackgrounds(items); });
    return () => { active = false; };
  }, []);
  const updateOpeningArea = (registerId, areaId, value) => {
    setOpeningBalances((current) => ({
      ...current,
      [registerId]: {
        ...current[registerId],
        areas: {
          ...(current[registerId]?.areas || {}),
          [areaId]: value,
        },
      },
    }));
    setCashSaved(false);
  };
  const archiveBackgrounds = archivedBackgrounds.filter((background) => {
    const query = backgroundArchiveSearch.trim().toLocaleLowerCase('it');
    const matchesQuery = !query
      || `${background.name} ${(background.tags || []).join(' ')}`.toLocaleLowerCase('it').includes(query);
    const matchesTag = !backgroundTagFilter || (background.tags || []).includes(backgroundTagFilter);
    return matchesQuery && matchesTag;
  }).sort((a, b) => backgroundSort === 'name'
    ? a.name.localeCompare(b.name, 'it')
    : String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const backgroundTags = [...new Set(archivedBackgrounds.flatMap((background) => background.tags || []))].sort((a, b) => a.localeCompare(b, 'it'));
  const backgroundPageSize = 24;
  const backgroundPages = Math.max(1, Math.ceil(archiveBackgrounds.length / backgroundPageSize));
  const visibleArchiveBackgrounds = archiveBackgrounds.slice((Math.min(backgroundPage, backgroundPages) - 1) * backgroundPageSize, Math.min(backgroundPage, backgroundPages) * backgroundPageSize);

  const updateStart = (index, value) => {
    setSettings((current) => ({
      ...current,
      startTimes: current.startTimes.map((time, itemIndex) => itemIndex === index ? value : time),
    }));
    setSaved(false);
  };

  const removeStart = (index) => {
    setSettings((current) => ({
      ...current,
      startTimes: current.startTimes.filter((_, itemIndex) => itemIndex !== index),
    }));
    setSaved(false);
  };

  const save = (event) => {
    event.preventDefault();
    const starts = settings.startTimes.filter(Boolean);
    if (!starts.length) {
      window.alert('Inserisci almeno un orario di inizio.');
      return;
    }
    if (new Set(starts).size !== starts.length) {
      window.alert('Ogni orario di inizio deve essere diverso.');
      return;
    }
    const normalized = {
      duration: Number(settings.duration),
      startTimes: [...starts].sort(),
      eveningExtraPrice: Number(settings.eveningExtraPrice || 0),
      supplierDeliveryRules: (settings.supplierDeliveryRules || []).filter((rule) => rule.supplierId && rule.category),
    };
    localStorage.setItem(EVENT_SETTINGS_KEY, JSON.stringify(normalized));
    let packages = [];
    let bookings = [];
    try { packages = JSON.parse(localStorage.getItem('partyhouse-packages') ?? '[]'); } catch { packages = []; }
    try { bookings = JSON.parse(localStorage.getItem('partyhouse-event-bookings') ?? '[]'); } catch { bookings = []; }
    if (Array.isArray(packages) && Array.isArray(bookings)) {
      const updatedBookings = bookings.map((booking) => {
        const selectedPackage = packages.find((item) =>
          (booking.packageId && item.id === booking.packageId)
          || (!booking.packageId && item.name === booking.packageName),
        );
        if (!selectedPackage) return booking;
        if (selectedPackage.eveningExtraEnabled !== true || String(booking.start || '') < '20:00') {
          if (Number(booking.eveningCharge || 0) === 0) return booking;
        }
        const eveningCharge = selectedPackage?.eveningExtraEnabled === true && String(booking.start || '') >= '20:00'
          ? Number(booking.eveningChargeOverride ?? normalized.eveningExtraPrice)
          : 0;
        const depositsTotal = Number(booking.depositsTotal ?? (booking.deposits || []).reduce((sum, deposit) => sum + Number(deposit.amount || 0), 0));
        const extrasTotal = (booking.extras || []).reduce((sum, extra) =>
          sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)),
        0);
        const total = Number(booking.packagePrice || selectedPackage?.price || 0)
          + Number(booking.includedGuestCharge || 0)
          + extrasTotal
          + eveningCharge;
        return {
          ...booking,
          eveningExtraPrice: normalized.eveningExtraPrice,
          eveningCharge,
          total,
          balance: Math.max(0, total - depositsTotal),
        };
      });
      localStorage.setItem('partyhouse-event-bookings', JSON.stringify(updatedBookings));
    }
    window.dispatchEvent(new Event('storage'));
    setSettings(normalized);
    setSaved(true);
  };

  const restoreDefaults = () => {
    setSettings(DEFAULT_EVENT_SETTINGS);
    setSaved(false);
  };

  return (
    <div className="settings-page section-page">
      <div className="settings-heading">
        <span><SettingsIcon size={28} /></span>
        <div><p className="eyebrow">CONFIGURAZIONE</p><h1>Impostazioni</h1><p>Personalizza le regole operative del gestionale.</p></div>
      </div>
      <nav className="section-tabs settings-tabs" aria-label="Sezioni impostazioni">
        <button type="button" className={activeTab === 'production' ? 'active' : ''} onClick={() => setActiveTab('production')}><Wrench size={17} /> Lavorazioni e materiali</button>
        <button type="button" className={activeTab === 'delivery' ? 'active' : ''} onClick={() => setActiveTab('delivery')}><Truck size={17} /> Consegne</button>
        <button className={activeTab === 'events' ? 'active' : ''} onClick={() => setActiveTab('events')}><CalendarClock size={17} /> Eventi</button>
        <button className={activeTab === 'cash' ? 'active' : ''} onClick={() => setActiveTab('cash')}><WalletCards size={17} /> Giacenze iniziali Contanti</button>
        <button className={activeTab === 'inventory' ? 'active' : ''} onClick={() => setActiveTab('inventory')}><Boxes size={17} /> Inventario magazzino</button>
        <button className={activeTab === 'invites' ? 'active' : ''} onClick={() => setActiveTab('invites')}><FileImage size={17} /> Editor Inviti</button>
        <button className={activeTab === 'users' ? 'active' : ''} onClick={() => setActiveTab('users')}><ShieldCheck size={17} /> Utenti</button>
      </nav>
      {activeTab === 'users' && <UsersSettings />}
      {activeTab === 'production' && <ProductionResourcesSettings />}
      {activeTab === 'delivery' && <DeliverySettings />}
      {activeTab === 'events' && <section className="settings-card">
        <div className="settings-section-title">
          <div><span><CalendarClock size={21} /></span><div><p className="eyebrow">PARTYHOUSE</p><h2>Eventi</h2></div></div>
          <button className="secondary-button" type="button" onClick={restoreDefaults}><RotateCcw size={15} /> Ripristina valori</button>
        </div>
        <form onSubmit={save}>
          <div className="duration-setting">
            <label>
              <span>Durata evento</span>
              <small>La durata viene applicata a tutti gli orari disponibili.</small>
            </label>
            <div><input type="number" min="30" max="720" step="15" value={settings.duration} onChange={(event) => { setSettings({ ...settings, duration: event.target.value }); setSaved(false); }} required /><span>minuti</span></div>
          </div>
          <div className="duration-setting">
            <label>
              <span>Extra serale</span>
              <small>Importo applicato una volta ai pacchetti con extra serale attivo per eventi dalle 20:00 in poi.</small>
            </label>
            <div><input type="number" min="0" step="0.01" value={settings.eveningExtraPrice ?? 0} onChange={(event) => { setSettings({ ...settings, eveningExtraPrice: event.target.value }); setSaved(false); }} /><span>€</span></div>
          </div>
          <div className="times-setting">
            <div className="times-title"><div><h3>Orari di inizio</h3><p>Dal pomeriggio le due sale ricevono turni alternati: 16:30/20:30 oppure 17:30/21:30.</p></div><button type="button" className="secondary-button" onClick={() => { setSettings({ ...settings, startTimes: [...settings.startTimes, ''] }); setSaved(false); }}><Plus size={15} /> Aggiungi orario</button></div>
            <div className="settings-time-list">
              {settings.startTimes.map((start, index) => (
                <div className="settings-time-row" key={`${index}-${start}`}>
                  <span><Clock3 size={16} /></span>
                  <label>Inizio<input type="time" value={start} onChange={(event) => updateStart(index, event.target.value)} required /></label>
                  <i>→</i>
                  <label>Fine<input type="time" value={start ? getSlotEnd(start, Number(settings.duration) || 0) : ''} disabled /></label>
                  <button type="button" onClick={() => removeStart(index)} aria-label={`Rimuovi orario ${start || index + 1}`} disabled={settings.startTimes.length === 1}><Trash2 size={15} /></button>
                </div>
              ))}
            </div>
          </div>
          <div className="delivery-settings">
            <div className="times-title">
              <div><h3>Tempi Consegna Fornitori</h3><p>Calcola la consegna rispetto a data e ora di inizio evento. Usa + dopo, − prima oppure = all’inizio evento.</p></div>
              <button type="button" className="secondary-button" onClick={() => {
                setSettings((current) => ({
                  ...current,
                  supplierDeliveryRules: [...(current.supplierDeliveryRules || []), {
                    id: randomUUID(), supplierId: '', category: 'Tutte le categorie', direction: '+', amount: 45, unit: 'minutes',
                  }],
                }));
                setSaved(false);
              }}><Plus size={15} /> Aggiungi regola</button>
            </div>
            <div className="delivery-rules">
              {(settings.supplierDeliveryRules || []).map((rule) => <div className="delivery-rule" key={rule.id}>
                <label>Fornitore<select value={rule.supplierId} onChange={(event) => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.map((item) => item.id === rule.id ? { ...item, supplierId: event.target.value } : item) }));
                  setSaved(false);
                }} required><option value="">Seleziona</option>{deliverySuppliers.map((supplier) => <option value={supplier.id} key={supplier.id}>{supplier.company}</option>)}</select></label>
                <label>Categoria<select value={rule.category} onChange={(event) => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.map((item) => item.id === rule.id ? { ...item, category: event.target.value } : item) }));
                  setSaved(false);
                }}>{deliveryCategories.map((category) => <option key={category}>{category}</option>)}</select></label>
                <label>Operatore<select value={rule.direction} onChange={(event) => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.map((item) => item.id === rule.id ? { ...item, direction: event.target.value } : item) }));
                  setSaved(false);
                }}><option value="+">+ dopo</option><option value="-">− prima</option><option value="=">= uguale</option></select></label>
                <label>Tempo<input type="number" min="0" step="1" value={rule.amount} disabled={rule.direction === '='} onChange={(event) => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.map((item) => item.id === rule.id ? { ...item, amount: event.target.value } : item) }));
                  setSaved(false);
                }} /></label>
                <label>Unità<select value={rule.unit} onChange={(event) => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.map((item) => item.id === rule.id ? { ...item, unit: event.target.value } : item) }));
                  setSaved(false);
                }} disabled={rule.direction === '='}><option value="minutes">minuti</option><option value="hours">ore</option><option value="days">giorni</option></select></label>
                <button type="button" onClick={() => {
                  setSettings((current) => ({ ...current, supplierDeliveryRules: current.supplierDeliveryRules.filter((item) => item.id !== rule.id) }));
                  setSaved(false);
                }} aria-label="Rimuovi regola consegna"><Trash2 size={15} /></button>
              </div>)}
              {!settings.supplierDeliveryRules?.length && <p className="form-notice">Nessuna regola configurata. Aggiungi il primo tempo di consegna.</p>}
            </div>
          </div>
          <div className="settings-save-bar">
            <span className={saved ? 'saved' : ''}>{saved ? 'Impostazioni salvate' : 'Le modifiche saranno disponibili nel calendario.'}</span>
            <button className="primary-button" type="submit"><Save size={17} /> Salva impostazioni</button>
          </div>
        </form>
      </section>}
      {activeTab === 'cash' && <section className="settings-card cash-settings-card">
        <div className="settings-section-title"><div><span><WalletCards size={21} /></span><div><p className="eyebrow">CASSA</p><h2>Giacenze iniziali</h2></div></div></div>
        <form onSubmit={(event) => {
          event.preventDefault();
          const normalized = Object.fromEntries(['cash', 'bank', 'other'].map((key) => {
            const current = openingBalances[key] || {};
            const areas = Object.fromEntries(['partyhouse', 'laboratorio', 'mascotte'].map((area) => {
              const legacyPartyHouse = area === 'partyhouse' && current.areas?.partyhouse === undefined
                ? Number(current.amount || 0)
                : 0;
              return [area, Number(current.areas?.[area] ?? legacyPartyHouse)];
            }));
            return [key, {
              amount: Number(Object.values(areas).reduce((sum, amount) => sum + Number(amount), 0)),
              date: current.date || '',
              areas,
            }];
          }));
          localStorage.setItem('cash-opening-balances', JSON.stringify(normalized));
          setOpeningBalances(normalized);
          setCashSaved(true);
        }}>
          <div className="opening-balance-grid">{[
            ['cash', 'Contanti'],
            ['bank', 'Banca'],
            ['other', 'Altro'],
          ].map(([id, label]) => <div key={id}><strong>{label}</strong>{[
            ['partyhouse', 'PartyHouse'],
            ['laboratorio', 'Laboratorio'],
            ['mascotte', 'Mascotte'],
          ].map(([areaId, areaLabel]) => <label key={areaId}>{areaLabel} (€)<input type="number" min="0" step="0.01" value={openingBalances[id]?.areas?.[areaId] ?? (areaId === 'partyhouse' ? openingBalances[id]?.amount ?? '' : '')} onChange={(event) => updateOpeningArea(id, areaId, event.target.value)} /></label>)}<div className="opening-general-total"><span>Generale</span><strong>{new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Object.values(openingBalances[id]?.areas || {}).reduce((sum, amount) => sum + Number(amount || 0), 0) || Number(openingBalances[id]?.amount || 0))}</strong></div><label>Data di partenza<input type="date" value={openingBalances[id]?.date ?? ''} onChange={(event) => { setOpeningBalances({ ...openingBalances, [id]: { ...openingBalances[id], date: event.target.value } }); setCashSaved(false); }} /></label></div>)}</div>
          <div className="settings-save-bar"><span className={cashSaved ? 'saved' : ''}>{cashSaved ? 'Giacenze iniziali salvate' : 'Ogni registro usa la propria data di partenza.'}</span><button className="primary-button" type="submit"><Save size={17} /> Salva giacenze</button></div>
        </form>
      </section>}
      {activeTab === 'invites' && <section className="settings-card invitation-settings-card">
        <div className="settings-section-title"><div><span><FileImage size={21} /></span><div><p className="eyebrow">CANVA PERSONALIZZATO</p><h2>Editor Inviti</h2></div></div></div>
        <div className="invitation-settings-grid">
          <section>
            <h3><Type size={17} /> Frasi predefinite</h3>
            <div className="invitation-settings-add"><input value={phraseDraft} onChange={(event) => setPhraseDraft(event.target.value)} placeholder="Es. Vieni alla festa di #nomefesteggiato!" /><button type="button" className="secondary-button" disabled={!phraseDraft.trim()} onClick={() => {
              setInvitationSettings((current) => ({ ...current, phrases: [...current.phrases, phraseDraft.trim()] }));
              setPhraseDraft('');
              setInvitationSaved(false);
            }}><Plus size={15} /> Aggiungi</button></div>
            <div className="invitation-settings-list">{invitationSettings.phrases.map((phrase, index) => <div key={`${phrase}-${index}`}><span>{phrase}</span><button type="button" onClick={() => {
              setInvitationSettings((current) => ({ ...current, phrases: current.phrases.filter((_, itemIndex) => itemIndex !== index) }));
              setInvitationSaved(false);
            }} aria-label={`Elimina frase ${phrase}`}><Trash2 size={14} /></button></div>)}</div>
            <small className="invitation-placeholder-hint">Segnaposto disponibili (sostituiti con i dati dell’evento nell’editor): #nomefesteggiato (solo nome), #cognomefesteggiato, #festeggiato (nome e cognome), #età, #data, #dataevento, #ora, #inizioevento, #fineevento, #luogo, #sala, #telefono, #note, #cliente, #tema, #evento</small>
          </section>
          <section>
            <h3><Type size={17} /> Font Editor</h3>
            <label className="invitation-font-upload">Carica font TTF / OTF / WOFF<input type="file" accept=".ttf,.otf,.woff,.woff2" onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const reader = new FileReader();
              reader.onload = () => {
                const name = file.name.replace(/\.(ttf|otf|woff2?)$/i, '').replace(/[-_]/g, ' ');
                setInvitationSettings((current) => ({ ...current, fonts: [...current.fonts.filter((font) => font.name !== name), { name, data: String(reader.result) }] }));
                setInvitationSaved(false);
              };
              reader.readAsDataURL(file);
            }} /></label>
            <div className="invitation-settings-list">{invitationSettings.fonts.map((font, index) => <div key={`${font.name}-${index}`}><span>{font.name}</span><button type="button" onClick={() => {
              setInvitationSettings((current) => ({ ...current, fonts: current.fonts.filter((_, itemIndex) => itemIndex !== index) }));
              setInvitationSaved(false);
            }} aria-label={`Elimina font ${font.name}`}><Trash2 size={14} /></button></div>)}</div>
          </section>
          <section className="invitation-background-folder invitation-file-manager">
            <button className="invitation-folder-toggle" type="button" onClick={() => setBackgroundFolderOpen((value) => !value)}><FileImage size={19} /><span><strong>Archivio sfondi</strong><small>{archivedBackgrounds.length} file</small></span><i>{backgroundFolderOpen ? 'Chiudi' : 'Apri cartella'}</i></button>
            {backgroundFolderOpen && <div className="invitation-folder-content">
            <div className="file-manager-breadcrumb"><span>Editor Inviti</span><b>›</b><strong>Archivio sfondi</strong></div>
            <div className="file-manager-upload-row"><label>Tag sfondo<input value={backgroundTag} onChange={(event) => setBackgroundTag(event.target.value)} placeholder="Es. principesse, jungle, compleanno" /></label>
            <label className={`invitation-font-upload${!backgroundTag.trim() || backgroundUploading ? ' disabled' : ''}`}>{backgroundUploading ? 'Caricamento…' : 'Carica sfondi'}<input type="file" accept="image/*" multiple disabled={!backgroundTag.trim() || backgroundUploading} onChange={(event) => {
              const files = [...(event.target.files || [])];
              event.target.value = '';
              if (!files.length) return;
              const tags = backgroundTag.split(',').map((tag) => tag.trim().toLocaleLowerCase('it')).filter(Boolean);
              setBackgroundUploading(true);
              Promise.allSettled(files.map(async (file) => ({
                id: randomUUID(),
                name: file.name,
                tags,
                data: await imageFileToDataUrl(file),
                createdAt: new Date().toISOString(),
              }))).then(async (results) => {
                const backgrounds = results.filter((result) => result.status === 'fulfilled').map((result) => result.value);
                const failed = results.filter((result) => result.status === 'rejected');
                if (backgrounds.length) {
                  try {
                    await addArchivedBackgrounds(backgrounds);
                    setArchivedBackgrounds(await readArchivedBackgrounds());
                    setBackgroundTag('');
                  } catch {
                    window.alert('Salvataggio nell’archivio non riuscito. Riprova.');
                  }
                }
                if (failed.length) window.alert(`${failed.length} file non caricati:\n${failed.map((result) => result.reason?.message || 'Errore sconosciuto').join('\n')}`);
                setBackgroundUploading(false);
              });
            }} /></label></div>
            {!backgroundTag.trim() && <small className="invitation-tag-required">Inserisci almeno un tag per abilitare il caricamento.</small>}
            <div className="invitation-background-browser-toolbar">
              <input value={backgroundArchiveSearch} onChange={(event) => { setBackgroundArchiveSearch(event.target.value); setBackgroundPage(1); }} placeholder="Cerca nome o tag..." aria-label="Cerca archivio sfondi" />
              <select value={backgroundTagFilter} onChange={(event) => { setBackgroundTagFilter(event.target.value); setBackgroundPage(1); }} aria-label="Filtra per tag"><option value="">Tutti i tag</option>{backgroundTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}</select>
              <select value={backgroundSort} onChange={(event) => setBackgroundSort(event.target.value)} aria-label="Ordina sfondi"><option value="newest">Più recenti</option><option value="name">Nome A–Z</option></select>
              <button type="button" className="secondary-button danger" disabled={!selectedBackgrounds.length} onClick={() => {
                if (!window.confirm(`Eliminare ${selectedBackgrounds.length} sfondi selezionati?`)) return;
                removeArchivedBackgrounds(selectedBackgrounds)
                  .then(() => {
                    setArchivedBackgrounds((current) => current.filter((item) => !selectedBackgrounds.includes(item.id)));
                    setSelectedBackgrounds([]);
                  })
                  .catch(() => window.alert('Eliminazione non riuscita. Riprova.'));
              }}>Elimina {selectedBackgrounds.length || ''}</button>
            </div>
            <div className="invitation-background-archive">{visibleArchiveBackgrounds.map((background) => <article key={background.id} className={selectedBackgrounds.includes(background.id) ? 'selected' : ''}><input className="invitation-background-select" type="checkbox" checked={selectedBackgrounds.includes(background.id)} onChange={(event) => setSelectedBackgrounds((current) => event.target.checked ? [...current, background.id] : current.filter((id) => id !== background.id))} aria-label={`Seleziona ${background.name}`} /><button type="button" className="invitation-background-preview" onClick={() => window.open(background.data, '_blank')} aria-label={`Apri ${background.name}`}><img loading="lazy" src={background.data} alt={background.name} /></button><div><strong>{background.name}</strong><small>{background.tags?.join(', ') || 'Senza tag'}</small></div><button type="button" onClick={() => {
              removeArchivedBackgrounds([background.id])
                .then(() => setArchivedBackgrounds((current) => current.filter((item) => item.id !== background.id)))
                .catch(() => window.alert('Eliminazione non riuscita. Riprova.'));
            }} aria-label={`Elimina sfondo ${background.name}`}><Trash2 size={14} /></button></article>)}</div>
            <div className="invitation-background-pagination"><span>{archiveBackgrounds.length} risultati · pagina {Math.min(backgroundPage, backgroundPages)} di {backgroundPages}</span><button type="button" disabled={backgroundPage <= 1} onClick={() => setBackgroundPage((value) => Math.max(1, value - 1))}>Precedente</button><button type="button" disabled={backgroundPage >= backgroundPages} onClick={() => setBackgroundPage((value) => Math.min(backgroundPages, value + 1))}>Successiva</button></div>
            </div>}
          </section>
        </div>
        <div className="settings-save-bar"><span className={invitationSaved ? 'saved' : ''}>{invitationSaved ? 'Configurazione Editor Inviti salvata' : 'Gli sfondi si salvano da soli; frasi e font con questo pulsante.'}</span><button className="primary-button" type="button" onClick={() => {
          try {
            localStorage.setItem('partyhouse-invitation-settings', JSON.stringify({ ...invitationSettings, backgrounds: [] }));
            setInvitationSaved(true);
          } catch {
            window.alert('Spazio insufficiente per salvare i font. Riduci o elimina un file.');
          }
        }}><Save size={17} /> Salva Editor Inviti</button></div>
      </section>}
      {activeTab === 'inventory' && <section className="settings-card inventory-settings-card">
        <div className="settings-section-title"><div><span><Boxes size={21} /></span><div><p className="eyebrow">MAGAZZINO</p><h2>Inventario iniziale</h2></div></div></div>
        <form onSubmit={(event) => {
          event.preventDefault();
          const normalized = Object.fromEntries(Object.entries(inventoryOpenings).map(([productId, value]) => [productId, {
            quantity: Number(value?.quantity || 0),
            date: value?.date || '',
          }]));
          let movements = [];
          try { movements = JSON.parse(localStorage.getItem('warehouse-movements') ?? '[]'); } catch { movements = []; }
          const retained = Array.isArray(movements) ? movements.filter((movement) => movement.source !== 'opening-stock') : [];
          const openingMovements = Object.entries(normalized)
            .filter(([, value]) => value.quantity > 0 && value.date)
            .map(([productId, value]) => ({
              id: `opening-stock-${productId}`,
              source: 'opening-stock',
              productId,
              type: 'load',
              quantity: value.quantity,
              date: value.date,
              notes: 'Giacenza iniziale inventario',
              createdAt: new Date().toISOString(),
            }));
          localStorage.setItem('warehouse-opening-stock', JSON.stringify(normalized));
          localStorage.setItem('warehouse-movements', JSON.stringify([...retained, ...openingMovements]));
          setInventoryOpenings(normalized);
          setInventorySaved(true);
        }}>
          <div className="inventory-opening-list">
            {products.map((product) => <div className="inventory-opening-row" key={product.id}><div><strong>{product.code}</strong><span>{product.description}</span></div><label>Giacenza iniziale<input type="number" min="0" step="0.001" value={inventoryOpenings[product.id]?.quantity ?? ''} onChange={(event) => { setInventoryOpenings({ ...inventoryOpenings, [product.id]: { ...inventoryOpenings[product.id], quantity: event.target.value } }); setInventorySaved(false); }} /></label><label>Data iniziale<input type="date" value={inventoryOpenings[product.id]?.date ?? ''} onChange={(event) => { setInventoryOpenings({ ...inventoryOpenings, [product.id]: { ...inventoryOpenings[product.id], date: event.target.value } }); setInventorySaved(false); }} /></label></div>)}
          </div>
          {!products.length && <div className="clients-empty"><div><Boxes size={25} /></div><strong>Nessun prodotto in magazzino</strong><p>Crea prima i prodotti nella sezione Magazzino.</p></div>}
          <div className="settings-save-bar"><span className={inventorySaved ? 'saved' : ''}>{inventorySaved ? 'Inventario iniziale sincronizzato' : 'Il salvataggio aggiorna senza duplicare la giacenza del magazzino.'}</span><button className="primary-button" type="submit"><Save size={17} /> Salva inventario</button></div>
        </form>
      </section>}
    </div>
  );
}

export default Settings;
import { randomUUID } from '../../uuid';
