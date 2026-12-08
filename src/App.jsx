import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Boxes,
  CalendarDays,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  CircleAlert,
  FlaskConical,
  Handshake,
  WalletCards,
  LayoutDashboard,
  Menu,
  PartyPopper,
  Search,
  RefreshCw,
  Settings as SettingsIcon,
  Sparkles,
  Warehouse as WarehouseIcon,
  Users,
  X,
  Wrench,
} from 'lucide-react';
import PartyHouse from './sections/PartyHouse';
import Laboratorio from './sections/Laboratorio';
import Mascotte from './sections/Mascotte';
import Warehouse from './sections/Warehouse';
import Settings from './sections/Settings';
import ExternalServices from './sections/ExternalServices';
import Cash from './sections/Cash';
import Tasks from './sections/Tasks';
import { readEventBookings } from './eventConfig';
import { useAuth } from './auth';
import Login from './Login';
import PasswordChange from './PasswordChange';
import { api } from './api';
import MovementModalPreview from './sections/Cash/MovementModalPreview';
import RoomAssistant from './RoomAssistant';
import Synchronization from './sections/Synchronization';

const sections = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'partyhouse', label: 'PartyHouse', icon: PartyPopper },
  { id: 'laboratorio', label: 'Laboratorio', icon: FlaskConical },
  { id: 'mascotte', label: 'Mascotte', icon: Sparkles },
  { id: 'warehouse', label: 'Magazzino', icon: WarehouseIcon },
  { id: 'external-services', label: 'Servizi Esterni', icon: Handshake },
  { id: 'cash', label: 'Cassa', icon: WalletCards },
  { id: 'tasks', label: 'Compiti', icon: ClipboardCheck },
  { id: 'settings', label: 'Impostazioni', icon: SettingsIcon },
  { id: 'sync', label: 'SINCRONIZZAZIONE', icon: RefreshCw, administrationOnly: true },
];

const summary = [
  { label: 'Entrate del mese', value: '€ 0,00', note: 'Pronto a partire', icon: CircleDollarSign, tone: 'lime' },
  { label: 'Eventi attivi', value: '0', note: 'Nessun evento in programma', icon: CalendarDays, tone: 'violet' },
  { label: 'Clienti', value: '0', note: 'Aggiungi il primo cliente', icon: Users, tone: 'orange' },
  { label: 'Prodotti', value: '0', note: 'Inventario vuoto', icon: Boxes, tone: 'blue' },
];

const formatMaintenanceDuration = (startedAt, now) => {
  const seconds = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return `${days ? `${days}g ` : ''}${String(hours).padStart(2, '0')}h ${String(minutes).padStart(2, '0')}m ${String(remainingSeconds).padStart(2, '0')}s`;
};

function MaintenanceBanner({ maintenance, now }) {
  if (!maintenance?.active) return null;
  return <div className="maintenance-global-banner" role="status">
    <div className="maintenance-global-icon"><Wrench size={20} /></div>
    <div>
      <strong>🟡 Sistema in manutenzione</strong>
      <span>{maintenance.reason}</span>
      <small>
        Attiva dal {new Date(maintenance.activatedAt).toLocaleString('it-IT')}
        {' · '}da {formatMaintenanceDuration(maintenance.activatedAt, now)}
        {maintenance.activatedBy ? ` · ${maintenance.activatedBy}` : ''}
        {maintenance.operationType ? ` · ${maintenance.operationType}` : ''}
      </small>
    </div>
  </div>;
}

