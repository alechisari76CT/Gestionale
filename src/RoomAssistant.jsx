import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, ChevronRight, Clock3, DoorOpen, LogOut, Minus, Package, Plus, RefreshCw, Save, Search, Users, Warehouse, X } from 'lucide-react';
import { api } from './api';
import { useAuth } from './auth';

function UnloadModal({ event, products, onClose, onSaved }) {
  const draftKey = `assistant-unload-draft-${event.id}`;
  const [search, setSearch] = useState('');
  const [loads, setLoads] = useState(() => {
    try {
      const local = JSON.parse(sessionStorage.getItem(draftKey) || '[]');
      if (Array.isArray(local) && local.length) return local;
    } catch {}
    return (event.warehouseLoads || []).map((load) => ({ ...load }));
  });
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState(event.warehouseDraftSavedAt || '');
  const [message, setMessage] = useState('');
  const visibleProducts = useMemo(() => products.filter((product) =>
    `${product.code} ${product.name}`.toLocaleLowerCase('it').includes(search.toLocaleLowerCase('it'))),
  [products, search]);
  const quantityFor = (productId) => Number(loads.find((load) => load.productId === productId)?.quantity || 0);

  useEffect(() => {
    sessionStorage.setItem(draftKey, JSON.stringify(loads));
  }, [loads, draftKey]);

  const changeQuantity = (product, delta) => {
    if (event.warehouseUnloadConfirmed) return;
    const current = quantityFor(product.id);
    const step = Number(product.unloadStep || 1);
    const next = Number(Math.max(0, Math.min(Number(product.stock || 0), current + delta * step)).toFixed(2));
    if (next > Number(product.stock || 0)) return;
    setError('');
    setMessage('');
    setLoads((items) => {
      const retained = items.filter((load) => load.productId !== product.id);
      if (!next) return retained;
      const previous = items.find((load) => load.productId === product.id);
      return [...retained, {
        id: previous?.id || randomUUID(),
        productId: product.id,
        code: product.code,
        description: product.name,
        quantity: next,
      }];
    });
  };

  const saveDraft = async () => {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const result = await api(`/api/assistant/events/${encodeURIComponent(event.id)}/unload-draft`, {
        method: 'PUT',
        body: JSON.stringify({ loads }),
      });
      setSavedAt(result.savedAt);
      setMessage('Bozza salvata. Puoi continuare senza perdere i dati.');
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const closeEvent = async () => {
    if (!loads.length) {
      setError('Aggiungi almeno un articolo prima di chiudere l’evento.');
      return;
    }
    if (!window.confirm('Chiudere l’evento? Le quantità verranno scaricate definitivamente dal magazzino e i costi attribuiti alla festa.')) return;
    setClosing(true);
    setError('');
    try {
      const result = await api(`/api/assistant/events/${encodeURIComponent(event.id)}/unload`, {
        method: 'PUT',
        body: JSON.stringify({ loads }),
      });
      sessionStorage.removeItem(draftKey);
      onSaved(result);
    } catch (closeError) {
      setError(closeError.message);
    } finally {
      setClosing(false);
    }
  };

  return <div className="modal-backdrop room-assistant-modal-backdrop" role="presentation">
    <section className="room-assistant-unload-modal" role="dialog" aria-modal="true" aria-labelledby="assistant-unload-title">
      <header>
        <div><p className="eyebrow">SCARICO MAGAZZINO</p><h2 id="assistant-unload-title">{event.name}</h2><span>{event.start} · Sala {event.room}</span></div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={20} /></button>
      </header>
      <div className="room-assistant-modal-body">
        <div className="room-assistant-product-toolbar">
          <div className="warehouse-search prominent"><Search size={18} /><input value={search} onChange={(input) => setSearch(input.target.value)} placeholder="Cerca articolo..." aria-label="Cerca articolo" /></div>
          <span>{loads.reduce((sum, load) => sum + Number(load.quantity || 0), 0)} articoli selezionati</span>
        </div>
        <div className="room-assistant-product-grid">
          {visibleProducts.map((product) => {
            const quantity = quantityFor(product.id);
            return <article className={quantity ? 'selected' : ''} key={product.id}>
              <div className="room-assistant-product-photo">
                {product.image?.data
                  ? <img src={product.image.data} alt={product.name} />
                  : <Package size={38} />}
                {quantity > 0 && <strong className="room-assistant-photo-quantity">{quantity}</strong>}
                <span className="room-assistant-stock">{Number(product.stock || 0)}<small>{product.unit || 'pz'} disponibili</small></span>
              </div>
              <div className="room-assistant-product-name"><strong>{product.name}</strong><small>{product.code}</small></div>
              <div className="room-assistant-quantity-controls">
                <button type="button" className="minus" disabled={!quantity || event.warehouseUnloadConfirmed} onClick={() => changeQuantity(product, -1)} aria-label={`Diminuisci ${product.name} di ${product.unloadStep || 1}`}><Minus size={28} /></button>
                <span aria-label={`Quantità scarico ${product.name}`}>{quantity}</span>
                <button type="button" className="plus" disabled={event.warehouseUnloadConfirmed || quantity >= Number(product.stock || 0)} onClick={() => changeQuantity(product, 1)} aria-label={`Aumenta ${product.name} di ${product.unloadStep || 1}`}><Plus size={28} /></button>
              </div>
              {product.portioned && <small className="room-assistant-portion-step">Porzioni da {product.unloadStep} {product.unit || 'pz'}</small>}
            </article>;
          })}
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        {message && <div className="room-assistant-saved-message" role="status"><Save size={15} /> {message}</div>}
      </div>
      <footer>
        <div><span>{savedAt ? `Ultima bozza: ${new Date(savedAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}` : 'Bozza locale protetta automaticamente'}</span><strong>{loads.reduce((sum, load) => sum + Number(load.quantity || 0), 0)} articoli</strong></div>
        <button type="button" className="secondary-button" disabled={saving || closing || event.warehouseUnloadConfirmed} onClick={saveDraft}><Save size={16} /> {saving ? 'Salvataggio...' : 'Salva bozza'}</button>
        <button type="button" className="primary-button room-assistant-close-event" disabled={closing || event.warehouseUnloadConfirmed} onClick={closeEvent}><Check size={17} /> {closing ? 'Chiusura...' : 'CHIUSURA EVENTO'}</button>
      </footer>
    </section>
  </div>;
}

export default function RoomAssistant() {
  const { profile, signOut } = useAuth();
  const [data, setData] = useState({ date: '', events: [], products: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setData(await api('/api/assistant/events/today'));
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);

  const dateLabel = data.date
    ? new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${data.date}T12:00:00`))
    : 'Feste del giorno';

  return <div className="room-assistant-page">
    <header className="room-assistant-header">
      <div className="room-assistant-brand"><img src="/partyhouse-eventi-logo.png" alt="PartyHouse Eventi" /><span><strong>ASSISTENTE SALA</strong><small>{profile?.display_name}</small></span></div>
      <button type="button" className="secondary-button" onClick={signOut}><LogOut size={16} /> Esci</button>
    </header>
    <main>
      <section className="room-assistant-hero">
        <div className="section-hero-icon"><Warehouse size={30} /></div>
        <div><p className="eyebrow">SCARICO MAGAZZINO</p><h1>Feste di oggi</h1><p>{dateLabel}</p></div>
        <button type="button" className="secondary-button" onClick={load} disabled={loading}><RefreshCw size={16} /> Aggiorna</button>
      </section>
      {error && <div className="form-error" role="alert">{error}</div>}
      <section className="room-assistant-events">
        <div className="room-assistant-events-heading"><span><CalendarDays size={18} /> Programma giornaliero</span><strong>{data.events.length} {data.events.length === 1 ? 'festa' : 'feste'}</strong></div>
        {loading && <div className="room-assistant-empty"><RefreshCw size={28} /><strong>Caricamento feste...</strong></div>}
        {!loading && !data.events.length && <div className="room-assistant-empty"><CalendarDays size={30} /><strong>Nessuna festa prevista oggi</strong><span>Non ci sono scarichi da registrare.</span></div>}
        {data.events.map((event) => <button
          type="button"
          className={event.warehouseUnloadConfirmed ? 'confirmed' : ''}
          key={event.id}
          onClick={() => setSelected(event)}
        >
          <span className="room-assistant-time"><Clock3 size={17} /><strong>{event.start}</strong>{event.startEnd && <small>{event.startEnd}</small>}</span>
          <span className="room-assistant-event-main">
            <strong>{event.name}</strong>
            <small>{event.packageName || 'Evento'}</small>
            <span><DoorOpen size={14} /> Sala {event.room} <Users size={14} /> {event.guests} invitati</span>
          </span>
          <span className={`room-assistant-status ${event.warehouseUnloadConfirmed ? 'done' : ''}`}>
            {event.warehouseUnloadConfirmed ? <><Check size={15} /> Scarico confermato</> : 'Apri scarico'}
          </span>
          <ChevronRight size={20} />
        </button>)}
      </section>
    </main>
    {selected && <UnloadModal
      event={selected}
      products={data.products}
      onClose={() => setSelected(null)}
      onSaved={() => {
        setSelected(null);
        load();
      }}
    />}
  </div>;
}
import { randomUUID } from './uuid';
