import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Archive, CheckCircle2, CloudDownload, DatabaseBackup, RefreshCw, X } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../auth';

const formatDate = (value) => value ? new Date(value).toLocaleString('it-IT') : '—';
const activeJob = (job) => ['queued', 'running'].includes(job?.status);
const directionCopy = {
  application: {
    title: 'Aggiorna Applicazione',
    'pc-to-server': {
      title: 'PC → Server',
      description: 'La versione del programma presente sul PC viene pubblicata online.',
      steps: ['Backup automatico', 'Aggiornamento applicazione', 'Verifica completamento', 'Conferma finale'],
    },
    'server-to-pc': {
      title: 'Server → PC',
      description: 'La versione online del programma viene scaricata sul PC.',
      steps: ['Backup automatico', 'Download applicazione', 'Aggiornamento copia locale', 'Verifica completamento', 'Conferma finale'],
    },
  },
  archives: {
    title: 'Aggiorna Archivi',
    'pc-to-server': {
      title: 'PC → Server',
      description: 'Gli archivi presenti sul PC sostituiscono quelli online.',
      steps: ['Backup automatico', 'Esportazione dati locali', 'Importazione sul server', 'Verifica integrità', 'Conferma finale'],
    },
    'server-to-pc': {
      title: 'Server → PC',
      description: 'Gli archivi presenti online sostituiscono quelli locali.',
      steps: ['Backup automatico', 'Esportazione dati server', 'Download dati', 'Ripristino locale', 'Verifica integrità', 'Conferma finale'],
    },
  },
};

function OperationModal({ kind, onClose, onStart, busy, availability }) {
  const definition = directionCopy[kind];
  return <div className="modal-backdrop">
    <section className="client-modal synchronization-modal">
      <div className="modal-heading">
        <div><p className="eyebrow">SINCRONIZZAZIONE</p><h2>{definition.title}</h2></div>
        <button type="button" className="icon-button" onClick={onClose} disabled={busy} aria-label="Chiudi"><X size={18} /></button>
      </div>
      <div className="synchronization-directions">
        {['pc-to-server', 'server-to-pc'].map((direction) => {
          const item = definition[direction];
          const DirectionIcon = direction === 'pc-to-server' ? ArrowUp : ArrowDown;
          return <article key={direction}>
            <div className="synchronization-direction-heading">
              <span><DirectionIcon size={20} /></span>
              <div><h3>{item.title}</h3><p>{item.description}</p></div>
            </div>
            <ol>{item.steps.map((step) => <li key={step}><CheckCircle2 size={14} /> {step}</li>)}</ol>
            <button
              type="button"
              className="primary-button"
              disabled={busy || !availability}
              onClick={() => onStart(direction)}
            >
              {busy ? 'Operazione in corso...' : item.title}
            </button>
          </article>;
        })}
      </div>
      {!availability && <div className="synchronization-note">
        Questa operazione va avviata dalla copia del gestionale installata sul PC.
      </div>}
      <small className="synchronization-safety">
        Prima di ogni operazione viene creato un backup automatico. Se il backup non è utilizzabile, la procedura si interrompe senza modificare dati o software.
      </small>
    </section>
  </div>;
}

function ProgressPanel({ job, events }) {
  if (!job) return null;
  const status = job.status === 'succeeded'
    ? 'Completato'
    : job.status === 'failed'
      ? 'Interrotto'
      : 'In corso';
  return <section className="synchronization-progress" aria-live="polite">
    <div>
      <strong>{directionCopy[job.kind]?.title || 'Sincronizzazione'}</strong>
      <span className={job.status}>{status}</span>
    </div>
    <div className="synchronization-progress-bar"><i style={{ width: `${job.progressPercent || 0}%` }} /></div>
    <p>{job.status === 'failed' ? job.errorMessage : `Passaggio: ${job.currentStep || 'preparazione'}`}</p>
    <div className="synchronization-events">
      {events.map((event) => <div className={event.level} key={event.id}>
        <time>{new Date(event.createdAt).toLocaleTimeString('it-IT')}</time>
        <span>{event.message}</span>
      </div>)}
    </div>
  </section>;
}