function MaintenanceLockPage({ maintenance, now, signOut }) {
  return <div className="login-page maintenance-lock-page">
    <section className="login-card maintenance-lock-card">
      <div className="maintenance-lock-icon"><Wrench size={30} /></div>
      <p className="eyebrow">MANUTENZIONE SISTEMA</p>
      <h1>Gestionale temporaneamente non disponibile</h1>
      <p>Le modifiche operative sono state sospese per proteggere i dati durante l’intervento.</p>
      <dl>
        <div><dt>Motivo</dt><dd>{maintenance.reason || 'Manutenzione programmata'}</dd></div>
        <div><dt>Attivata il</dt><dd>{maintenance.activatedAt ? new Date(maintenance.activatedAt).toLocaleString('it-IT') : '—'}</dd></div>
        <div><dt>Tempo trascorso</dt><dd>{maintenance.activatedAt ? formatMaintenanceDuration(maintenance.activatedAt, now) : '—'}</dd></div>
        <div><dt>Operazione in corso</dt><dd>{maintenance.operationType || 'Manutenzione amministrativa'}</dd></div>
      </dl>
      <div className="maintenance-lock-note">Gli amministratori possono continuare ad accedere. La sessione verrà riabilitata appena la manutenzione viene disattivata.</div>
      <button className="secondary-button" onClick={signOut}>Esci</button>
    </section>
  </div>;
}

function Dashboard({ onNavigate, role, allowedIds }) {
  const areas = [
    ...(role === 'user' ? [{
      id: 'cash',
      title: 'Cassa Satellite',
      description: 'La tua cassa provvisoria, movimenti e chiusura.',
      icon: WalletCards,
      color: '#c7e8c1',
      count: 'Cassa personale',
    }] : []),
    {
      id: 'partyhouse',
      title: 'PartyHouse',
      description: 'Eventi, feste, prenotazioni e clienti.',
      icon: PartyPopper,
      color: '#f0a7ff',
      count: '0 eventi',
    },
    {
      id: 'laboratorio',
      title: 'Laboratorio',
      description: 'Produzione, materiali, ordini e inventario.',
      icon: FlaskConical,
      color: '#c5f36b',
      count: '0 attività',
    },
    {
      id: 'mascotte',
      title: 'Mascotte',
      description: 'Personaggi, costumi, disponibilità e prenotazioni.',
      icon: Sparkles,
      color: '#ffb56b',
      count: '0 mascotte',
    },
    {
      id: 'warehouse',
      title: 'Magazzino',
      description: 'Fornitori, prodotti, movimenti e giacenze.',
      icon: WarehouseIcon,
      color: '#a8d8ef',
      count: '0 prodotti',
    },
  ];

  return (
    <div className="dashboard">
      <div className="welcome">
        <div>
          <p className="eyebrow">PANORAMICA GENERALE</p>
          <h1>Ciao, buon lavoro! <span>✦</span></h1>
          <p className="welcome-copy">Tutto quello che ti serve, in un unico posto.</p>
        </div>
        <button className="primary-button" onClick={() => onNavigate('partyhouse', 'calendar')}>
          Crea il primo evento
          <ArrowUpRight size={18} />
        </button>
      </div>

      <section className="summary-grid" aria-label="Riepilogo">
        {summary.map(({ label, value, note, icon: Icon, tone }) => (
          <article className="summary-card" key={label}>
            <div className={`summary-icon ${tone}`}><Icon size={20} /></div>
            <p>{label}</p>
            <strong>{value}</strong>
            <span>{note}</span>
          </article>
        ))}
      </section>

      <div className="dashboard-grid">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">LE TUE AREE</p>
              <h2>Da dove vuoi iniziare?</h2>
            </div>
          </div>
          <div className="area-list">
            {areas.filter(({ id }) => role === 'user' ? id === 'cash' : allowedIds.includes(id)).map(({ id, title, description, icon: Icon, color, count }) => (
              <button className="area-row" key={id} onClick={() => onNavigate(id)}>
                <span className="area-icon" style={{ background: color }}><Icon size={22} /></span>
                <span className="area-content">
                  <strong>{title}</strong>
                  <small>{description}</small>
                </span>
                <span className="area-count">{count}</span>
                <ChevronRight size={20} />
              </button>
            ))}
          </div>
        </section>

        <section className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">ATTIVITÀ RECENTI</p>
              <h2>Ultimi movimenti</h2>
            </div>
          </div>
          <div className="empty-state">
            <div className="empty-orbit"><span /><Sparkles size={24} /></div>
            <strong>Qui troverai le tue attività</strong>
            <p>Inizia creando un evento, un cliente o una nuova attività.</p>
          </div>
        </section>
      </div>

      <section className="callout">
        <div>
          <Sparkles size={22} />
          <div>
            <strong>Il tuo gestionale è pronto</strong>
            <p>Dimmi ora quali tabelle e campi vuoi aggiungere alle singole sezioni.</p>
          </div>
        </div>
        <span>Configurazione iniziale</span>
      </section>
    </div>
  );
}

