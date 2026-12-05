import { Check, Search, UserRound, UsersRound } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

const TYPES = [
  { id: 'client', label: 'Cliente', icon: UsersRound },
  { id: 'supplier', label: 'Fornitore', icon: UserRound },
  { id: 'other', label: 'Altro' },
  { id: 'none', label: 'Nessuno' },
];

export default function SupplierPicker({
  suppliers = [], clients = [], type = 'supplier', value, name, onChange,
  error, disabled, recent = [], direction = 'expense',
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const options = useMemo(() => type === 'client'
    ? clients.map((client) => ({ id: `client:${client.id}`, company: `${client.surname} ${client.name}`.trim(), group: 'Cliente', phone: client.phone1 }))
    : suppliers, [type, clients, suppliers]);
  const filtered = useMemo(() => options
    .filter((item) => `${item.company} ${item.group} ${item.phone || ''}`.toLocaleLowerCase('it').includes(query.toLocaleLowerCase('it')))
    .sort((a, b) => Number(recent.includes(b.id)) - Number(recent.includes(a.id)))
    .slice(0, 8), [options, query, recent]);
  const selected = options.find((item) => item.id === value);

  useEffect(() => {
    if (!value) {
      setQuery('');
      setOpen(false);
      setActiveIndex(0);
    }
  }, [value, type]);

  const choose = (item) => {
    onChange({ type, id: item.id, name: item.company });
    setQuery(item.company);
    setOpen(false);
    setActiveIndex(0);
  };
  const keyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActiveIndex((index) => Math.min(index + 1, Math.max(0, filtered.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open && filtered[activeIndex]) {
      event.preventDefault();
      choose(filtered[activeIndex]);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  };

  return <section className="movement-supplier-section">
    <div className="movement-section-heading"><div><span>CONTROPARTE</span><strong>{direction === 'income' ? 'Chi effettua l’incasso' : 'Destinatario o origine del movimento'}</strong></div>{type !== 'none' && selected && <span className="movement-selected-chip">{selected.company}</span>}</div>
    <div className="movement-counterparty-types" role="radiogroup" aria-label="Tipo controparte">
      {TYPES.map(({ id, label, icon: Icon }) => <button type="button" role="radio" aria-checked={type === id} key={id} className={type === id ? 'active' : ''} onClick={() => onChange({ type: id, id: '', name: '' })} disabled={disabled}>{Icon && <Icon size={14} />}{label}</button>)}
    </div>
    {type === 'none' && <div className="movement-empty-state movement-counterparty-none">Nessuna controparte associata.</div>}
    {type === 'other' && <label className={`movement-other-counterparty${error ? ' invalid' : ''}`}>Descrizione controparte<input data-movement-field="counterpartyId" value={name || ''} onChange={(event) => onChange({ type, id: 'other', name: event.target.value })} disabled={disabled} placeholder="Es. rimborso, corrispettivo generico..." /></label>}
    {(type === 'client' || type === 'supplier') && <div className={`movement-supplier-search movement-autocomplete${open ? ' open' : ''}${error ? ' invalid' : ''}`}><Search size={17} /><input ref={inputRef} data-movement-field="counterpartyId" value={query || (!open ? selected?.company || '' : '')} onFocus={() => { setOpen(true); if (!query && selected) setQuery(''); }} onChange={(event) => { setQuery(event.target.value); setOpen(true); setActiveIndex(0); }} onKeyDown={keyDown} placeholder={type === 'client' ? 'Cerca cliente...' : 'Cerca fornitore o servizio...'} aria-label="Cerca controparte" disabled={disabled || !options.length} autoComplete="off" aria-expanded={open} />
      {open && options.length > 0 && <div className="movement-autocomplete-list" role="listbox">
        {!query && recent.length > 0 && <div className="movement-autocomplete-caption">Recenti</div>}
        {filtered.map((item, index) => <button type="button" role="option" aria-selected={item.id === value} key={item.id} className={`${index === activeIndex ? 'active ' : ''}${item.id === value ? 'selected' : ''}`} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)} disabled={disabled}><span><strong>{item.company}</strong><small>{item.phone ? `${item.group} · ${item.phone}` : item.group}{recent.includes(item.id) ? ' · Recente' : ''}</small></span>{item.id === value && <Check size={15} />}</button>)}
        {!filtered.length && <p>Nessun risultato per “{query}”.</p>}
      </div>}
    </div>}
    {(type === 'client' || type === 'supplier') && !options.length && <div className="movement-empty-state">{type === 'client' ? 'Nessun cliente disponibile.' : 'Nessun fornitore disponibile.'}</div>}
    {error && <small className="movement-field-error">{error}</small>}
  </section>;
}
