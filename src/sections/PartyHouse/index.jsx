import { useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarCheck,
  ChevronLeft,
  Edit3,
  Mail,
  MapPin,
  Package,
  Paperclip,
  ReceiptText,
  TrendingUp,
  PartyPopper,
  Phone,
  Printer,
  Plus,
  Search,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import EventCalendar, { AnimationPrintModal, BookingModal, EventPrintModal, OrdersPrintModal, ReceptionPrintModal } from './EventCalendar';
import InvitationEditor from './InvitationEditor';
import { countEventsByClient, prepareClientDeletion } from '../../clientEventLinks';
import { synchronizeEventWarehouse } from '../../eventWarehouse';
import { EVENT_BOOKINGS_KEY, eventBookingType, getLocalDateKey, millisecondsUntilNextLocalMidnight, readEventBookings, readEventSettings } from '../../eventConfig';
import { readInvitationDocuments } from '../../invitationArchive';
import { randomUUID } from '../../uuid';

const emptyClient = {
  surname: '',
  name: '',
  phone1: '',
  phone2: '',
  address: '',
  city: '',
  province: '',
  postalCode: '',
  taxCode: '',
  vatNumber: '',
  email: '',
  attachment: null,
};

const tabs = [
  { id: 'clients', label: 'Clienti', icon: Users },
  { id: 'listino', label: 'Listino', icon: ReceiptText },
  { id: 'calendar', label: 'Calendario Eventi', icon: CalendarDays },
  { id: 'events', label: 'Eventi', icon: CalendarCheck },
  { id: 'archive', label: 'Archivio', icon: CalendarCheck },
  { id: 'performance', label: 'Andamento', icon: TrendingUp },
  { id: 'packages', label: 'Pacchetti', icon: Package },
];

export function ClientModal({ client, onClose, onSave }) {
  const [form, setForm] = useState(client ? { ...emptyClient, ...client } : emptyClient);
  const editing = Boolean(client);

  const update = (event) => {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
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
    reader.onload = () => setForm((current) => ({
      ...current,
      attachment: { name: file.name, type: file.type, data: String(reader.result) },
    }));
    reader.readAsDataURL(file);
  };

  const submit = (event) => {
    event.preventDefault();
    const fiscal = String(form.taxCode || '').replace(/\s/g, '').toUpperCase();
    const vat = String(form.vatNumber || '').replace(/\s/g, '');
    const postalCode = String(form.postalCode || '').trim();
    const province = String(form.province || '').trim().toUpperCase();
    const fiscalPattern = /^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/;
    const vatPattern = /^\d{11}$/;
    if (fiscal && !fiscalPattern.test(fiscal)) {
      window.alert('Codice fiscale non valido: inserisci 16 caratteri nel formato corretto.');
      return;
    }

    if (vat && !vatPattern.test(vat)) {
      window.alert('Partita IVA non valida: inserisci 11 cifre.');
      return;
    }
    if (postalCode && !/^\d{5}$/.test(postalCode)) {
      window.alert('CAP non valido: inserisci 5 cifre.');
      return;
    }
    if (province && !/^[A-Z]{2}$/.test(province)) {
      window.alert('Provincia non valida: inserisci 2 lettere, ad esempio CT.');
      return;
    }
    onSave({ ...form, taxCode: fiscal, vatNumber: vat, postalCode, province });
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="client-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="client-modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-heading">
          <div>
            <p className="eyebrow">ANAGRAFICA CLIENTI</p>
            <h2 id="client-modal-title">{editing ? 'Modifica cliente' : 'Nuovo cliente'}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button>
        </div>

        <form onSubmit={submit}>
          <div className="form-grid">
            <label>
              Cognome *
              <input name="surname" value={form.surname} onChange={update} placeholder="Rossi" required autoFocus />
            </label>
            <label>
              Nome *
              <input name="name" value={form.name} onChange={update} placeholder="Mario" required />
            </label>
            <label>
              Telefono 1 *
              <input name="phone1" type="tel" value={form.phone1} onChange={update} placeholder="+39 333 1234567" required />
            </label>
            <label>
              Telefono 2
              <input name="phone2" type="tel" value={form.phone2} onChange={update} placeholder="+39 ..." />
            </label>
            <label className="full-width">
              Codice fiscale / Partita IVA
              <div className="tax-fields">
                <input name="taxCode" value={form.taxCode} onChange={update} placeholder="Codice fiscale" maxLength="16" />
                <input name="vatNumber" value={form.vatNumber} onChange={update} placeholder="Partita IVA" maxLength="11" inputMode="numeric" />
              </div>
            </label>
            <label className="full-width">
              Indirizzo
              <input name="address" value={form.address} onChange={update} placeholder="Via, numero civico, città" />
            </label>
            <label>Località<input name="city" value={form.city} onChange={update} placeholder="Catania" /></label>
            <label>Provincia<input name="province" value={form.province} onChange={update} placeholder="CT" maxLength="2" /></label>
            <label>CAP<input name="postalCode" value={form.postalCode} onChange={update} placeholder="95100" maxLength="5" inputMode="numeric" /></label>
            <label className="full-width">
              Email
              <input name="email" type="email" value={form.email} onChange={update} placeholder="cliente@email.it" />
            </label>
            <label className="full-width">
              Allegato cliente
              <input type="file" accept="application/pdf,image/*" onChange={chooseAttachment} />
              <small>PDF o immagine, massimo 1,5 MB.</small>
            </label>
            {form.attachment && <div className="client-selected-attachment full-width"><Paperclip size={14} /><span>{form.attachment.name}</span><button type="button" onClick={() => setForm((current) => ({ ...current, attachment: null }))}>Rimuovi</button></div>}
          </div>
          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={onClose}>Annulla</button>
            <button className="primary-button" type="submit">{editing ? 'Salva modifiche' : 'Aggiungi cliente'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ClientPrintModal({ client, onClose }) {
  const address = [client.address, client.city, client.province, client.postalCode].filter(Boolean).join(', ');
  return (
    <div className="modal-backdrop no-print-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="client-print-sheet" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
        <div className="print-actions no-print"><button className="secondary-button" onClick={onClose}>Chiudi</button><button className="primary-button" onClick={() => window.print()}><Printer size={16} /> Stampa / Salva PDF</button></div>
        <div className="print-brand"><div className="brand-mark">G</div><div><strong>GESTIONALE</strong><span>Scheda anagrafica cliente</span></div></div>
        <h2>{client.surname} {client.name}</h2>
        <div className="client-print-grid">
          <div><span>Cognome</span><strong>{client.surname || '—'}</strong></div>
          <div><span>Nome</span><strong>{client.name || '—'}</strong></div>
          <div><span>Telefono 1</span><strong>{client.phone1 || '—'}</strong></div>
          <div><span>Telefono 2</span><strong>{client.phone2 || '—'}</strong></div>
          <div><span>Email</span><strong>{client.email || '—'}</strong></div>
          <div><span>Codice fiscale</span><strong>{client.taxCode || '—'}</strong></div>
          <div><span>Partita IVA</span><strong>{client.vatNumber || '—'}</strong></div>
          <div className="full"><span>Indirizzo completo</span><strong>{address || '—'}</strong></div>
        </div>
        <footer>Documento generato da Gestionale · {new Date().toLocaleDateString('it-IT')}</footer>
      </section>
    </div>
  );
}

function ClientDetailModal({ client, onClose, onEdit, onPrint }) {
  const [clientDocuments, setClientDocuments] = useState([]);
  useEffect(() => {
    let active = true;
    readInvitationDocuments().then((docs) => {
      if (active) setClientDocuments(docs.filter((doc) => doc.clientId && doc.clientId === client.id));
    });
    return () => { active = false; };
  }, [client.id]);
  const fields = [
    ['Cognome', client.surname],
    ['Nome', client.name],
    ['Telefono 1', client.phone1],
    ['Telefono 2', client.phone2],
    ['Codice fiscale', client.taxCode],
    ['Partita IVA', client.vatNumber],
    ['Indirizzo', client.address],
    ['Località', client.city],
    ['Provincia', client.province],
    ['CAP', client.postalCode],
    ['Email', client.email],
  ];
  const openAttachment = () => {
    if (!client.attachment?.data) return;
    openDataDocument(client.attachment);
  };
  const openDataDocument = (doc) => {
    if (!doc?.data) return;
    const byteString = atob(doc.data.split(',')[1] || '');
    const bytes = new Uint8Array(byteString.length);
    for (let index = 0; index < byteString.length; index += 1) bytes[index] = byteString.charCodeAt(index);
    const blob = new Blob([bytes], { type: doc.type || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const opened = window.open(url, '_blank');
    if (opened) opened.opener = null;
    else window.alert('Il browser ha bloccato l’apertura. Consenti i popup per aprire l’allegato.');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="client-detail-modal" role="dialog" aria-modal="true" aria-labelledby="client-detail-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div><p className="eyebrow">SCHEDA CLIENTE</p><h2 id="client-detail-title">{client.surname} {client.name}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button>
        </div>
        <div className="client-detail-layout">
          <div className="client-detail-data">
            {fields.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value || '—'}</strong></div>)}
          </div>
          <aside className="client-detail-attachment">
            <div className="client-detail-attachment-heading"><div><span>ALLEGATO</span><strong>{client.attachment ? client.attachment.name : 'Nessun allegato'}</strong></div>{client.attachment && <button type="button" onClick={openAttachment}>Apri</button>}</div>
            {client.attachment ? (
              client.attachment.type?.startsWith('image/')
                ? <img src={client.attachment.data} alt={`Allegato di ${client.name} ${client.surname}`} />
                : <iframe title={`Allegato ${client.attachment.name}`} src={client.attachment.data} />
            ) : <div className="client-attachment-empty"><Paperclip size={28} /><span>Aggiungi un allegato dalla modifica cliente.</span></div>}
            <div className="client-documents">
              <span>DOCUMENTI ARCHIVIATI</span>
              {clientDocuments.length
                ? clientDocuments.map((doc) => <button key={doc.id} type="button" onClick={() => openDataDocument(doc)} title={`Apri ${doc.name}`}><Paperclip size={13} /> <strong>{doc.name}</strong><small>{new Date(doc.updatedAt).toLocaleDateString('it-IT')}</small></button>)
                : <p>Nessun invito archiviato.</p>}
            </div>
          </aside>
        </div>
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onPrint}><Printer size={16} /> Stampa scheda</button>
          <button className="primary-button" type="button" onClick={onEdit}><Edit3 size={16} /> Modifica cliente</button>
        </div>
      </section>
    </div>
  );
}

function Clients() {
  const readClientEventLinks = () => {
    try {
      return {
        counts: countEventsByClient(localStorage.getItem(EVENT_BOOKINGS_KEY)),
        error: null,
      };
    } catch (error) {
      return {
        counts: new Map(),
        error: error instanceof Error ? error.message : 'Verifica eventi non disponibile.',
      };
    }
  };
  const [clients, setClients] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-clients') ?? '[]');
    } catch {
      return [];
    }
  });
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState(null);
  const [printingClient, setPrintingClient] = useState(null);
  const [viewingClient, setViewingClient] = useState(null);
  const [showClientList, setShowClientList] = useState(() => localStorage.getItem('partyhouse-show-client-list') !== 'false');
  const [clientEventLinks, setClientEventLinks] = useState(readClientEventLinks);

  useEffect(() => {
    try {
      localStorage.setItem('partyhouse-clients', JSON.stringify(clients));
    } catch {
      window.alert('Impossibile salvare i dati cliente: spazio di archiviazione esaurito. Riduci o rimuovi l’allegato.');
    }
  }, [clients]);
  useEffect(() => {
    const refresh = () => setClientEventLinks(readClientEventLinks());
    const handleStorage = (event) => {
      if (!event.key || event.key === EVENT_BOOKINGS_KEY) refresh();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const filteredClients = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return clients;
    return clients.filter((client) =>
      Object.values(client).some((value) => String(value).toLowerCase().includes(term)),
    );
  }, [clients, search]);
  const whatsappNumber = (phone) => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) return digits.slice(2);
    return digits;
  };

  const saveClient = (client) => {
    if (editingClient) {
      setClients((current) => current.map((item) => (
        item.id === editingClient.id ? { ...client, id: item.id } : item
      )));
    } else {
      setClients((current) => [...current, { ...client, id: randomUUID() }]);
    }
    setModalOpen(false);
    setEditingClient(null);
  };

  const editClient = (client) => {
    setViewingClient(null);
    setEditingClient(client);
    setModalOpen(true);
  };

  const deleteClient = (client) => {
    const inspectDeletion = () => prepareClientDeletion({
      clientsRaw: localStorage.getItem('partyhouse-clients'),
      eventsRaw: localStorage.getItem(EVENT_BOOKINGS_KEY),
      clientId: client.id,
    });

    let deletion;
    try {
      deletion = inspectDeletion();
    } catch (error) {
      setClientEventLinks(readClientEventLinks());
      window.alert(`Impossibile verificare gli eventi collegati al cliente. ${error instanceof Error ? error.message : ''}`.trim());
      return;
    }

    if (!deletion.clientFound) {
      setClients(deletion.clients);
      window.alert('Il cliente non è più presente. L’elenco è stato aggiornato.');
      return;
    }
    if (!deletion.allowed) {
      setClientEventLinks(readClientEventLinks());
      window.alert(`Impossibile eliminare ${client.name} ${client.surname}: sono presenti ${deletion.linkedEventCount} ${deletion.linkedEventCount === 1 ? 'evento collegato' : 'eventi collegati'}.`);
      return;
    }
    if (!window.confirm(`Eliminare ${client.name} ${client.surname}?`)) return;

    try {
      deletion = inspectDeletion();
    } catch (error) {
      setClientEventLinks(readClientEventLinks());
      window.alert(`Impossibile verificare gli eventi collegati al cliente. ${error instanceof Error ? error.message : ''}`.trim());
      return;
    }
    if (!deletion.clientFound) {
      setClients(deletion.clients);
      window.alert('Il cliente non è più presente. L’elenco è stato aggiornato.');
      return;
    }
    if (!deletion.allowed) {
      setClientEventLinks(readClientEventLinks());
      window.alert(`Eliminazione annullata: nel frattempo sono stati collegati ${deletion.linkedEventCount} ${deletion.linkedEventCount === 1 ? 'evento' : 'eventi'} al cliente.`);
      return;
    }
    setClients(deletion.clients);
  };

  return (
    <section className="clients-folder">
      <div className="folder-toolbar">
        <div className="folder-title">
          <span><Users size={21} /></span>
          <div><h2>Cartella Clienti</h2><p>{clients.length} {clients.length === 1 ? 'cliente registrato' : 'clienti registrati'}</p></div>
        </div>
        <button className="primary-button" onClick={() => { setEditingClient(null); setModalOpen(true); }}>
          <Plus size={18} /> Nuovo cliente
        </button>
      </div>

      <div className="supplier-list-toggle"><span>Elenco clienti</span><button type="button" className={showClientList ? 'active' : ''} onClick={() => { setShowClientList(true); localStorage.setItem('partyhouse-show-client-list', 'true'); }}>Mostra</button><button type="button" className={!showClientList ? 'active' : ''} onClick={() => { setShowClientList(false); localStorage.setItem('partyhouse-show-client-list', 'false'); }}>Nascondi</button></div>
      <div className="table-toolbar">
        <div className="search-field">
          <Search size={17} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca cliente..." aria-label="Cerca cliente" />
          {search && <button onClick={() => setSearch('')} aria-label="Cancella ricerca"><X size={14} /></button>}
        </div>
      </div>

      {showClientList && <div className="clients-table-wrap">
        <table className="clients-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>Telefono 1</th>
              <th>Telefono 2</th>
              <th>Indirizzo</th>
              <th>Email</th>
              <th>Allegati</th>
              <th>Eventi collegati</th>
              <th><span className="sr-only">Azioni</span></th>
            </tr>
          </thead>
          <tbody>
            {filteredClients.map((client) => {
              const linkedEventCount = clientEventLinks.counts.get(client.id) || 0;
              const deletionBlocked = linkedEventCount > 0 || Boolean(clientEventLinks.error);
              const deletionDescription = clientEventLinks.error
                ? clientEventLinks.error
                : linkedEventCount > 0
                  ? `${linkedEventCount} ${linkedEventCount === 1 ? 'evento collegato' : 'eventi collegati'}`
                  : 'Nessun evento collegato';
              return <tr key={client.id}>
                <td>
                  <button type="button" className="client-name client-name-link" onClick={() => setViewingClient(client)}>
                    <span><UserRound size={16} /></span>
                    <strong>{client.surname} {client.name}</strong>
                  </button>
                </td>
                <td>{whatsappNumber(client.phone1) ? <a className="cell-with-icon client-contact-link" href={`https://wa.me/${whatsappNumber(client.phone1)}`} target="_blank" rel="noreferrer"><Phone size={13} />{client.phone1}</a> : <span className="muted">—</span>}</td>
                <td>{whatsappNumber(client.phone2) ? <a className="client-contact-link" href={`https://wa.me/${whatsappNumber(client.phone2)}`} target="_blank" rel="noreferrer">{client.phone2}</a> : <span className="muted">—</span>}</td>
                <td><span className="cell-with-icon">{(client.address || client.city) && <MapPin size={13} />}{[client.address, client.city, client.province, client.postalCode].filter(Boolean).join(', ') || <span className="muted">—</span>}</span></td>
                <td>{client.email ? <a className="cell-with-icon client-contact-link" href={`mailto:${client.email}`}><Mail size={13} />{client.email}</a> : <span className="muted">—</span>}</td>
                <td><span className={`client-attachment-status ${client.attachment ? 'present' : 'absent'}`}>{client.attachment ? 'SI' : 'NO'}</span></td>
                <td><strong title={clientEventLinks.error || deletionDescription}>{clientEventLinks.error ? '—' : linkedEventCount}</strong></td>
                <td>
                  <div className="row-actions">
                    <button onClick={(event) => { event.stopPropagation(); setPrintingClient(client); }} aria-label={`Stampa scheda ${client.name} ${client.surname}`}><Printer size={15} /></button>
                    <button onClick={(event) => { event.stopPropagation(); editClient(client); }} aria-label={`Modifica ${client.name} ${client.surname}`}><Edit3 size={15} /></button>
                    <button className="danger" disabled={deletionBlocked} onClick={(event) => { event.stopPropagation(); deleteClient(client); }} title={deletionDescription} aria-label={deletionBlocked ? `Eliminazione bloccata per ${client.name} ${client.surname}: ${deletionDescription}` : `Elimina ${client.name} ${client.surname}`}><Trash2 size={15} /></button>
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>

        {filteredClients.length === 0 && (
          <div className="clients-empty">
            <div><Users size={26} /></div>
            <strong>{clients.length ? 'Nessun cliente trovato' : 'La cartella Clienti è vuota'}</strong>
            <p>{clients.length ? 'Prova a cambiare il testo della ricerca.' : 'Aggiungi il primo cliente con tutti i suoi recapiti.'}</p>
            {!clients.length && <button className="secondary-button" onClick={() => { setEditingClient(null); setModalOpen(true); }}><Plus size={16} /> Aggiungi cliente</button>}
          </div>
        )}
      </div>}

      {modalOpen && (
        <ClientModal
          client={editingClient}
          onClose={() => { setModalOpen(false); setEditingClient(null); }}
          onSave={saveClient}
        />
      )}
      {printingClient && <ClientPrintModal client={printingClient} onClose={() => setPrintingClient(null)} />}
      {viewingClient && <ClientDetailModal client={viewingClient} onClose={() => setViewingClient(null)} onEdit={() => editClient(viewingClient)} onPrint={() => { setViewingClient(null); setPrintingClient(viewingClient); }} />}
    </section>
  );
}

const emptyListItem = { article: '', category: '', description: '', unit: 'pz', price: '', cost: '', notes: '', nonRepeatable: false, customizable: false };
const money = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(value || 0);

function ListItemModal({ item, categories = [], onClose, onSave }) {
  const [form, setForm] = useState(item ?? emptyListItem);
  const update = (event) => setForm({ ...form, [event.target.name]: event.target.value });

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="client-modal" role="dialog" aria-modal="true" aria-labelledby="listino-modal-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading">
          <div><p className="eyebrow">ARTICOLI PREZZATI</p><h2 id="listino-modal-title">{item ? 'Modifica articolo' : 'Nuovo articolo'}</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button>
        </div>
        <form onSubmit={(event) => {
          event.preventDefault();
          onSave({ ...form, price: Number(form.price), cost: Number(form.cost || 0) });
        }}>
          <div className="form-grid">
            <label>Articolo *<input name="article" value={form.article} onChange={update} placeholder="Animazione base" required autoFocus /></label>
            <label>Categoria *<input name="category" list="partyhouse-categories" value={form.category} onChange={update} placeholder="Es. Gadget" required /><datalist id="partyhouse-categories">{categories.map((category) => <option key={category} value={category} />)}</datalist></label>
            <label>Unità di misura *<input name="unit" value={form.unit} onChange={update} placeholder="pz" required /></label>
            <label className="full-width">Descrizione<input name="description" value={form.description} onChange={update} placeholder="Descrizione dell’articolo" /></label>
            <label>Prezzo (€) *<input name="price" type="number" min="0" step="0.01" value={form.price} onChange={update} placeholder="0,00" required /></label>
            <label>Costo (€)<input name="cost" type="number" min="0" step="0.01" value={form.cost} onChange={update} placeholder="0,00" /></label>
            <label className="full-width">Note<textarea name="notes" value={form.notes} onChange={update} rows="3" placeholder="Informazioni aggiuntive..." /></label>
            <label className="form-checkbox full-width">
              <input
                type="checkbox"
                checked={Boolean(form.nonRepeatable)}
                onChange={(event) => setForm({ ...form, nonRepeatable: event.target.checked })}
              />
              <span><strong>Non ripetibile</strong><small>Il comportamento del flag verrà configurato successivamente.</small></span>
            </label>
            <label className="form-checkbox full-width">
              <input
                type="checkbox"
                checked={Boolean(form.customizable)}
                onChange={(event) => setForm({ ...form, customizable: event.target.checked })}
              />
              <span><strong>Personalizzabile</strong><small>Le operazioni specifiche saranno configurate successivamente.</small></span>
            </label>
          </div>
          <div className="modal-actions">
            <button className="secondary-button" type="button" onClick={onClose}>Annulla</button>
            <button className="primary-button" type="submit">{item ? 'Salva modifiche' : 'Aggiungi articolo'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function Listino() {
  const [items, setItems] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-listino') ?? '[]');
    } catch {
      return [];
    }
  });
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [showListinoList, setShowListinoList] = useState(() => localStorage.getItem('partyhouse-show-listino-list') !== 'false');

  useEffect(() => {
    localStorage.setItem('partyhouse-listino', JSON.stringify(items));
  }, [items]);

  const visibleItems = items.filter((item) =>
    Object.values(item).some((value) => String(value).toLowerCase().includes(search.toLowerCase())),
  );

  const saveItem = (item) => {
    setItems((current) => editingItem
      ? current.map((currentItem) => currentItem.id === editingItem.id ? { ...item, id: currentItem.id } : currentItem)
      : [...current, { ...item, id: randomUUID() }]);
    setModalOpen(false);
    setEditingItem(null);
  };

  const deleteItem = (item) => {
    if (window.confirm(`Eliminare l’articolo “${item.article}”?`)) {
      setItems((current) => current.filter((currentItem) => currentItem.id !== item.id));
    }
  };

  return (
    <section className="clients-folder listino-folder">
      <div className="folder-toolbar">
        <div className="folder-title">
          <span className="listino-icon"><ReceiptText size={21} /></span>
          <div><h2>Listino articoli</h2><p>{items.length} {items.length === 1 ? 'articolo' : 'articoli'} disponibili</p></div>
        </div>
        <button className="primary-button" onClick={() => { setEditingItem(null); setModalOpen(true); }}>
          <Plus size={18} /> Nuovo articolo
        </button>
      </div>
      <div className="supplier-list-toggle"><span>Elenco articoli</span><button type="button" className={showListinoList ? 'active' : ''} onClick={() => { setShowListinoList(true); localStorage.setItem('partyhouse-show-listino-list', 'true'); }}>Mostra</button><button type="button" className={!showListinoList ? 'active' : ''} onClick={() => { setShowListinoList(false); localStorage.setItem('partyhouse-show-listino-list', 'false'); }}>Nascondi</button></div>
      <div className="table-toolbar">
        <div className="search-field">
          <Search size={17} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca nel listino..." aria-label="Cerca nel listino" />
          {search && <button onClick={() => setSearch('')} aria-label="Cancella ricerca"><X size={14} /></button>}
        </div>
      </div>
      {showListinoList && <div className="clients-table-wrap">
        <table className="clients-table listino-table">
          <thead><tr><th>Articolo</th><th>Categoria</th><th>Descrizione</th><th>Unità di misura</th><th>Prezzo</th><th>Costo</th><th>Note</th><th>Flag</th><th><span className="sr-only">Azioni</span></th></tr></thead>
          <tbody>
            {visibleItems.map((item) => (
              <tr key={item.id}>
                <td><strong>{item.article}</strong></td>
                <td>{item.category || <span className="muted">—</span>}</td>
                <td>{item.description || <span className="muted">—</span>}</td>
                <td><span className="unit-badge">{item.unit}</span></td>
                <td className="listino-price">{new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(item.price)}</td>
                <td className="service-cost">{money(item.cost)}</td>
                <td className="listino-notes">{item.notes || <span className="muted">—</span>}</td>
                <td><div className="listino-flags">{item.nonRepeatable && <span className="non-repeatable-badge">Non ripetibile</span>}{item.customizable && <span className="customizable-badge">Personalizzabile</span>}</div></td>
                <td><div className="row-actions">
                  <button onClick={() => { setEditingItem(item); setModalOpen(true); }} aria-label={`Modifica ${item.article}`}><Edit3 size={15} /></button>
                  <button className="danger" onClick={() => deleteItem(item)} aria-label={`Elimina ${item.article}`}><Trash2 size={15} /></button>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!visibleItems.length && (
          <div className="clients-empty">
            <div className="listino-empty-icon"><ReceiptText size={26} /></div>
            <strong>{items.length ? 'Nessun articolo trovato' : 'Il listino è vuoto'}</strong>
            <p>{items.length ? 'Prova a modificare il testo della ricerca.' : 'Aggiungi il primo articolo con unità di misura e prezzo.'}</p>
            {!items.length && <button className="secondary-button" onClick={() => setModalOpen(true)}><Plus size={16} /> Aggiungi articolo</button>}
          </div>
        )}
      </div>}
      {modalOpen && <ListItemModal item={editingItem} categories={[...new Set(items.map((item) => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'it'))} onClose={() => { setModalOpen(false); setEditingItem(null); }} onSave={saveItem} />}
    </section>
  );
}

const emptyPackage = {
  name: '',
  guestType: 'Bambini',
  guestCount: '',
  price: '',
  extraChildPrice: '',
  extraAdultPrice: '',
  eveningExtraEnabled: false,
  active: true,
  countPriority: 'Bambini',
  longDescription: '',
  notes: '',
  components: [],
};

function readLocalList(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function Packages() {
  const [packages, setPackages] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('partyhouse-packages') ?? '[]');
    } catch {
      return [];
    }
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyPackage);
  const [componentSource, setComponentSource] = useState('listino');
  const [componentFamily, setComponentFamily] = useState('other');
  const [componentMode, setComponentMode] = useState('article');
  const [selectedComponent, setSelectedComponent] = useState('');
  const [manualComponent, setManualComponent] = useState('');
  const [expandedComponents, setExpandedComponents] = useState({});
  const [listino] = useState(() => readLocalList('partyhouse-listino'));
  const [externalServices] = useState(() => readLocalList('external-services'));
  const [externalSuppliers] = useState(() => readLocalList('external-service-suppliers'));
  const [alternativePicker, setAlternativePicker] = useState(null);
  const [alternativeSearch, setAlternativeSearch] = useState('');
  const [alternativeSource, setAlternativeSource] = useState('listino');

  useEffect(() => localStorage.setItem('partyhouse-packages', JSON.stringify(packages)), [packages]);

  const openNew = () => {
    setEditing(null);
    setForm(emptyPackage);
    setComponentSource('listino');
    setComponentMode('article');
    setExpandedComponents({});
    setComponentFamily('other');
    setComponentMode('article');
    setSelectedComponent('');
    setManualComponent('');
    setModalOpen(true);
  };

  const edit = (item) => {
    setEditing(item);
    setForm({
      ...emptyPackage,
      ...item,
      components: item.components ?? [],
    });
    setModalOpen(true);
  };

  const save = (event) => {
    event.preventDefault();
    const normalized = {
      ...form,
      price: Number(form.price),
      extraChildPrice: Number(form.extraChildPrice),
      extraAdultPrice: Number(form.extraAdultPrice),
      eveningExtraPrice: Number(readEventSettings().eveningExtraPrice || 0),
      eveningExtraEnabled: Boolean(form.eveningExtraEnabled),
    };
    const savedPackage = editing ? { ...normalized, id: editing.id } : { ...normalized, id: randomUUID() };
    setPackages((current) => editing
      ? current.map((item) => item.id === editing.id ? savedPackage : item)
      : [...current, savedPackage]);
    if (editing) {
      const events = readEventBookings();
      const updatedEvents = events.map((event) => {
        const usesPackage = event.packageId === savedPackage.id
          || (!event.packageId && event.packageName === editing.name);
        if (!usesPackage) return event;
        const eveningCharge = savedPackage.eveningExtraEnabled === true && String(event.start || '') >= '20:00'
          ? Number(event.eveningChargeOverride ?? Number(readEventSettings().eveningExtraPrice || 0))
          : 0;
        const extrasTotal = (event.extras || []).reduce((sum, extra) =>
          sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)),
        0);
        const total = Number(savedPackage.price || 0) + Number(event.includedGuestCharge || 0) + extrasTotal + eveningCharge;
        return {
          ...event,
          packageName: savedPackage.name,
          packagePrice: Number(savedPackage.price || 0),
          packageDescription: savedPackage.longDescription || '',
          eveningExtraEnabled: Boolean(savedPackage.eveningExtraEnabled),
          eveningExtraPrice: Number(readEventSettings().eveningExtraPrice || 0),
          eveningCharge,
          total,
          balance: Math.max(0, total - Number(event.depositsTotal || (event.deposits || []).reduce((sum, deposit) => sum + Number(deposit.amount || 0), 0))),
        };
      });
      localStorage.setItem('partyhouse-event-bookings', JSON.stringify(updatedEvents));
      window.dispatchEvent(new Event('storage'));
    }
    setModalOpen(false);
    setEditing(null);
  };

  const familyServices = externalServices.filter((item) => item.category === componentFamily);
  const categoryOptions = [...new Set(familyServices.map((item) => item.categoryName).filter(Boolean))];
  const listinoCategories = [...new Set(listino.map((item) => item.category).filter(Boolean))];
  const componentOptions = componentFamily === 'other'
    ? componentMode === 'category'
      ? listinoCategories.map((category) => {
          const sample = listino.find((item) => item.category === category);
          return { id: `listino-category:${category}`, label: `${category} · ${sample?.unit || ''}` };
        })
      : listino.map((item) => ({ id: item.id, label: `${item.article} · ${item.unit} · ${money(item.price)}` }))
    : componentMode === 'category'
      ? categoryOptions.map((category) => {
          const service = familyServices.find((item) => item.categoryName === category);
          return { id: `category:${category}`, label: `${category} · ${service?.unit || ''}` };
        })
      : familyServices.map((item) => {
        const supplier = externalSuppliers.find((entry) => entry.id === item.supplierId);
        return { id: item.id, label: `${item.subcategory || item.service} · ${item.categoryName || ''} · ${supplier?.company || 'Fornitore'} · ${money(item.salePrice)}` };
      });

  const addComponent = () => {
    if (componentFamily === 'other' && componentSource === 'manual') {
      if (!manualComponent.trim()) return;
      setForm((current) => ({
        ...current,
        components: [{
          id: randomUUID(),
          source: 'manual',
          sourceId: '',
          name: manualComponent.trim(),
          detail: 'Voce manuale',
          quantity: 1,
          unit: 'Una tantum',
          calculationBasis: 'Una tantum',
          extraChildQuantity: 0,
          extraAdultQuantity: 0,
          modifiable: false,
          sameCategory: false,
          alternatives: [],
          compositionMode: 'article',
          customizable: false,
          personalization: '',
        }, ...current.components],
      }));
      setManualComponent('');
      return;
    }
    if (componentMode === 'category') {
      const isListinoCategory = componentFamily === 'other' && selectedComponent.startsWith('listino-category:');
      const categoryName = selectedComponent.replace(isListinoCategory ? 'listino-category:' : 'category:', '');
      const sample = isListinoCategory
        ? listino.find((item) => item.category === categoryName)
        : familyServices.find((item) => item.categoryName === categoryName);
      if (!sample) return;
      setForm((current) => ({
        ...current,
        components: [{
          id: randomUUID(),
          source: isListinoCategory ? 'listino' : 'external',
          sourceId: '',
          name: categoryName,
          detail: `${isListinoCategory ? 'Listino PartyHouse' : componentFamily === 'catering' ? 'Catering' : 'Animazione'} · Categoria`,
          quantity: 1,
          unit: sample.unit,
          calculationBasis: 'Una tantum',
          extraChildQuantity: 0,
          extraAdultQuantity: 0,
          category: isListinoCategory ? categoryName : componentFamily,
          categoryName,
          modifiable: true,
          sameCategory: true,
          alternatives: [],
          compositionMode: 'category',
          customizable: listino.some((item) => item.category === categoryName && item.customizable),
          personalization: '',
        }, ...current.components],
      }));
      setSelectedComponent('');
      return;
    }
    const sourceItems = componentFamily === 'other' ? listino : familyServices;
    const item = sourceItems.find((entry) => entry.id === selectedComponent);
    if (!item) return;
    const supplier = componentFamily !== 'other'
      ? externalSuppliers.find((entry) => entry.id === item.supplierId)
      : null;
    setForm((current) => ({
      ...current,
      components: [{
        id: randomUUID(),
        source: componentFamily === 'other' ? 'listino' : 'external',
        sourceId: item.id,
        name: componentFamily === 'other' ? item.article : (item.subcategory || item.service),
        detail: componentFamily === 'other' ? `Listino · ${item.unit}` : `${supplier?.company || 'Servizio esterno'} · ${item.unit}`,
        quantity: 1,
        unit: item.unit,
        calculationBasis: 'Una tantum',
        extraChildQuantity: 0,
        extraAdultQuantity: 0,
        referencePrice: Number(componentFamily === 'other' ? item.price : item.salePrice || 0),
        nonRepeatable: Boolean(componentFamily === 'other' && item.nonRepeatable),
        customizable: Boolean(item.customizable),
        category: componentFamily === 'other' ? item.category : item.category,
        categoryName: componentFamily === 'other' ? item.category : item.categoryName,
        modifiable: false,
        sameCategory: false,
        alternatives: [],
        compositionMode: 'article',
        composable: Boolean(item.composable),
        components: (item.components || []).map((piece) => ({ ...piece })),
        personalization: '',
      }, ...current.components],
    }));
    setSelectedComponent('');
  };
  const addPackageAlternative = (componentId, source, item) => {
    const component = form.components.find((entry) => entry.id === componentId);
    if (!component || component.alternatives?.some((entry) => entry.sourceId === item.id)) return;
    const supplier = source === 'external'
      ? externalSuppliers.find((entry) => entry.id === item.supplierId)
      : null;
    const mapped = {
      id: randomUUID(),
      source,
      sourceId: item.id,
      name: source === 'listino' ? item.article : (item.subcategory || item.service),
      detail: source === 'listino' ? `Listino · ${item.unit}` : `${supplier?.company || 'Servizio esterno'} · ${item.unit}`,
      unit: item.unit,
      referencePrice: Number(source === 'listino' ? item.price : item.salePrice),
    };
    setForm((current) => ({
      ...current,
      components: current.components.map((entry) => entry.id === componentId
        ? { ...entry, alternatives: [...(entry.alternatives || []), mapped] }
        : entry),
    }));
  };
  const alternativeItems = alternativeSource === 'listino' ? listino : externalServices;
  const pickerComponent = form.components.find((entry) => entry.id === alternativePicker);
  const filteredAlternativeItems = alternativeItems.filter((item) => {
    const label = alternativeSource === 'listino'
      ? `${item.article} ${item.category}`
      : `${item.service} ${item.subcategory || ''} ${item.categoryName || ''}`;
    return item.id !== pickerComponent?.sourceId
      && label.toLocaleLowerCase('it').includes(alternativeSearch.toLocaleLowerCase('it'))
      && !pickerComponent?.alternatives?.some((entry) => entry.sourceId === item.id);
  });

  return (
    <section className="clients-folder listino-folder">
      <div className="folder-toolbar">
        <div className="folder-title"><span className="package-icon"><Package size={21} /></span><div><h2>Pacchetti</h2><p>{packages.length} pacchetti configurati</p></div></div>
        <button className="primary-button" onClick={openNew}><Plus size={18} /> Nuovo pacchetto</button>
      </div>
      <div className="package-grid">
        {packages.map((item) => (
          <article className="package-card" key={item.id}>
            <div><span>{item.name}</span><div className="row-actions"><button onClick={() => edit(item)} aria-label={`Modifica ${item.name}`}><Edit3 size={14} /></button><button className="danger" onClick={() => {
              if (window.confirm(`Eliminare il pacchetto “${item.name}”?`)) setPackages((current) => current.filter((entry) => entry.id !== item.id));
            }} aria-label={`Elimina ${item.name}`}><Trash2 size={14} /></button></div></div>
            <strong>{new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(item.price)}</strong>
            <p>Comprende {item.guestCount} {item.guestType?.toLowerCase()} · {item.components?.length ?? 0} voci</p>
            <label className="package-active-toggle"><input type="checkbox" checked={item.active !== false} onChange={(event) => setPackages((current) => current.map((entry) => entry.id === item.id ? { ...entry, active: event.target.checked } : entry))} /><span>{item.active !== false ? 'Attivo' : 'Non attivo'}</span></label>
            {item.notes && <small>{item.notes}</small>}
          </article>
        ))}
      </div>
      {!packages.length && <div className="clients-empty"><div><Package size={26} /></div><strong>Nessun pacchetto configurato</strong><p>Crea i pacchetti che potrai selezionare durante la prenotazione.</p></div>}
      {modalOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setModalOpen(false)}>
          <section className="client-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
            <div className="modal-heading"><div><p className="eyebrow">OFFERTE PARTYHOUSE</p><h2>{editing ? 'Modifica pacchetto' : 'Nuovo pacchetto'}</h2></div><button className="icon-button" onClick={() => setModalOpen(false)} aria-label="Chiudi"><X size={19} /></button></div>
            <form onSubmit={save}>
              <div className="form-grid">
                <label className="full-width">Nome pacchetto *<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required autoFocus /></label>
                <label>Riferimento invitati *<select value={form.guestType} onChange={(event) => setForm({ ...form, guestType: event.target.value })}><option>Bambini</option><option>Adulti</option><option>Persone</option></select></label>
                <label>Compresi nel pacchetto *<input type="number" min="1" step="1" value={form.guestCount} onChange={(event) => setForm({ ...form, guestCount: event.target.value })} required /></label>
                <label className="full-width">Conteggio invitati prioritario *<select value={form.countPriority} onChange={(event) => setForm({ ...form, countPriority: event.target.value })}><option>Bambini</option><option>Adulti</option></select><small className="field-help">Indica quali invitati vengono conteggiati per primi al momento della compilazione dell’evento.</small></label>
                <label className="full-width">Prezzo pacchetto (€) *<input type="number" min="0" step="0.01" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} placeholder="Prezzo finale manuale" required /></label>
                <label>Bambino Extra (€) *<input type="number" min="0" step="0.01" value={form.extraChildPrice} onChange={(event) => setForm({ ...form, extraChildPrice: event.target.value })} required /></label>
                <label>Adulto Extra (€) *<input type="number" min="0" step="0.01" value={form.extraAdultPrice} onChange={(event) => setForm({ ...form, extraAdultPrice: event.target.value })} required /></label>
                <label className="form-checkbox full-width">
                  <input type="checkbox" checked={Boolean(form.eveningExtraEnabled)} onChange={(event) => setForm({ ...form, eveningExtraEnabled: event.target.checked })} />
                  <span><strong>Extra serale</strong><small>Applicato una sola volta agli eventi che iniziano dalle ore 20:00 in poi.</small></span>
                </label>
                <label className="full-width">Descrizione dettagliata del Pacchetto<textarea value={form.longDescription} onChange={(event) => setForm({ ...form, longDescription: event.target.value })} rows="6" placeholder="Descrivi nel dettaglio il pacchetto, i servizi inclusi, le condizioni e le informazioni utili..." /></label>
                <label className="form-checkbox full-width"><input type="checkbox" checked={form.active !== false} onChange={(event) => setForm({ ...form, active: event.target.checked })} /><span><strong>Pacchetto attivo</strong><small>Solo i nuovi eventi potranno selezionarlo quando è attivo.</small></span></label>
                <div className="package-composer full-width">
                  <div className="package-composer-heading"><strong>Voci incluse nel pacchetto</strong><small>Il prezzo finale del pacchetto resta indipendente dal totale delle singole voci.</small></div>
                  <div className="package-family-picker">
                    <button type="button" className={componentFamily === 'catering' ? 'active catering' : ''} onClick={() => { setComponentFamily('catering'); setComponentMode('article'); setSelectedComponent(''); }}>Catering</button>
                    <button type="button" className={componentFamily === 'animation' ? 'active animation' : ''} onClick={() => { setComponentFamily('animation'); setComponentMode('article'); setSelectedComponent(''); }}>Animazione</button>
                    <button type="button" className={componentFamily === 'other' ? 'active other' : ''} onClick={() => { setComponentFamily('other'); setComponentSource('listino'); setSelectedComponent(''); }}>Altre voci</button>
                  </div>
                  <div className="component-source-picker">
                    {componentFamily === 'other' ? <>
                      <button type="button" className={componentSource === 'listino' && componentMode === 'article' ? 'active' : ''} onClick={() => { setComponentSource('listino'); setComponentMode('article'); setSelectedComponent(''); }}>Listino PartyHouse</button>
                        <button type="button" className={componentSource === 'listino' && componentMode === 'category' ? 'active' : ''} onClick={() => { setComponentSource('listino'); setComponentMode('category'); setSelectedComponent(''); }}>Aggiungi categoria</button>
                      <button type="button" className={componentSource === 'manual' ? 'active' : ''} onClick={() => { setComponentSource('manual'); setComponentMode('article'); setSelectedComponent(''); }}>Voce manuale</button>
                    </> : <>
                      <button type="button" className={componentMode === 'article' ? 'active' : ''} onClick={() => { setComponentMode('article'); setSelectedComponent(''); }}>Aggiungi articolo</button>
                      <button type="button" className={componentMode === 'category' ? 'active' : ''} onClick={() => { setComponentMode('category'); setSelectedComponent(''); }}>Aggiungi categoria</button>
                    </>}
                  </div>
                  <div className="component-add-row">
                    {componentFamily === 'other' && componentSource === 'manual' ? <input value={manualComponent} onChange={(event) => setManualComponent(event.target.value)} placeholder="Es. Sala riservata per 3 ore" aria-label="Descrizione voce manuale" /> : <select value={selectedComponent} onChange={(event) => setSelectedComponent(event.target.value)} aria-label={componentMode === 'category' ? 'Seleziona categoria' : 'Seleziona articolo'}><option value="">{componentMode === 'category' ? 'Scegli categoria' : 'Cerca o seleziona articolo'}</option>{componentOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}</select>}
                    <button className="secondary-button" type="button" onClick={addComponent} disabled={componentFamily === 'other' && componentSource === 'manual' ? !manualComponent.trim() : !selectedComponent}><Plus size={15} /> Aggiungi</button>
                  </div>
                  <div className="package-components">
                    {!form.components.length && <p>Nessuna voce aggiunta al pacchetto.</p>}
                    {form.components.map((component) => (
                      <div className="package-component-block" key={component.id}>
                        <div className="package-component-main"><span><strong>{component.name}</strong><small>{component.detail}</small></span><label>Quantità<input type="number" min={['kg', 'lt', 'l'].includes(String(component.unit).toLowerCase()) ? '0.001' : '1'} step={['kg', 'lt', 'l'].includes(String(component.unit).toLowerCase()) ? '0.001' : '1'} value={component.quantity} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, quantity: ['kg', 'lt', 'l'].includes(String(entry.unit).toLowerCase()) ? Math.max(0.001, Number(event.target.value)) : Math.max(1, Math.round(Number(event.target.value))) } : entry) })} /></label><label>Calcolo<select value={component.calculationBasis || 'Una tantum'} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, calculationBasis: event.target.value } : entry) })}><option>Una tantum</option><option>A bambino</option><option>Ad adulto</option><option>A persona</option></select></label><button type="button" className="component-collapse" onClick={() => setExpandedComponents((current) => ({ ...current, [component.id]: !current[component.id] }))} aria-label={`${expandedComponents[component.id] ? 'Comprimi' : 'Espandi'} ${component.name}`}>{expandedComponents[component.id] ? '−' : '+'}</button><button type="button" onClick={() => setForm({ ...form, components: form.components.filter((entry) => entry.id !== component.id) })} aria-label={`Rimuovi ${component.name}`}><Trash2 size={14} /></button></div>
                        {expandedComponents[component.id] && <div className="package-component-details">
                        {component.customizable && <label className="personalization-field"><span>Personalizzazione</span><textarea value={component.personalization || ''} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, personalization: event.target.value } : entry) })} rows="2" placeholder="Nome, età, tema, personaggio..." /></label>}
                        <div className="component-extra-quantities">
                          <label>Per ogni Bambino Extra<input type="number" min="0" step={['kg', 'lt', 'l'].includes(String(component.unit).toLowerCase()) ? '0.001' : '1'} value={component.extraChildQuantity || 0} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, extraChildQuantity: Math.max(0, Number(event.target.value)) } : entry) })} /></label>
                          <label>Per ogni Adulto Extra<input type="number" min="0" step={['kg', 'lt', 'l'].includes(String(component.unit).toLowerCase()) ? '0.001' : '1'} value={component.extraAdultQuantity || 0} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, extraAdultQuantity: Math.max(0, Number(event.target.value)) } : entry) })} /></label>
                          <small>Queste quantità si aggiungono una volta per ciascun invitato extra del relativo tipo.</small>
                        </div>
                        <div className="component-total-preview">
                          <span>Totale previsto nel pacchetto:</span>
                          <strong>{component.calculationBasis === 'A bambino' ? `${component.quantity * (form.guestType === 'Bambini' ? Number(form.guestCount || 0) : 0)}` : component.calculationBasis === 'Ad adulto' ? `${component.quantity * (form.guestType === 'Adulti' ? Number(form.guestCount || 0) : 0)}` : component.calculationBasis === 'A persona' ? `${component.quantity * Number(form.guestCount || 0)}` : component.quantity} {component.unit || ''}</strong>
                        </div>
                        {component.composable && component.components?.length > 0 && <div className="package-composed-summary"><span>Servizio composto · {component.components.length} voci</span>{component.components.map((piece) => <div key={piece.id}><strong>{piece.description}</strong><small>{piece.quantity} {piece.unit} base · +{piece.extraChildQuantity || 0} {piece.unit} bambino extra · +{piece.extraAdultQuantity || 0} {piece.unit} adulto extra</small></div>)}</div>}
                        <label className="component-mode-select">Composizione<select value={component.compositionMode || 'article'} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, compositionMode: event.target.value } : entry) })}><option value="article">Articolo specifico</option><option value="category">Categoria</option></select></label>
                        <div className="component-flags">
                          <label className="form-checkbox component-editable-flag"><input type="checkbox" checked={Boolean(component.modifiable)} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, modifiable: event.target.checked, alternatives: event.target.checked ? entry.alternatives || [] : [] } : entry) })} /><span><strong>Modificabile</strong><small>Seleziona alternative e scegli una sola nell’evento.</small></span></label>
                          <label className="form-checkbox component-editable-flag"><input type="checkbox" checked={Boolean(component.sameCategory)} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, sameCategory: event.target.checked, compositionMode: event.target.checked ? 'category' : entry.compositionMode } : entry) })} /><span><strong>Modificabile stessa categoria</strong><small>Mantiene quantità e unità, proponendo la stessa categoria.</small></span></label>
                        </div>
                        {component.modifiable && (
                          <div className="component-alternatives">
                            <span>Sostituibile con</span>
                            <button type="button" className="extra-picker-launcher package-alternative-launcher" onClick={() => { setAlternativePicker(component.id); setAlternativeSearch(''); setAlternativeSource('listino'); }}><span><strong>Aggiungi alternativa</strong><small>Apri ricerca in Listino e Servizi esterni</small></span><Plus size={16} /></button>
                            {(component.alternatives || []).map((alternative) => <div className="alternative-chip" key={alternative.id}><span>{alternative.name}<small>{alternative.detail}</small></span><button type="button" onClick={() => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, alternatives: entry.alternatives.filter((item) => item.id !== alternative.id) } : entry) })} aria-label={`Rimuovi alternativa ${alternative.name}`}><X size={12} /></button></div>)}
                            <small className="same-category-note">Ogni alternativa configurata è sostituibile singolarmente al momento dell’evento.</small>
                          </div>
                        )}
                        {component.sameCategory && (
                          <div className="same-category-info">
                            <span>Stessa categoria attiva</span>
                            <small>{component.quantity} {component.categoryName || component.category || component.detail}. Nell’evento verranno proposte solo voci compatibili con stessa categoria, unità e quantità.</small>
                          </div>
                        )}
                        {component.composable && component.components?.length > 0 && <div className="composed-extra-grid"><strong>Quantità aggiuntive per ogni persona extra</strong>{component.components.map((piece) => <div key={piece.id}><span>{piece.quantity} {piece.unit} · {piece.description}</span><label>Per Bambino Extra<input type="number" min="0" step="0.001" value={piece.extraChildQuantity || 0} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, components: entry.components.map((item) => item.id === piece.id ? { ...item, extraChildQuantity: Math.max(0, Number(event.target.value)) } : item) } : entry) })} /></label><label>Per Adulto Extra<input type="number" min="0" step="0.001" value={piece.extraAdultQuantity || 0} onChange={(event) => setForm({ ...form, components: form.components.map((entry) => entry.id === component.id ? { ...entry, components: entry.components.map((item) => item.id === piece.id ? { ...item, extraAdultQuantity: Math.max(0, Number(event.target.value)) } : item) } : entry) })} /></label></div>)}</div>}
                        </div>}
                      </div>
                    ))}
                  </div>
                </div>
                <label className="full-width">Note<textarea value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} rows="3" /></label>
              </div>
              <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setModalOpen(false)}>Annulla</button><button className="primary-button" type="submit">Salva pacchetto</button></div>
            </form>
            {alternativePicker && pickerComponent && <div className="extra-picker-overlay" role="presentation" onMouseDown={() => setAlternativePicker(null)}>
              <section className="extra-picker-modal" role="dialog" aria-modal="true" aria-labelledby="package-alternative-picker-title" onMouseDown={(event) => event.stopPropagation()}>
                <div className="modal-heading"><div><p className="eyebrow">ALTERNATIVE PACCHETTO</p><h2 id="package-alternative-picker-title">Scegli un’alternativa</h2></div><button className="icon-button" type="button" onClick={() => setAlternativePicker(null)} aria-label="Chiudi selezione alternativa"><X size={19} /></button></div>
                <div className="component-source-picker">
                  <button type="button" className={alternativeSource === 'listino' ? 'active' : ''} onClick={() => { setAlternativeSource('listino'); setAlternativeSearch(''); }}>Listino</button>
                  <button type="button" className={alternativeSource === 'external' ? 'active' : ''} onClick={() => { setAlternativeSource('external'); setAlternativeSearch(''); }}>Servizi esterni</button>
                </div>
                <div className="extra-picker-search"><input autoFocus value={alternativeSearch} onChange={(event) => setAlternativeSearch(event.target.value)} placeholder="Cerca nome, categoria, fornitore o unità..." aria-label="Cerca alternativa pacchetto" /><span>{filteredAlternativeItems.length} risultati</span></div>
                <div className="extra-picker-list">
                  {filteredAlternativeItems.map((item) => {
                    const name = alternativeSource === 'listino' ? item.article : (item.subcategory || item.service);
                    const supplier = alternativeSource === 'external' ? externalSuppliers.find((entry) => entry.id === item.supplierId) : null;
                    return <button type="button" key={item.id} onClick={() => { addPackageAlternative(alternativePicker, alternativeSource, item); setAlternativePicker(null); }}><span><strong>{name}</strong><small>{alternativeSource === 'listino' ? item.category : `${supplier?.company || item.categoryName || 'Servizio esterno'} · ${item.categoryName || item.category || ''}`} · {item.unit}</small></span><span className="extra-picker-add">Aggiungi</span></button>;
                  })}
                  {!filteredAlternativeItems.length && <p className="extra-picker-empty">Nessun articolo trovato.</p>}
                </div>
              </section>
            </div>}
          </section>
        </div>
      )}
    </section>
  );
}