function App() {
  if (new URLSearchParams(window.location.search).has('movement-preview')) return <MovementModalPreview />;
  const { session, profile, loading, configured, can, signOut, maintenance } = useAuth();
  const [maintenanceNow, setMaintenanceNow] = useState(Date.now());
  const eventIdFromUrl = new URLSearchParams(window.location.search).get('event');
  useEffect(() => {
    if (!eventIdFromUrl) return;
    const event = readEventBookings().find((item) => item.id === eventIdFromUrl);
    const celebrant = [event?.celebrantFirstName, event?.celebrantLastName].filter(Boolean).join(' ').trim();
    document.title = celebrant || event?.clientName || 'Scheda evento';
    return () => { document.title = 'Gestionale'; };
  }, [eventIdFromUrl]);
  useEffect(() => {
    readEventBookings();
  }, []);
  const [active, setActive] = useState(eventIdFromUrl
    ? 'partyhouse'
    : 'dashboard');
  const [partyTab, setPartyTab] = useState(eventIdFromUrl ? 'events' : 'clients');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [taskNotice, setTaskNotice] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [satelliteNotice, setSatelliteNotice] = useState(null);
  const [satelliteApprovalNotice, setSatelliteApprovalNotice] = useState(null);
  useEffect(() => {
    if (!maintenance?.active) return undefined;
    const timer = window.setInterval(() => setMaintenanceNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [maintenance?.active, maintenance?.activatedAt]);
  const CurrentSection = { partyhouse: PartyHouse, laboratorio: Laboratorio, mascotte: Mascotte, warehouse: Warehouse, 'external-services': ExternalServices, cash: Cash, tasks: Tasks, settings: Settings, sync: Synchronization }[active];

  const navigate = (section, requestedPartyTab = 'clients') => {
    if (section === 'sync' && !['admin', 'super_admin'].includes(profile?.role)) {
      setFeedback('Sincronizzazione riservata agli amministratori autorizzati.');
      return;
    }
    const ownSatelliteOnly = section === 'cash' && profile?.role === 'user';
    if (configured && !ownSatelliteOnly && !can(section, 'access')) {
      setFeedback('Non hai i permessi per accedere a questa area.');
      return;
    }
    setActive(section);
    if (section === 'partyhouse') setPartyTab(requestedPartyTab);
    setMobileMenu(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const today = new Date().toISOString().slice(0, 10);
    let tasks = [];
    try { tasks = JSON.parse(localStorage.getItem('management-tasks') ?? '[]'); } catch { tasks = []; }
    const urgent = tasks.filter((task) => !task.completedAt && task.dueDate <= today).length;
    const shown = localStorage.getItem('tasks-notice-date');
    if (urgent > 0 && shown !== today) {
      setTaskNotice(urgent);
      localStorage.setItem('tasks-notice-date', today);
    }
  }, []);

  useEffect(() => {
    if (!configured || !session) return;
    let active = true;
    const acknowledgementFor = (cash) => `satellite-cash-ack-${profile?.id}-${cash?.id}`;
    const checkSatellite = () => api('/api/satellite-cash').then(({ cashes }) => {
      if (!active) return;
      const mine = (cashes || []).find((cash) => cash.operator_id === profile?.id && cash.status === 'open');
      setSatelliteNotice((current) => {
        if (!mine || localStorage.getItem(acknowledgementFor(mine))) return null;
        return current?.id === mine.id ? current : mine;
      });
      const approval = (cashes || []).find((cash) => cash.selected_admin_id === profile?.id && cash.status === 'pending_approval');
      const reviewedKey = approval ? `satellite-approval-seen-${profile?.id}-${approval.id}` : '';
      setSatelliteApprovalNotice((current) => {
        if (!approval || localStorage.getItem(reviewedKey)) return null;
        return current?.id === approval.id ? current : approval;
      });
    }).catch(() => {});
    checkSatellite();
    const hideAcknowledged = (event) => {
      if (event.type === 'satellite-cash-acknowledged') setSatelliteNotice(null);
    };
    window.addEventListener('satellite-cash-acknowledged', hideAcknowledged);
    window.addEventListener('satellite-cash-refresh', checkSatellite);
    window.addEventListener('focus', checkSatellite);
    document.addEventListener('visibilitychange', checkSatellite);
    return () => {
      active = false;
      window.removeEventListener('satellite-cash-acknowledged', hideAcknowledged);
      window.removeEventListener('satellite-cash-refresh', checkSatellite);
      window.removeEventListener('focus', checkSatellite);
      document.removeEventListener('visibilitychange', checkSatellite);
    };
  }, [configured, session?.user?.id, profile?.id]);

  useEffect(() => {
    const disabledReason = (element) => {
      const explicit = element.getAttribute('data-disabled-reason') || element.title;
      if (explicit) return explicit;
      const text = (element.textContent || element.getAttribute('aria-label') || '').trim();
      if (/aggiungi voce|aggiungi articolo/i.test(text)) return 'Seleziona prima una voce da aggiungere.';
      if (/aggiungi acconto/i.test(text)) return 'Inserisci l’importo dell’acconto.';
      if (/salda/i.test(text)) return 'Inserisci un importo valido da saldare; un evento già saldato deve essere riaperto prima.';
      if (/scarico magazzino|carica costi/i.test(text)) return 'Salda prima l’evento per abilitare questa azione.';
      if (/nuovo movimento|registra movimento/i.test(text)) return 'Aggiungi almeno un prodotto prima di registrare un movimento.';
      if (/nuovo servizio/i.test(text)) return 'Aggiungi prima almeno un fornitore per questa categoria.';
      if (/conferma|salva/i.test(text)) return 'Attendi il completamento dell’operazione oppure completa i campi obbligatori.';
      if (/precedente|successiva/i.test(text)) return 'Hai raggiunto il limite della paginazione.';
      return 'Azione non disponibile nello stato attuale. Controlla campi obbligatori, selezioni e prerequisiti.';
    };
    const describeInvalid = (field) => {
      const label = field.closest('label')?.childNodes?.[0]?.textContent?.trim()
        || field.getAttribute('aria-label')
        || field.getAttribute('placeholder')
        || 'Campo';
      if (field.validity.valueMissing) return `${label}: campo obbligatorio.`;
      if (field.validity.typeMismatch) return `${label}: formato non valido.`;
      if (field.validity.patternMismatch) {
        if (field.pattern === '[A-Za-z0-9._-]{2,32}') return `${label}: usa 2-32 caratteri senza spazi; consentiti lettere, numeri, punto, trattino e underscore.`;
        return `${label}: il formato inserito non è valido.`;
      }
      if (field.validity.tooShort) return `${label}: minimo ${field.minLength} caratteri.`;
      if (field.validity.rangeUnderflow) return `${label}: valore minimo ${field.min}.`;
      if (field.validity.rangeOverflow) return `${label}: valore massimo ${field.max}.`;
      if (field.validity.stepMismatch) return `${label}: usa un incremento valido di ${field.step || 1}.`;
      return `${label}: ${field.validationMessage || 'valore non valido'}.`;
    };
    let timer;
    const show = (message) => {
      setFeedback(message);
      clearTimeout(timer);
      timer = window.setTimeout(() => setFeedback(''), 5000);
    };
    const onInvalid = (event) => {
      event.preventDefault();
      show(describeInvalid(event.target));
      event.target.focus();
    };
    const onPointer = (event) => {
      const disabled = event.target.closest?.('button:disabled, select:disabled, input:disabled');
      if (!disabled) return;
      event.preventDefault();
      show(disabledReason(disabled));
    };
    const updateDisabledReasons = () => {
      document.querySelectorAll('button:disabled, select:disabled, input:disabled').forEach((element) => {
        element.title = disabledReason(element);
      });
    };
    const observer = new MutationObserver(updateDisabledReasons);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });
    document.addEventListener('invalid', onInvalid, true);
    document.addEventListener('pointerdown', onPointer, true);
    updateDisabledReasons();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('invalid', onInvalid, true);
      document.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);

  if (loading) return <div className="login-page"><section className="login-card"><strong>Caricamento accesso...</strong></section></div>;
  if (configured && !session) return <Login />;
  if (configured && profile && !profile.active) return <div className="login-page"><section className="login-card"><h1>Account sospeso</h1><p>Contatta l’amministratore per riattivare l’accesso.</p><button className="secondary-button" onClick={signOut}>Esci</button></section></div>;
  if (configured && profile?.must_change_password) return <PasswordChange />;
  if (configured && maintenance?.active && !['admin', 'super_admin'].includes(profile?.role)) {
    return <MaintenanceLockPage maintenance={maintenance} now={maintenanceNow} signOut={signOut} />;
  }
  if (configured && profile?.permissions?.category === 'room_assistant') return <RoomAssistant />;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><img src="/partyhouse-eventi-logo.png" alt="PartyHouse Eventi" /></div>
          <div><strong>GESTIONALE</strong><span>Il tuo spazio di lavoro</span></div>
          <button className="mobile-close" onClick={() => setMobileMenu(false)} aria-label="Chiudi menu"><X /></button>
        </div>

        <nav>
          <p className="nav-label">MENU PRINCIPALE</p>
          {sections.filter(({ id, adminOnly, administrationOnly }) => (!administrationOnly || ['admin', 'super_admin'].includes(profile?.role)) && (!adminOnly || profile?.role === 'admin') && (!configured || can(id, 'access') || administrationOnly) && !(configured && profile?.role === 'user' && id === 'cash')).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={active === id ? 'nav-item active' : 'nav-item'}
              onClick={() => navigate(id)}
            >
              <Icon size={19} />
              {label}
              {id !== 'dashboard' && <span className="nav-dot" />}
            </button>
          ))}
          {configured && profile?.role === 'user' && <button
            className={active === 'cash' ? 'nav-item active' : 'nav-item'}
            onClick={() => navigate('cash')}
          ><WalletCards size={19} /> Cassa Satellite <span className="nav-dot" /></button>}
        </nav>

        <div className="profile">
          <div className="avatar">{profile?.username?.slice(0, 2).toUpperCase() || 'AC'}</div>
          <div><strong>{profile?.display_name || 'Amministratore'}</strong><span>{profile?.role === 'super_admin' ? 'Super amministratore' : profile?.role === 'admin' ? 'Amministratore' : profile?.permissions?.category === 'room_assistant' ? 'Assistente Sala' : 'Utente'}</span></div>
          {configured && <button className="profile-logout" onClick={signOut}>Esci</button>}
        </div>
      </aside>

      {mobileMenu && <button className="backdrop" aria-label="Chiudi menu" onClick={() => setMobileMenu(false)} />}
      {taskNotice && <div className="task-popup" role="alert"><CircleAlert size={20} /><div><strong>{taskNotice} compiti da controllare</strong><span>Ci sono attività di oggi o scadute.</span></div><button onClick={() => navigate('tasks')}>Apri compiti</button><button className="popup-close" onClick={() => setTaskNotice(false)} aria-label="Chiudi avviso"><X size={15} /></button></div>}

      <main>
        <MaintenanceBanner maintenance={maintenance} now={maintenanceNow} />
        <header className="topbar">
          <button className="mobile-menu" onClick={() => setMobileMenu(true)} aria-label="Apri menu"><Menu /></button>
          <div className="search-box">
            <Search size={18} />
            <input aria-label="Cerca nel gestionale" placeholder="Cerca nel gestionale..." />
            <kbd>⌘ K</kbd>
          </div>
          <div className="topbar-actions">
            <button className="notification-button" aria-label="Notifiche"><Bell size={19} /><i /></button>
            <span className="today">{new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}</span>
          </div>
        </header>

        <div className="page-content">
          {active === 'dashboard'
            ? <Dashboard onNavigate={navigate} role={profile?.role} allowedIds={sections.filter(({ id }) => (!configured || can(id, 'access')) && !(configured && profile?.role === 'user' && id === 'cash')).map(({ id }) => id)} />
            : active === 'partyhouse'
              ? <PartyHouse initialTab={partyTab} openEventId={eventIdFromUrl} />
              : <CurrentSection />}
        </div>
      </main>
      {feedback && <div className="action-feedback" role="alert">{feedback}</div>}
      {satelliteNotice && <div className="modal-backdrop" role="presentation">
        <section className="client-modal satellite-assignment-notice" role="alertdialog" aria-modal="true">
          <div className="modal-heading"><div><p className="eyebrow">CASSA SATELLITE</p><h2>Fondo affidato</h2></div></div>
          <p>Ti è stata affidata una cassa provvisoria di <strong>{new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(satelliteNotice.opening_balance || 0))}</strong>. Controlla l’importo prima di continuare.</p>
          <div className="modal-actions"><button className="primary-button" type="button" onClick={() => {
            localStorage.setItem(`satellite-cash-ack-${profile?.id}-${satelliteNotice.id}`, 'true');
            sessionStorage.setItem(`satellite-cash-ack-${profile?.id}-${satelliteNotice.id}`, 'true');
            setSatelliteNotice(null);
            window.dispatchEvent(new Event('satellite-cash-acknowledged'));
            navigate('cash');
          }}>OK, ho controllato</button></div>
        </section>
      </div>}
      {satelliteApprovalNotice && <div className="modal-backdrop" role="presentation">
        <section className="client-modal satellite-assignment-notice" role="alertdialog" aria-modal="true">
          <div className="modal-heading"><div><p className="eyebrow">CHIUSURA CASSA SATELLITE</p><h2>Conferma richiesta</h2></div></div>
          <p><strong>{satelliteApprovalNotice.operator_name}</strong> ha chiuso la cassa e chiede conferma per un totale di <strong>{new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(Number(satelliteApprovalNotice.opening_balance || 0) + (satelliteApprovalNotice.movements || []).reduce((sum, movement) => sum + (movement.direction === 'income' ? 1 : -1) * Number(movement.amount || 0), 0))}</strong>.</p>
          <div className="modal-actions"><button className="primary-button" type="button" onClick={() => {
            const id = satelliteApprovalNotice.id;
            localStorage.setItem(`satellite-approval-seen-${profile?.id}-${id}`, 'true');
            sessionStorage.setItem('cash-open-satellite-id', id);
            setSatelliteApprovalNotice(null);
            navigate('cash');
            window.setTimeout(() => window.dispatchEvent(new CustomEvent('open-satellite-review', { detail: id })), 50);
          }}>Apri per controllare</button><button className="secondary-button" type="button" onClick={() => {
            const id = satelliteApprovalNotice.id;
            localStorage.setItem(`satellite-approval-seen-${profile?.id}-${id}`, String(Date.now()));
            setSatelliteApprovalNotice(null);
          }}>Non mostrare più</button></div>
        </section>
      </div>}
    </div>
  );
}

export default App;
