import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  CalendarClock,
  Check,
  CircleAlert,
  ClipboardCheck,
  Plus,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';

const TASKS_KEY = 'management-tasks';
const todayKey = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

function readTasks() {
  try {
    const value = JSON.parse(localStorage.getItem(TASKS_KEY) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function TaskModal({ onClose, onSave }) {
  const [form, setForm] = useState({ title: '', responsible: '', sector: '', dueDate: todayKey(), notes: '' });
  const update = (event) => setForm({ ...form, [event.target.name]: event.target.value });
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="client-modal" role="dialog" aria-modal="true" onMouseDown={(event) => event.stopPropagation()}>
        <div className="modal-heading"><div><p className="eyebrow">NUOVA ATTIVITÀ</p><h2>Compito</h2></div><button className="icon-button" onClick={onClose} aria-label="Chiudi"><X size={19} /></button></div>
        <form onSubmit={(event) => { event.preventDefault(); onSave(form); }}>
          <div className="form-grid">
            <label className="full-width">Compito *<input name="title" value={form.title} onChange={update} placeholder="Descrivi l’attività" required autoFocus /></label>
            <label>Responsabile *<input name="responsible" value={form.responsible} onChange={update} placeholder="Nome responsabile" required /></label>
            <label>Settore *<input name="sector" value={form.sector} onChange={update} placeholder="Es. PartyHouse, Magazzino..." required /></label>
            <label>Data / scadenza *<input name="dueDate" type="date" value={form.dueDate} onChange={update} required /></label>
            <label className="full-width">Note<textarea name="notes" value={form.notes} onChange={update} rows="3" placeholder="Dettagli aggiuntivi..." /></label>
          </div>
          <div className="modal-actions"><button className="secondary-button" type="button" onClick={onClose}>Annulla</button><button className="primary-button" type="submit"><Plus size={16} /> Aggiungi compito</button></div>
        </form>
      </section>
    </div>
  );
}

function Tasks() {
  const [tasks, setTasks] = useState(readTasks);
  const [activeView, setActiveView] = useState('today');
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(false);
  const today = todayKey();

  useEffect(() => localStorage.setItem(TASKS_KEY, JSON.stringify(tasks)), [tasks]);

  const pending = useMemo(() => tasks.filter((task) => !task.completedAt), [tasks]);
  const urgent = pending.filter((task) => task.dueDate <= today);
  const visibleTasks = tasks.filter((task) => {
    if (activeView === 'today' && task.completedAt) return false;
    if (activeView === 'archive' && !task.completedAt) return false;
    return `${task.title} ${task.responsible} ${task.sector}`.toLocaleLowerCase('it').includes(search.toLocaleLowerCase('it'));
  }).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const complete = (task) => {
    setTasks((items) => items.map((item) => item.id === task.id ? { ...item, completedAt: new Date().toISOString() } : item));
  };

  const restore = (task) => {
    setTasks((items) => items.map((item) => item.id === task.id ? { ...item, completedAt: null } : item));
  };

  const add = (form) => {
    setTasks((items) => [...items, { ...form, id: randomUUID(), createdAt: new Date().toISOString(), completedAt: null }]);
    setModal(false);
  };

  return (
    <div className="tasks-page section-page">
      <div className="partyhouse-heading tasks-heading"><div className="section-hero-icon"><ClipboardCheck size={30} /></div><div><p className="eyebrow">ATTIVITÀ E SCADENZE</p><h1>Compiti</h1><p>Organizza le attività del giorno senza perdere quelle rimaste aperte.</p></div></div>
      {urgent.length > 0 && <div className="tasks-alert"><CircleAlert size={20} /><div><strong>{urgent.length} {urgent.length === 1 ? 'compito richiede' : 'compiti richiedono'} attenzione</strong><span>Verifica attività di oggi e scadute prima di proseguire.</span></div></div>}
      <div className="tasks-toolbar"><div className="section-tabs"><button className={activeView === 'today' ? 'active' : ''} onClick={() => setActiveView('today')}><CalendarClock size={17} /> Da fare <span>{pending.length}</span></button><button className={activeView === 'archive' ? 'active' : ''} onClick={() => setActiveView('archive')}><Archive size={17} /> Archivio</button></div><button className="primary-button" onClick={() => setModal(true)}><Plus size={17} /> Nuovo compito</button></div>
      <section className="clients-folder tasks-folder">
        <div className="table-toolbar"><div className="search-field"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cerca compito, responsabile o settore..." /></div></div>
        <div className="tasks-list">
          {visibleTasks.map((task) => {
            const overdue = !task.completedAt && task.dueDate < today;
            const dueToday = !task.completedAt && task.dueDate === today;
            return <article key={task.id} className={`${overdue ? 'overdue' : ''} ${dueToday ? 'today' : ''} ${task.completedAt ? 'completed' : ''}`}>
              <button className="task-check" onClick={() => task.completedAt ? restore(task) : complete(task)} aria-label={task.completedAt ? `Ripristina ${task.title}` : `Completa ${task.title}`}>{task.completedAt && <Check size={15} />}</button>
              <div className="task-main"><strong>{task.title}</strong>{task.notes && <small>{task.notes}</small>}<div><span><UserRound size={12} />{task.responsible}</span><span>{task.sector}</span></div></div>
              <div className="task-date"><CalendarClock size={14} /><span>{new Date(`${task.dueDate}T12:00:00`).toLocaleDateString('it-IT')}</span>{overdue && <strong>Scaduto</strong>}{dueToday && <strong>Oggi</strong>}{task.completedAt && <strong>Archivio</strong>}</div>
              {task.completedAt && <button className="task-delete" onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id))} aria-label={`Elimina ${task.title}`}><Trash2 size={14} /></button>}
            </article>;
          })}
        </div>
        {!visibleTasks.length && <div className="clients-empty"><div><ClipboardCheck size={25} /></div><strong>{activeView === 'archive' ? 'Archivio vuoto' : 'Nessun compito da svolgere'}</strong><p>{activeView === 'archive' ? 'I compiti completati compariranno qui.' : 'I compiti non completati resteranno visibili fino alla loro chiusura.'}</p></div>}
      </section>
      {modal && <TaskModal onClose={() => setModal(false)} onSave={add} />}
    </div>
  );
}

export default Tasks;
import { randomUUID } from '../../uuid';