function Events({ archived = false, openEventId = null }) {
  const [events, setEvents] = useState(() => readEventBookings().filter((event) => Boolean(event.archived) === archived));
  const [search, setSearch] = useState('');
  const [editingEvent, setEditingEvent] = useState(() => openEventId
    ? readEventBookings().find((event) => event.id === openEventId) || null
    : null);
  const [invitationEvent, setInvitationEvent] = useState(null);
  const [invitationDocs, setInvitationDocs] = useState({});
  const [printingEvent, setPrintingEvent] = useState(null);
  const [animationPrintingEvent, setAnimationPrintingEvent] = useState(null);
  const [receptionPrintingEvent, setReceptionPrintingEvent] = useState(null);
  const [ordersPrintingEvent, setOrdersPrintingEvent] = useState(null);
  const [showEventList, setShowEventList] = useState(() => localStorage.getItem('partyhouse-show-event-list') !== 'false');
  const [eventPeriod, setEventPeriod] = useState('year');
  const [eventReference, setEventReference] = useState(() => new Date());
  const [eventCustomFrom, setEventCustomFrom] = useState(getLocalDateKey(new Date(new Date().getFullYear(), 0, 1)));
  const [eventCustomTo, setEventCustomTo] = useState(getLocalDateKey());
  const [eventCustomOpen, setEventCustomOpen] = useState(false);
  useEffect(() => {
    const refreshEvents = () => setEvents(readEventBookings().filter((event) => Boolean(event.archived) === archived));
    let midnightTimeout;
    const scheduleMidnightRefresh = () => {
      midnightTimeout = window.setTimeout(() => {
        refreshEvents();
        scheduleMidnightRefresh();
      }, millisecondsUntilNextLocalMidnight() + 50);
    };
    scheduleMidnightRefresh();
    window.addEventListener('focus', refreshEvents);
    return () => {
      window.clearTimeout(midnightTimeout);
      window.removeEventListener('focus', refreshEvents);
    };
  }, [archived]);
  const refreshInvitationDocs = () => readInvitationDocuments().then((docs) => {
    setInvitationDocs(Object.fromEntries(docs.filter((doc) => doc.eventId).map((doc) => [doc.eventId, true])));
  });
  useEffect(() => {
    refreshInvitationDocs();
    window.addEventListener('focus', refreshInvitationDocs);
    return () => window.removeEventListener('focus', refreshInvitationDocs);
  }, []);
  const openInvitationEditor = (event) => {
    let clients = [];
    try { clients = JSON.parse(localStorage.getItem('partyhouse-clients') ?? '[]'); } catch { clients = []; }
    const client = clients.find((item) => item.id === event.clientId);
    setInvitationEvent({ ...event, clientPhone: client?.phone1 || event.clientPhone || event.phone || '' });
  };
  const referenceDate = new Date(eventReference);
  const periodStart = new Date(referenceDate);
  const periodEnd = new Date(referenceDate);
  if (eventPeriod === 'day') {
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setHours(23, 59, 59, 999);
  } else if (eventPeriod === 'week') {
    const mondayOffset = (referenceDate.getDay() + 6) % 7;
    periodStart.setDate(referenceDate.getDate() - mondayOffset);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setTime(periodStart.getTime());
    periodEnd.setDate(periodStart.getDate() + 6);
    periodEnd.setHours(23, 59, 59, 999);
  } else if (eventPeriod === 'month') {
    periodStart.setDate(1);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setMonth(referenceDate.getMonth() + 1, 0);
    periodEnd.setHours(23, 59, 59, 999);
  } else if (eventPeriod === 'year') {
    periodStart.setMonth(0, 1);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setMonth(11, 31);
    periodEnd.setHours(23, 59, 59, 999);
  } else {
    periodStart.setTime(new Date(`${eventCustomFrom}T00:00:00`).getTime());
    periodEnd.setTime(new Date(`${eventCustomTo}T23:59:59`).getTime());
  }
  const eventDateKey = (date) => getLocalDateKey(date);
  const periodLabel = eventPeriod === 'day'
    ? new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }).format(referenceDate)
    : eventPeriod === 'week'
      ? `${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(periodStart)} – ${new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }).format(periodEnd)}`
      : eventPeriod === 'month'
        ? new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' }).format(referenceDate)
        : eventPeriod === 'year'
          ? String(referenceDate.getFullYear())
          : `${eventCustomFrom} – ${eventCustomTo}`;
  const periodEvents = events.filter((event) => {
    const dateKey = event.date || '';
    return dateKey >= eventDateKey(periodStart) && dateKey <= eventDateKey(periodEnd);
  });
  const visible = [...periodEvents].sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`)).filter((event) =>
    `${event.clientName} ${event.packageName} ${event.room}`.toLowerCase().includes(search.toLowerCase()),
  );
  const changeEventPeriod = (amount) => {
    const next = new Date(referenceDate);
    if (eventPeriod === 'day') next.setDate(next.getDate() + amount);
    else if (eventPeriod === 'week') next.setDate(next.getDate() + amount * 7);
    else if (eventPeriod === 'month') next.setMonth(next.getMonth() + amount, 1);
    else next.setFullYear(next.getFullYear() + amount, 0, 1);
    setEventReference(next);
  };
  const hasIncompleteAllocations = (event) => (event.packageItems || []).some((component) => {
    const categoryControlled = Boolean(component.sameCategory)
      || component.compositionMode === 'category';
    if (!categoryControlled) return false;
    let expected = Number(component.quantity || 0);
    if (component.calculationBasis === 'A persona') expected *= Number(event.includedGuests || 0);
    if (component.calculationBasis === 'A bambino') expected *= Number(event.includedChildren || 0);
    if (component.calculationBasis === 'Ad adulto') expected *= Number(event.includedAdults || 0);
    expected += Number(component.extraChildQuantity || 0) * Number(event.extraChildren || 0);
    expected += Number(component.extraAdultQuantity || 0) * Number(event.extraAdults || 0);
    const allocated = [
      ...(component.selectedAllocationsChildren || []),
      ...(component.selectedAllocationsAdults || []),
    ];
    const rows = allocated.length ? allocated : (component.selectedAllocations || []);
    const actual = rows.reduce((sum, allocation) => sum + Number(allocation.quantity || 0), 0);
    return expected > 0 && (!rows.length || Math.abs(actual - expected) >= 0.000001);
  });
  const hasMissingPersonalization = (event) => {
    const catalog = [
      ...readLocalList('partyhouse-listino'),
      ...readLocalList('external-services'),
    ];
    return (event.packageItems || []).some((component) => {
      const source = catalog.find((item) => item.id === (component.selectedSourceId || component.sourceId));
      const directMissing = Boolean(
        component.selectedSourceId && component.selectedSourceId !== component.sourceId
          ? source?.customizable
          : component.customizable || source?.customizable,
      )
        && !String(component.personalization || '').trim();
      const grouped = [
        ...(component.selectedAllocationsChildren || []),
        ...(component.selectedAllocationsAdults || []),
        ...(component.selectedAllocations || []),
      ];
      const allocationMissing = (Boolean(component.sameCategory) || component.compositionMode === 'category') && grouped.some((allocation) => {
        if (Number(allocation.quantity || 0) <= 0) return false;
        const allocatedSource = catalog.find((item) => item.id === allocation.sourceId);
        return Boolean(allocatedSource?.customizable)
          && !String(allocation.personalization || '').trim();
      });
      return directMissing || allocationMissing;
    });
  };
  const isIncomplete = (event) => eventBookingType(event) !== 'option'
    && (
      !event.packageId
      || !event.packageName
      || hasIncompleteAllocations(event)
      || hasMissingPersonalization(event)
    );
  const currentYear = referenceDate.getFullYear();
  const months = Array.from({ length: 12 }, (_, month) => ({
    index: month,
    label: new Intl.DateTimeFormat('it-IT', { month: 'short' }).format(new Date(currentYear, month, 1)),
    count: events.filter((event) => {
      const date = new Date(`${event.date}T12:00:00`);
      return eventBookingType(event) === 'reservation'
        && date.getFullYear() === currentYear
        && date.getMonth() === month;
    }).length,
  }));
  const yearlyTotal = months.reduce((sum, month) => sum + month.count, 0);
  const moneyValue = (value) => new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(value || 0));
  const eventExtrasTotal = (event) => (event.extras || []).reduce(
    (sum, extra) => sum + Number(extra.lineTotal || Number(extra.unitPrice || 0) * Number(extra.quantity || 0)),
    0,
  );
  const eventDepositsTotal = (event) => (event.deposits || []).reduce(
    (sum, deposit) => sum + Number(deposit.amount || 0),
    (event.deposits || []).length ? 0 : Number(event.depositsTotal || 0),
  );
  const eventResidual = (event) => Math.max(0, Number(event.total || 0) - eventDepositsTotal(event) - Number(event.settlement?.amount || 0));

  const remove = (event) => {
    if (!window.confirm(`Eliminare l’evento di ${event.clientName || 'questa prenotazione'}?`)) return;
    const next = readEventBookings().filter((item) => item.id !== event.id);
    localStorage.setItem('partyhouse-event-bookings', JSON.stringify(next));
    setEvents(next.filter((item) => Boolean(item.archived) === archived));
  };

  return (
    <section className="clients-folder events-folder">
      <div className="folder-toolbar events-header-toolbar">
      <div className="folder-title"><span className="events-icon"><CalendarCheck size={21} /></span><div><h2>{archived ? 'Archivio' : 'Eventi'}</h2><p>{events.length} {archived ? 'eventi archiviati' : 'prenotazioni registrate'}</p></div></div>
        <div className="events-period-selector">
        <div className="period-chip-switch" aria-label="Periodo visualizzato eventi">
          {[['day', 'Giorno'], ['week', 'Settimana'], ['month', 'Mese'], ['year', 'Anno'], ['custom', eventPeriod === 'custom'
            ? `${new Date(`${eventCustomFrom}T12:00:00`).toLocaleDateString('it-IT')} – ${new Date(`${eventCustomTo}T12:00:00`).toLocaleDateString('it-IT')}`
            : 'Personalizzato']].map(([value, label]) => <button type="button" key={value} data-period={value} className={eventPeriod === value ? 'active' : ''} onClick={() => {
              setEventPeriod(value);
              if (value === 'custom') setEventCustomOpen(true);
            }}>{label}</button>)}
        </div>
        <button type="button" className="icon-button" onClick={() => changeEventPeriod(-1)} aria-label="Periodo precedente"><ChevronLeft size={16} /></button>
        <strong>{periodLabel}</strong>
        <button type="button" className="icon-button" onClick={() => changeEventPeriod(1)} aria-label="Periodo successivo"><ChevronLeft className="rotate-180" size={16} /></button>
        <button type="button" className="calendar-today" onClick={() => setEventReference(new Date())}>Oggi</button>
        </div>
      </div>
      <div className="supplier-list-toggle events-year-toggle"><span>Feste per mese · {currentYear}</span><button type="button" className={showEventList ? 'active' : ''} onClick={() => { setShowEventList(true); localStorage.setItem('partyhouse-show-event-list', 'true'); }}>Mostra</button><button type="button" className={!showEventList ? 'active' : ''} onClick={() => { setShowEventList(false); localStorage.setItem('partyhouse-show-event-list', 'false'); }}>Nascondi</button></div>
      <div className="events-year-summary">
        <div className="supplier-monthly-table-wrap">
          <table className="supplier-monthly-table events-year-table">
            <thead><tr><th>Numero feste</th>{months.map((month) => <th key={month.index}>{month.label}</th>)}<th className="supplier-total-cell">Totale {currentYear}</th></tr></thead>
            <tbody><tr><td>Eventi</td>{months.map((month) => <td key={month.index}>{month.count}</td>)}<td className="supplier-total-cell"><strong>{yearlyTotal}</strong></td></tr></tbody>
          </table>
        </div>
      </div>
      <div className="table-toolbar"><div className="search-field"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca cliente, pacchetto o sala..." /></div></div>
      {showEventList && <><div className="clients-table-wrap"><table className="clients-table events-table"><thead><tr><th>Data e ora</th><th>Cliente</th><th>Sala</th><th>Pacchetto</th><th>Costo pacchetto</th><th>Extra</th><th>Acconti</th><th>Totale</th><th>Residuo</th><th>Invito</th><th><span className="sr-only">Azioni</span></th></tr></thead><tbody>
        {visible.map((event) => (
          <tr key={event.id} className={`clickable-event-row${isIncomplete(event) ? ' event-row-incomplete' : ''}${eventBookingType(event) === 'option' ? ' event-row-option' : ''}`} onClick={() => window.open(`${window.location.origin}${window.location.pathname}?event=${encodeURIComponent(event.id)}`, '_blank', 'noopener')}><td><strong>{new Date(`${event.date}T12:00:00`).toLocaleDateString('it-IT')}</strong><small>{event.start} – {`${event.startEnd || ''}`}</small></td><td>{event.clientName || 'Cliente non selezionato'}{eventBookingType(event) === 'option' && <span className="event-option-badge">OPZIONE{event.optionExpiresAt ? ` · scade ${new Date(`${event.optionExpiresAt}T12:00:00`).toLocaleDateString('it-IT')}` : ' · scadenza da definire'}</span>}{isIncomplete(event) && <span className="event-incomplete-badge">DA COMPLETARE</span>}</td><td><span className={`room-badge ${event.room === 'Fenice' ? 'fenice' : 'event'}`}>{event.room}</span></td><td className="event-package-cell">{event.packageName || '—'}</td><td className="event-money-cell">{moneyValue(event.packagePrice)}</td><td className="event-money-cell">{moneyValue(eventExtrasTotal(event))}</td><td className="event-money-cell">{moneyValue(eventDepositsTotal(event))}</td><td className="event-money-cell"><strong>{moneyValue(event.total)}</strong></td><td className="event-money-cell event-residual-cell">{moneyValue(eventResidual(event))}</td><td className="event-invitation-cell">{invitationDocs[event.id]
            ? <button type="button" className="invitation-status yes" onClick={(clickEvent) => { clickEvent.stopPropagation(); openInvitationEditor(event); }} title="Apri e modifica l’invito">Sì</button>
            : <span className="invitation-status no">No</span>}</td><td><div className="row-actions"><button onClick={(clickEvent) => { clickEvent.stopPropagation(); setPrintingEvent(event); }} aria-label={`Stampa evento ${event.clientName}`}><Printer size={15} /></button><button className="danger" onClick={(clickEvent) => { clickEvent.stopPropagation(); remove(event); }} aria-label={`Elimina evento ${event.clientName}`}><Trash2 size={15} /></button></div></td></tr>
        ))}
      </tbody></table></div>
      {!visible.length && <div className="clients-empty"><div className="events-icon"><CalendarCheck size={26} /></div><strong>{events.length ? 'Nessun evento trovato' : 'Nessun evento creato'}</strong><p>Prenota una fascia dal Calendario Eventi per creare il primo evento.</p></div>}</>}
      {editingEvent && <BookingModal
        date={editingEvent.date}
        room={editingEvent.room}
        start={editingEvent.start}
        duration={editingEvent.duration}
        initialEvent={editingEvent}
        onClose={() => {
          setEditingEvent(null);
          refreshInvitationDocs();
          if (openEventId) window.close();
        }}
        onPrint={setPrintingEvent}
        onAnimationPrint={setAnimationPrintingEvent}
        onReceptionPrint={setReceptionPrintingEvent}
        onOrdersPrint={setOrdersPrintingEvent}
        onSave={(details) => {
          const allEvents = readEventBookings();
          const updated = allEvents.map((event) => event.id === editingEvent.id ? { ...event, ...details } : event);
          const savedEvent = updated.find((event) => event.id === editingEvent.id);
          synchronizeEventWarehouse(savedEvent);
          localStorage.setItem('partyhouse-event-bookings', JSON.stringify(updated));
          setEvents(updated.filter((event) => Boolean(event.archived) === archived));
          setEditingEvent(null);
          if (openEventId) window.opener?.focus();
        }}
      />}
      {invitationEvent && <InvitationEditor event={invitationEvent} onClose={() => { setInvitationEvent(null); refreshInvitationDocs(); }} />}
      {printingEvent && <EventPrintModal event={printingEvent} onClose={() => setPrintingEvent(null)} />}
      {animationPrintingEvent && <AnimationPrintModal event={animationPrintingEvent} onClose={() => setAnimationPrintingEvent(null)} />}
      {receptionPrintingEvent && <ReceptionPrintModal event={receptionPrintingEvent} onClose={() => setReceptionPrintingEvent(null)} />}
      {ordersPrintingEvent && <OrdersPrintModal event={ordersPrintingEvent} onClose={() => setOrdersPrintingEvent(null)} />}
      {eventCustomOpen && <div className="modal-backdrop" role="presentation" onMouseDown={() => setEventCustomOpen(false)}>
        <section className="client-modal events-custom-range-modal" role="dialog" aria-modal="true" aria-labelledby="events-custom-range-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="modal-heading"><div><p className="eyebrow">PERIODO PERSONALIZZATO</p><h2 id="events-custom-range-title">Seleziona le date</h2></div><button type="button" className="icon-button" onClick={() => setEventCustomOpen(false)} aria-label="Chiudi"><X size={19} /></button></div>
          <div className="cash-custom-range-fields"><label>Dal<input type="date" value={eventCustomFrom} max={eventCustomTo} onChange={(event) => setEventCustomFrom(event.target.value)} /></label><label>Al<input type="date" value={eventCustomTo} min={eventCustomFrom} onChange={(event) => setEventCustomTo(event.target.value)} /></label></div>
          <div className="modal-actions"><button type="button" className="primary-button" onClick={() => setEventCustomOpen(false)}>Applica periodo</button></div>
        </section>
      </div>}
    </section>
  );
}

function PartyHouse({ initialTab = 'clients', openEventId = null }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [headerBookings, setHeaderBookings] = useState(readEventBookings);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);
  useEffect(() => {
    const refresh = () => setHeaderBookings(readEventBookings());
    window.addEventListener('focus', refresh);
    const intervalId = window.setInterval(refresh, 60000);
    return () => {
      window.removeEventListener('focus', refresh);
      window.clearInterval(intervalId);
    };
  }, [activeTab]);
  const today = getLocalDateKey();
  const futureBookings = headerBookings.filter((event) => !event.archived && event.date >= today);
  const futureReservations = futureBookings.filter((event) => eventBookingType(event) === 'reservation').length;
  const futureOptions = futureBookings.filter((event) => eventBookingType(event) === 'option').length;

  return (
    <div className="partyhouse-page section-page">
      <div className="partyhouse-heading">
        <div className="section-hero-icon"><PartyPopper size={30} /></div>
        <div>
          <p className="eyebrow">GESTIONE EVENTI</p>
          <h1>PartyHouse</h1>
          <p>Clienti, calendario e pacchetti in un’unica area.</p>
        </div>
        <div className="partyhouse-heading-counters" aria-label="Eventi futuri">
          <span><strong>{futureReservations}</strong> prenotati</span>
          <span className="options"><strong>{futureOptions}</strong> opzioni</span>
        </div>
      </div>

      <nav className="section-tabs" aria-label="Sezioni PartyHouse">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} className={activeTab === id ? 'active' : ''} onClick={() => setActiveTab(id)}>
            <Icon size={17} /> {label}
          </button>
        ))}
      </nav>

      <div className="partyhouse-content">
        {activeTab === 'clients' && <Clients />}
        {activeTab === 'listino' && <Listino />}
        {activeTab === 'calendar' && <EventCalendar />}
        {activeTab === 'events' && <Events openEventId={openEventId} />}
        {activeTab === 'archive' && <Events archived openEventId={openEventId} />}
        {activeTab === 'performance' && <section className="coming-soon-card performance-placeholder"><span className="performance-icon"><TrendingUp size={27} /></span><p className="eyebrow">ANALISI</p><h2>Andamento</h2><p>Sezione predisposta per statistiche e report.</p><div className="construction-label"><span /> In attesa di configurazione</div></section>}
        {activeTab === 'packages' && <Packages />}
      </div>
    </div>
  );
}

export default PartyHouse;
