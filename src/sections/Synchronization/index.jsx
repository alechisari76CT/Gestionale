import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Archive, Check, CheckCircle2, Clipboard, DatabaseBackup, KeyRound, RefreshCw, Settings2, X } from 'lucide-react';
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

function ConfigurationModal({ configuration, test, saving, onChange, onClose, onSave, onTest, onRegenerate }) {
  return <div className="modal-backdrop">
    <section className="client-modal synchronization-configuration-modal">
      <div className="modal-heading">
        <div><p className="eyebrow">CONFIGURAZIONE</p><h2>Configurazione Sincronizzazione</h2></div>
        <button type="button" className="icon-button" onClick={onClose} disabled={saving} aria-label="Chiudi"><X size={18} /></button>
      </div>
      <label className="synchronization-configuration-field">
        <span>URL Produzione</span>
        <input value={configuration.productionUrl || ''} onChange={(event) => onChange({ ...configuration, productionUrl: event.target.value })} placeholder="http://partyservice.it" />
      </label>
      <label className="synchronization-configuration-field">
        <span>Secret Pubblicazione</span>
        <div className="synchronization-secret-field">
          <input value={configuration.secret || ''} onChange={(event) => onChange({ ...configuration, secret: event.target.value })} autoComplete="off" spellCheck="false" />
          <button
            type="button"
            className="secondary-button"
            onClick={() => navigator.clipboard?.writeText(configuration.secret || '')}
            title="Copia"
          ><Clipboard size={15} /></button>
        </div>
      </label>
      <div className="synchronization-configuration-qr">
        {configuration.qrDataUrl && <img src={configuration.qrDataUrl} alt="Codice QR del secret di sincronizzazione" />}
        <div>
          <strong>Configurazione iniziale</strong>
          <p>Usa questo stesso segreto nella sezione Sincronizzazione sul PC e sul server. Il valore viene conservato cifrato ed esce dal dispositivo solo verso l’URL configurato.</p>
          <button type="button" className="secondary-button" onClick={onRegenerate} disabled={saving}>
            <RefreshCw size={14} /> Genera nuovo segreto
          </button>
        </div>
      </div>
      <div className="modal-actions">
        <button type="button" className="secondary-button" onClick={onTest} disabled={saving}>
          <Check size={15} /> Test Connessione
        </button>
        <button type="button" className="primary-button" onClick={onSave} disabled={saving || !configuration.productionUrl || !configuration.secret}>
          {saving ? 'Salvataggio...' : 'Salva'}
        </button>
      </div>
      {test && <div className={`synchronization-connection-result ${test.synchronizationAvailable ? 'success' : 'warning'}`}>
        <dl>
          <div><dt>Raggiungibile</dt><dd>{test.reachable ? 'Sì' : 'No'}</dd></div>
          <div><dt>Autenticato</dt><dd>{test.authenticated ? 'Sì' : 'No'}</dd></div>
          <div><dt>Configurato</dt><dd>{test.configured ? 'Sì' : 'No'}</dd></div>
          <div><dt>Health</dt><dd>{test.health?.status}</dd></div>
          <div><dt>Upload ticket</dt><dd>{test.uploadTicket?.reachable ? `Sì · ${test.uploadTicket.status}` : 'No'}</dd></div>
          <div><dt>Upload package</dt><dd>{test.uploadPackage?.reachable ? `Sì · ${test.uploadPackage.status}` : 'No'}</dd></div>
          <div><dt>Sincronizzazione</dt><dd>{test.synchronizationAvailable ? 'Disponibile' : 'Non disponibile'}</dd></div>
        </dl>
      </div>}
    </section>
  </div>;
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
  const [configurationDialog, setConfigurationDialog] = useState(false);
  const [configuration, setConfiguration] = useState({ productionUrl: '', secret: '', qrDataUrl: '' });
  const [configurationBusy, setConfigurationBusy] = useState(false);
  const [configurationTest, setConfigurationTest] = useState(null);
  const [releases, setReleases] = useState([]);

  const load = async () => {
    try {
      const saved = await api('/api/sync/configuration');
      setConfiguration(saved);
      const data = await api('/api/sync/status');
      setStatus(data);
      const releaseData = await api('/api/devops/releases').catch(() => ({ releases: [] }));
      setReleases(releaseData.releases || []);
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

  const saveConfiguration = async () => {
    setConfigurationBusy(true);
    setError('');
    try {
      const data = await api('/api/sync/configuration', {
        method: 'PUT',
        body: JSON.stringify({
          productionUrl: configuration.productionUrl,
          uploadSecret: configuration.secret,
        }),
      });
      setConfiguration(data.configuration);
      setMessage(data.message);
      await load();
      const connection = await api('/api/sync/configuration/test', { method: 'POST' });
      setConfigurationTest(connection);
      if (!connection.synchronizationAvailable) setConfigurationDialog(true);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setConfigurationBusy(false);
    }
  };

  const testConfiguration = async () => {
    setConfigurationBusy(true);
    setConfigurationTest(null);
    setError('');
    try {
      const data = await api('/api/sync/configuration/test', { method: 'POST' });
      setConfigurationTest(data);
      await load();
    } catch (testError) {
      setError(testError.message);
    } finally {
      setConfigurationBusy(false);
    }
  };

  const regenerateSecret = () => {
    const bytes = window.crypto.getRandomValues(new Uint8Array(32));
    const secret = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    setConfiguration((current) => ({ ...current, secret, qrDataUrl: '' }));
    setConfigurationTest(null);
  };

  const restoreWorkingRelease = async () => {
    const fallback = releases.find((release) => !release.isCurrent);
    if (!fallback) {
      setError('Non è disponibile una versione precedente da ripristinare.');
      return;
    }
    const password = window.prompt('Password amministratore per confermare il ripristino della versione funzionante:');
    if (!password) return;
    setConfigurationBusy(true);
    setError('');
    try {
      const preview = await api('/api/devops/rollbacks/preview', {
        method: 'POST',
        body: JSON.stringify({ releaseId: fallback.id }),
      });
      const challenge = await api('/api/devops/rollbacks/challenge', {
        method: 'POST',
        body: JSON.stringify({ releaseId: fallback.id, password }),
      });
      if (!window.confirm(`Ripristinare la versione precedente ${fallback.version || fallback.shortCommit}?`)) return;
      const result = await api(`/api/devops/rollbacks/${preview.job.id}`, {
        method: 'POST',
        body: JSON.stringify({
          challenge: challenge.challenge.challenge,
          confirmation: 'RIPRISTINA VERSIONE',
          understandSoftware: true,
          understandDatabase: true,
        }),
      });
      setMessage(`Ripristino avviato: ${result.job.id.slice(0, 8)}. La verifica finale verrà registrata nello storico.`);
      await load();
    } catch (restoreError) {
      setError(restoreError.message);
    } finally {
      setConfigurationBusy(false);
    }
  };

  useEffect(() => {
    if (!['admin', 'super_admin'].includes(profile?.role)) return undefined;
    load();
    api('/api/sync/configuration/test', { method: 'POST' })
      .then((result) => {
        setConfigurationTest(result);
        if (!result.synchronizationAvailable) setConfigurationDialog(true);
      })
      .catch((testError) => {
        setConfigurationDialog(true);
        setError(testError.message);
      });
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
    <section className="synchronization-configuration-summary">
      <div><KeyRound size={18} /><strong>Connessione Server</strong></div>
      <span>{status.remoteConfigured ? 'Configurata' : 'Da configurare'}</span>
      <button type="button" className="secondary-button" onClick={() => setConfigurationDialog(true)}>
        <Settings2 size={14} /> Configura
      </button>
      {status.jobs?.[0] && <small>
        Ultima sincronizzazione: {formatDate(status.jobs[0].createdAt)} · {status.jobs[0].status}
      </small>}
      {status.jobs?.find((job) => job.status === 'failed' || job.status === 'rolled_back') && <small>
        Ultimo errore: {status.jobs.find((job) => job.status === 'failed')?.errorMessage || 'Rollback automatico completato.'}
      </small>}
      <button
        type="button"
        className="secondary-button"
        onClick={restoreWorkingRelease}
        disabled={configurationBusy || profile?.role !== 'super_admin' || !releases.some((release) => !release.isCurrent)}
        title={profile?.role === 'super_admin' ? 'Ripristina la precedente versione stabile' : 'Operazione consentita solo al super amministratore'}
      >
        Ripristina Versione Funzionante
      </button>
    </section>
    {dialog && <OperationModal
      kind={dialog}
      busy={busy || activeJob(currentJob)}
      availability={status.localSideAvailable
        && status.remoteConfigured
        && configurationTest?.synchronizationAvailable === true}
      onClose={() => setDialog(null)}
      onStart={startSync}
    />}
    {configurationDialog && <ConfigurationModal
      configuration={configuration}
      test={configurationTest}
      saving={configurationBusy}
      onChange={setConfiguration}
      onClose={() => setConfigurationDialog(false)}
      onSave={saveConfiguration}
      onTest={testConfiguration}
      onRegenerate={regenerateSecret}
    />}
  </div>;
}