export default function Synchronization() {
  const { profile } = useAuth();
  const [status, setStatus] = useState({ backups: [], jobs: [], localSideAvailable: false, remoteConfigured: false });
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);
  const [currentJob, setCurrentJob] = useState(null);
  const [events, setEvents] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const data = await api('/api/sync/status');
      setStatus(data);
      const latest = data.jobs?.[0] || null;
      if (latest && (!currentJob || latest.id === currentJob.id)) {
        setCurrentJob(latest);
        const detail = await api(`/api/sync/${latest.id}`).catch(() => null);
        if (detail?.events) setEvents(detail.events);
      }
    } catch (loadError) {
      setError(loadError.message);
    }
  };

  useEffect(() => {
    if (!['admin', 'super_admin'].includes(profile?.role)) return undefined;
    load();
    const timer = window.setInterval(load, 10000);
    return () => window.clearInterval(timer);
  }, [profile?.role]);

  useEffect(() => {
    if (!activeJob(currentJob)) return undefined;
    const refresh = async () => {
      const data = await api(`/api/sync/${currentJob.id}`).catch(() => null);
      if (!data) return;
      setCurrentJob(data.job);
      setEvents(data.events || []);
      if (data.job.status === 'succeeded') {
        setMessage('Operazione completata e verificata correttamente.');
        setDialog(null);
      } else if (data.job.status === 'failed') {
        setError(data.job.errorMessage || 'Operazione non completata.');
      }
    };
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, [currentJob?.id, currentJob?.status]);

  if (!['admin', 'super_admin'].includes(profile?.role)) {
    return <section className="settings-card"><div className="warehouse-empty"><RefreshCw size={28} /><strong>Area riservata</strong><p>Sincronizzazione disponibile esclusivamente agli amministratori.</p></div></section>;
  }

  const runBackup = async () => {
    if (!window.confirm('Vuoi eseguire un backup completo e verificare che sia ripristinabile?')) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api('/api/sync/backup', { method: 'POST' });
      setMessage(`${data.message} Data: ${formatDate(data.backup.createdAt)}.`);
      await load();
    } catch (backupError) {
      setError(backupError.message);
    } finally {
      setBusy(false);
    }
  };

  const startSync = async (direction) => {
    if (!dialog) return;
    const confirmed = window.confirm(
      `Vuoi avviare ${directionCopy[dialog][direction].title}? Prima dell’operazione verrà creato un backup automatico.`,
    );
    if (!confirmed) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const data = await api('/api/sync/start', {
        method: 'POST',
        body: JSON.stringify({ kind: dialog, direction }),
      });
      setCurrentJob(data.job);
      setEvents([]);
    } catch (syncError) {
      setError(syncError.message);
    } finally {
      setBusy(false);
    }
  };

  const latestBackup = status.backups?.[0];
  return <div className="section-page synchronization-page">
    <div className="partyhouse-heading warehouse-heading">
      <div className="section-hero-icon"><RefreshCw size={29} /></div>
      <div>
        <p className="eyebrow">AMMINISTRAZIONE</p>
        <h1>SINCRONIZZAZIONE</h1>
        <p>Proteggi i dati e mantieni allineate le copie del gestionale.</p>
      </div>
    </div>
    {error && <div className="form-error">{error}</div>}
    {message && <div className="form-success">{message}</div>}
    <div className="synchronization-grid">
      <article className="synchronization-card">
        <span className="synchronization-icon"><DatabaseBackup size={28} /></span>
        <p className="eyebrow">BACKUP</p>
        <h2>Proteggi gli archivi</h2>
        <p>Crea una copia completa, la conserva nello storico e ne verifica realmente il ripristino.</p>
        <strong className="synchronization-last">Ultimo backup: {formatDate(latestBackup?.createdAt)}</strong>
        <button type="button" className="primary-button" disabled={busy || activeJob(currentJob)} onClick={runBackup}>
          💾 Esegui Backup
        </button>
      </article>
      <article className="synchronization-card">
        <span className="synchronization-icon"><RefreshCw size={28} /></span>
        <p className="eyebrow">SOFTWARE</p>
        <h2>Aggiorna Applicazione</h2>
        <p>Allinea il programma senza copiare database, archivi o dati utenti.</p>
        <button type="button" className="primary-button" disabled={busy || activeJob(currentJob)} onClick={() => setDialog('application')}>
          🔄 Aggiorna Applicazione
        </button>
      </article>
      <article className="synchronization-card">
        <span className="synchronization-icon"><Archive size={28} /></span>
        <p className="eyebrow">ARCHIVI</p>
        <h2>Aggiorna Archivi</h2>
        <p>Sostituisce gli archivi nella direzione scelta dopo una verifica preventiva.</p>
        <button type="button" className="primary-button" disabled={busy || activeJob(currentJob)} onClick={() => setDialog('archives')}>
          📦 Aggiorna Archivi
        </button>
      </article>
    </div>
    <ProgressPanel job={currentJob} events={events} />
    {dialog && <OperationModal
      kind={dialog}
      busy={busy || activeJob(currentJob)}
      availability={status.localSideAvailable && status.remoteConfigured}
      onClose={() => setDialog(null)}
      onStart={startSync}
    />}
  </div>;
}
