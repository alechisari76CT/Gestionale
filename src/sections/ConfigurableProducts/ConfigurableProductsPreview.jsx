import { useEffect, useState } from 'react';
import { Edit3, Image as ImageIcon, PackagePlus, Plus, Save, Shapes, Trash2, Upload, X } from 'lucide-react';
import { api } from '../../api';
import { useAuth } from '../../auth';
import PersonalizationsPreview from './PersonalizationsPreview';

const money = (value) => Number(value || 0).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });

const newProduct = () => ({
  name: '',
  code: '',
  category: '',
  categoryId: null,
  productType: 'CONFIGURABLE',
  description: '',
  active: true,
  images: [],
  shapes: [],
  materials: [],
  finishes: [],
  techniques: [],
  configurationParameters: [],
  configurationDefaults: { minimumQuantity: 1, maximumQuantity: null, quantityMultiple: 1, standardWorkingDays: 5, urgentAvailable: false, urgentWorkingDays: 3, urgentSurchargeType: 'percentage', urgentSurchargeValue: 0, optionPrices: {} },
  feasibilityRules: {},
  defaultShape: '',
  defaultMaterial: '',
  defaultTechnique: '',
  materialFinishes: {},
  compatibility: {},
  extras: [],
  personalizations: [],
  catalogOffers: [],
  productionRules: [],
  costComponents: [],
});

const normalize = (product) => ({
  ...newProduct(),
  ...product,
  images: product.images || [],
  shapes: product.shapes || [],
  materials: product.materials || [],
  finishes: product.finishes || [],
  techniques: product.techniques || [],
  configurationParameters: product.configurationParameters || [],
  configurationDefaults: { ...newProduct().configurationDefaults, ...(product.configurationDefaults || {}) },
  feasibilityRules: product.feasibilityRules || {},
  materialFinishes: product.materialFinishes || {},
  compatibility: product.compatibility || {},
  extras: product.extras || [],
  personalizations: product.personalizations || [],
  catalogOffers: product.catalogOffers || [],
  productionRules: product.productionRules || [],
  costComponents: product.costComponents || [],
});

const optionPriceKey = (type, value) => `${type}:${value}`;
const configurationBasePrice = (product, configuration) => {
  const values = [
    ['shape', configuration.shape], ['material', configuration.material],
    ['finish', configuration.finish], ['technique', configuration.technique],
    ...(product.configurationParameters || []).map((parameter) => [parameter.code, configuration.selectedParameters?.[parameter.code]]),
  ];
  return values.reduce((sum, [type, value]) => sum + Number(product.configurationDefaults?.optionPrices?.[optionPriceKey(type, value)] || 0), 0);
};
const offerDefaults = (product) => ({
  shape: product.productType === 'CONFIGURABLE' ? product.shapes[0] || '' : '',
  material: product.productType === 'CONFIGURABLE' ? product.materials[0] || '' : '',
  finish: '',
  technique: product.productType === 'CONFIGURABLE' ? product.techniques[0] || '' : '',
  selectedParameters: Object.fromEntries((product.configurationParameters || []).map((parameter) => [
    parameter.code, parameter.values?.[0] || '',
  ])),
  minimumQuantity: Number(product.configurationDefaults?.minimumQuantity || 1),
  maximumQuantity: product.configurationDefaults?.maximumQuantity ?? null,
  quantityMultiple: Number(product.configurationDefaults?.quantityMultiple || 1),
  standardWorkingDays: Number(product.configurationDefaults?.standardWorkingDays || 0),
  urgentAvailable: Boolean(product.configurationDefaults?.urgentAvailable),
  urgentWorkingDays: Number(product.configurationDefaults?.urgentWorkingDays || 0),
  urgentSurchargeType: product.configurationDefaults?.urgentSurchargeType || 'percentage',
  urgentSurchargeValue: Number(product.configurationDefaults?.urgentSurchargeValue || 0),
  priceTiers: [{ minimumQuantity: Number(product.configurationDefaults?.minimumQuantity || 1), maximumQuantity: product.configurationDefaults?.maximumQuantity ?? null, unitPrice: 0 }],
  deliveryTiers: [],
  configurationImage: null,
  autoPrice: true,
});

function OptionSection({ title, items, onChange, placeholder, suggestions = [], onCreate }) {
  const [draft, setDraft] = useState('');
  const add = async () => {
    const value = draft.trim();
    if (!value || items.some((item) => item.toLocaleLowerCase('it') === value.toLocaleLowerCase('it'))) return;
    await onCreate?.(value);
    onChange([...items, value]);
    setDraft('');
  };
  return <section className="catalog-product-option-section">
    <div><h3>{title}</h3><span>{items.length} elementi</span></div>
    <div className="catalog-product-chips">{items.map((item) => <span key={item}>{item}<button type="button" onClick={() => onChange(items.filter((entry) => entry !== item))}><X size={12} /></button></span>)}</div>
    <div className="catalog-product-option-add"><input list={`suggestions-${title.replace(/\W+/g, '-')}`} value={draft} placeholder={placeholder} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} /><datalist id={`suggestions-${title.replace(/\W+/g, '-')}`}>{suggestions.map((suggestion) => <option key={suggestion} value={suggestion} />)}</datalist><button type="button" className="secondary-button" onClick={add} disabled={!draft.trim()}><Plus size={14} /> Aggiungi</button></div>
  </section>;
}

function MaterialOptionSection({ items, options, onCreate, onChange }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const add = async (name) => {
    const value = name.trim();
    if (!value) return;
    setSaving(true);
    setError('');
    try {
      await onCreate(value);
      onChange([...new Set([...items, value])]);
      setDraft('');
    } catch (addError) {
      setError(addError.message);
    } finally {
      setSaving(false);
    }
  };
  return <section className="catalog-product-option-section catalog-material-selector">
    <div><h3>Materiali</h3><span>{items.length} selezionati</span></div>
    <div className="catalog-material-list">{options.map((material) => <label key={material.id} className={items.includes(material.name) ? 'selected' : ''}>
      <input type="checkbox" checked={items.includes(material.name)} onChange={(event) => onChange(event.target.checked ? [...items, material.name] : items.filter((item) => item !== material.name))} />
      <span>{material.name}</span>
    </label>)}</div>
    {!options.length && <p>Nessun materiale in Impostazioni. Aggiungine uno qui sotto.</p>}
    <div className="catalog-product-option-add"><input value={draft} placeholder="Nuovo materiale" onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(draft); } }} /><button type="button" className="secondary-button" onClick={() => add(draft)} disabled={!draft.trim() || saving}><Plus size={14} /> {saving ? 'Aggiunta...' : 'Crea materiale'}</button></div>
    {error && <div className="form-error">{error}</div>}
  </section>;
}

function ProcessOptionSection({ items, options, onCreate, onChange }) {
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const add = async () => {
    const value = draft.trim();
    if (!value) return;
    setSaving(true);
    try {
      await onCreate(value);
      onChange([...new Set([...items, value])]);
      setDraft('');
    } finally {
      setSaving(false);
    }
  };
  return <section className="catalog-product-option-section catalog-material-selector">
    <div><h3>Lavorazioni</h3><span>{items.length} selezionate</span></div>
    <div className="catalog-material-list">{options.filter((process) => process.active !== false).map((process) => <label key={process.id} className={items.includes(process.name) ? 'selected' : ''}>
      <input type="checkbox" checked={items.includes(process.name)} onChange={(event) => onChange(event.target.checked ? [...items, process.name] : items.filter((item) => item !== process.name))} />
      <span>{process.name}</span>
    </label>)}</div>
    {!options.length && <p>Nessuna lavorazione in Impostazioni. Aggiungine una qui sotto.</p>}
    <div className="catalog-product-option-add"><input value={draft} placeholder="Nuova lavorazione" onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} /><button type="button" className="secondary-button" onClick={add} disabled={!draft.trim() || saving}><Plus size={14} /> {saving ? 'Aggiunta...' : 'Crea lavorazione'}</button></div>
  </section>;
}

function RequiredMachinesEditor({ product, onChange }) {
  const [machines, setMachines] = useState([]);
  useEffect(() => {
    api('/api/laboratory/machines').then(({ machines: items }) => setMachines(items || [])).catch(() => {});
  }, []);
  const rows = [
    ...product.materials.map((name) => ({ key: `materiale:${name}`, type: 'Materiale', name })),
    ...product.techniques.map((name) => ({ key: `lavorazione:${name}`, type: 'Lavorazione', name })),
  ];
  const toggle = (rowKey, machineId, checked) => {
    const current = product.feasibilityRules?.[rowKey] || [];
    onChange({
      feasibilityRules: {
        ...(product.feasibilityRules || {}),
        [rowKey]: checked ? [...new Set([...current, machineId])] : current.filter((id) => id !== machineId),
      },
    });
  };
  const selectedCount = (rowKey) => product.feasibilityRules?.[rowKey]?.length || 0;
  return <section className="catalog-product-editor-section required-machines-editor">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">MACCHINARI NECESSARI</p><h2>Compatibilità configurazione</h2><p>Una spunta indica una macchina alternativa valida. Ogni riga deve avere almeno una macchina disponibile.</p></div></div>
    {!machines.length && <div className="warehouse-empty"><Shapes size={28} /><strong>Nessun macchinario configurato</strong><p>Crea prima i macchinari nella scheda Laboratorio → Macchinari.</p></div>}
    {!!machines.length && !!rows.length && <div className="required-machines-scroll"><table>
      <thead><tr><th>Requisito</th>{machines.map((machine) => <th key={machine.id}><strong>{machine.name}</strong><span className={`machine-state-${machine.status}`}>{machine.status === 'available' ? 'Disponibile' : 'Non disponibile'}</span></th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.key}>
        <th><span>{row.type}</span><strong>{row.name}</strong><small>{selectedCount(row.key)} alternative</small></th>
        {machines.map((machine) => <td key={machine.id}><label><input type="checkbox" checked={Boolean(product.feasibilityRules?.[row.key]?.includes(machine.id))} onChange={(event) => toggle(row.key, machine.id, event.target.checked)} /><span className="sr-only">{row.name} su {machine.name}</span></label></td>)}
      </tr>)}</tbody>
    </table></div>}
    {!rows.length && <p>Aggiungi materiali e lavorazioni per generare le righe.</p>}
  </section>;
}

function CollapsibleCatalogSection({ title, summary, tone = 'green', defaultOpen = false, children }) {
  return <details className={`catalog-collapse catalog-collapse-${tone}`} open={defaultOpen || undefined}>
    <summary><span><strong>{title}</strong><small>{summary}</small></span><b>Mostra / Nascondi</b></summary>
    <div className="catalog-collapse-content">{children}</div>
  </details>;
}

function ImageEditor({ images, onChange }) {
  const readImages = (files, replaceMain = false) => {
    const valid = [...files].filter((file) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 2 * 1024 * 1024);
    Promise.all(valid.map((file) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => resolve({
        id: randomUUID(),
        name: file.name,
        type: file.type,
        size: file.size,
        data: String(reader.result),
      });
      reader.readAsDataURL(file);
    }))).then((loaded) => {
      if (!loaded.length) return;
      onChange(replaceMain ? [...loaded.slice(0, 1), ...images.slice(1)] : [...images, ...loaded]);
    });
  };
  const main = images[0];
  return <section className="catalog-product-images">
    <div className="catalog-product-main-image">
      {main?.data ? <img src={main.data} alt="Immagine principale" /> : <><ImageIcon size={34} /><span>Nessuna immagine principale</span></>}
      <label><Upload size={14} /> {main ? 'Sostituisci immagine' : 'Carica immagine principale'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => readImages(event.target.files || [], true)} /></label>
    </div>
    <div className="catalog-product-gallery">
      <div><strong>Galleria immagini</strong><label><Plus size={14} /> Aggiungi<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => readImages(event.target.files || [])} /></label></div>
      <div>{images.map((image, index) => <article key={image.id || `${image.name}-${index}`}>
        <img src={image.data} alt={image.name} />
        <span>{index === 0 ? 'Principale' : image.name}</span>
        <div>{index > 0 && <button type="button" onClick={() => onChange([image, ...images.filter((_, itemIndex) => itemIndex !== index)])}>Principale</button>}<button type="button" className="danger" onClick={() => onChange(images.filter((_, itemIndex) => itemIndex !== index))}>Rimuovi</button></div>
      </article>)}</div>
      {!images.length && <p>JPG, PNG o WEBP fino a 2 MB per immagine.</p>}
    </div>
  </section>;
}

function ExtrasEditor({ extras, onChange }) {
  const update = (index, changes) => onChange(extras.map((extra, itemIndex) => itemIndex === index ? { ...extra, ...changes } : extra));
  return <section className="catalog-product-editor-section">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">EXTRA</p><h2>Opzioni aggiuntive</h2></div><button type="button" className="secondary-button" onClick={() => onChange([...extras, { code: `extra-${extras.length + 1}`, label: 'Nuovo extra', salePrice: 0, quantityBased: false, required: false, active: true }])}><Plus size={14} /> Aggiungi extra</button></div>
    {!extras.length && <p>Nessun extra configurato.</p>}
    <div className="catalog-product-extra-list">{extras.map((extra, index) => <article key={extra.id || index}>
      <label>Nome<input value={extra.label} onChange={(event) => update(index, { label: event.target.value })} /></label>
      <label>Codice<input value={extra.code} onChange={(event) => update(index, { code: event.target.value })} /></label>
      <label>Prezzo<input type="number" min="0" step=".01" value={extra.salePrice || 0} onChange={(event) => update(index, { salePrice: Number(event.target.value || 0) })} /></label>
      <label className="form-checkbox"><input type="checkbox" checked={Boolean(extra.quantityBased)} onChange={(event) => update(index, { quantityBased: event.target.checked })} /><span>Per pezzo</span></label>
      <label className="form-checkbox"><input type="checkbox" checked={Boolean(extra.required)} onChange={(event) => update(index, { required: event.target.checked })} /><span>Obbligatorio</span></label>
      <button type="button" className="icon-button danger" onClick={() => onChange(extras.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={14} /></button>
    </article>)}</div>
  </section>;
}

function ConfigurationRules({ product, onChange }) {
  const setMaterialTechnique = (material, technique, enabled) => onChange({
    compatibility: {
      ...product.compatibility,
      [material]: { ...product.compatibility?.[material], [technique]: enabled },
    },
  });
  const setMaterialFinish = (material, finish, enabled) => {
    const current = product.materialFinishes?.[material] || [];
    onChange({
      materialFinishes: {
        ...product.materialFinishes,
        [material]: enabled ? [...new Set([...current, finish])] : current.filter((item) => item !== finish),
      },
    });
  };
  const parameterDimensions = (product.configurationParameters || []).filter((parameter) => parameter.values?.length);
  const parameterCombinations = parameterDimensions.length
    ? parameterDimensions.reduce((combinations, parameter) => combinations.flatMap((combination) =>
      parameter.values.map((value) => ({ ...combination, [parameter.code]: value }))), [{}])
    : [{}];
  const configurations = [];
  product.shapes.forEach((shape) => {
    product.materials.forEach((material) => {
      const finishes = product.materialFinishes?.[material]?.length ? product.materialFinishes[material] : [''];
      const techniques = product.techniques.filter((technique) => product.compatibility?.[material]?.[technique] !== false);
      finishes.forEach((finish) => techniques.forEach((technique) =>
        parameterCombinations.forEach((parameters) => configurations.push({
          shape, material, finish, technique, selectedParameters: parameters,
        }))));
    });
  });
  return <section className="catalog-product-editor-section">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">REGOLE CONFIGURAZIONE</p><h2>Compatibilità e combinazioni</h2><p>Le regole sotto escludono solo le combinazioni non vendibili. Non creano lavorazioni.</p></div><span>{configurations.length} combinazioni valide</span></div>
    <div className="catalog-rules-grid">
      <div>
        <h3>Lavorazioni ammesse per materiale</h3>
        <p>Deseleziona le lavorazioni non compatibili con il materiale.</p>
        <div className="catalog-rule-matrix" style={{ gridTemplateColumns: `repeat(${Math.max(1, product.techniques.length + 1)}, minmax(110px, 1fr))` }}>
          <strong>Materiale</strong>{product.techniques.map((technique) => <strong key={technique}>{technique}</strong>)}
          {product.materials.map((material) => <div className="catalog-rule-row" key={material}>
            <b>{material}</b>{product.techniques.map((technique) => <label key={technique}><input type="checkbox" checked={product.compatibility?.[material]?.[technique] !== false} onChange={(event) => setMaterialTechnique(material, technique, event.target.checked)} /><span>{product.compatibility?.[material]?.[technique] === false ? 'No' : 'Sì'}</span></label>)}
          </div>)}
        </div>
        {!product.materials.length && <div className="catalog-rule-empty">Aggiungi almeno un materiale per impostare le lavorazioni ammesse.</div>}
        {!!product.materials.length && !product.techniques.length && <div className="catalog-rule-empty">Aggiungi almeno una lavorazione per creare la matrice.</div>}
        <small>Le nuove lavorazioni sono compatibili con tutti i materiali fino a esclusione esplicita.</small>
      </div>
      <div>
        <h3>Colori/Finiture ammessi per materiale</h3>
        <p>Se non selezioni finiture, il materiale è valido senza finitura.</p>
        <div className="catalog-finish-rules">{product.materials.map((material) => <article key={material}><strong>{material}</strong><div>{product.finishes.map((finish) => <label key={finish}><input type="checkbox" checked={(product.materialFinishes?.[material] || []).includes(finish)} onChange={(event) => setMaterialFinish(material, finish, event.target.checked)} />{finish}</label>)}</div></article>)}</div>
        {!product.materials.length && <div className="catalog-rule-empty">Aggiungi i materiali per assegnare colori e finiture.</div>}
        {!!product.materials.length && !product.finishes.length && <div className="catalog-rule-empty">Nessuna finitura inserita: i materiali restano validi senza finitura.</div>}
      </div>
    </div>
    <div className="catalog-generated-configurations">
      <div><h3>Configurazioni generate</h3><span>Forma × Materiale × Finitura × Lavorazione × parametri</span></div>
      {!configurations.length && <p>Aggiungi forme, materiali e lavorazioni per generare le combinazioni.</p>}
      {!!configurations.length && <div>{configurations.map((configuration, index) => <span key={`${configuration.shape}-${configuration.material}-${configuration.finish}-${configuration.technique}-${index}`}>{configuration.shape} · {configuration.material} · {configuration.finish || 'Senza finitura'} · {configuration.technique}{parameterDimensions.map((parameter) => ` · ${configuration.selectedParameters[parameter.code]}`).join('')}</span>)}</div>}
    </div>
  </section>;
}

function ParameterDefinitionsEditor({ parameters, onChange }) {
  const [draft, setDraft] = useState({ label: '', code: '', values: '' });
  const update = (index, changes) => onChange(parameters.map((parameter, itemIndex) =>
    itemIndex === index ? { ...parameter, ...changes } : parameter));
  const addParameter = () => {
    const label = draft.label.trim();
    if (!label) return;
    const code = (draft.code || label).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    if (parameters.some((parameter) => parameter.code === code)) return;
    const values = draft.values.split(',').map((value) => value.trim()).filter(Boolean);
    onChange([...parameters, { code, label, values }]);
    setDraft({ label: '', code: '', values: '' });
  };
  return <section className="catalog-product-editor-section">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">PARAMETRI CONFIGURABILI</p><h2>Altre caratteristiche del prodotto</h2><p>Aggiungi il parametro e tutti i suoi valori in una sola operazione.</p></div></div>
    <div className="catalog-new-parameter">
      <label>Nome parametro<input value={draft.label} placeholder="Es. Spessore, Formato, Supporto" onChange={(event) => setDraft({ ...draft, label: event.target.value })} /></label>
      <label>Codice<input value={draft.code} placeholder="Auto da nome" onChange={(event) => setDraft({ ...draft, code: event.target.value })} /></label>
      <label>Valori, separati da virgola<input value={draft.values} placeholder="3 mm, 5 mm, 10 mm" onChange={(event) => setDraft({ ...draft, values: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addParameter(); } }} /></label>
      <button type="button" className="primary-button" disabled={!draft.label.trim() || !draft.values.trim()} onClick={addParameter}><Plus size={14} /> Aggiungi parametro</button>
    </div>
    {!parameters.length && <p>Nessun parametro aggiuntivo.</p>}
    {!!parameters.length && <div className="catalog-parameter-cards">{parameters.map((parameter, index) => <article key={`${parameter.code}-${index}`}>
      <div><label>Nome<input value={parameter.label} onChange={(event) => update(index, { label: event.target.value })} /></label><label>Codice<input value={parameter.code} onChange={(event) => update(index, { code: event.target.value })} /></label><button type="button" className="icon-button danger" onClick={() => onChange(parameters.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={14} /></button></div>
      <OptionSection title="Valori" items={parameter.values || []} placeholder="Aggiungi un valore" onChange={(values) => update(index, { values })} />
    </article>)}</div>}
  </section>;
}

function OptionPriceEditor({ product, onChange }) {
  const groups = [
    ['shape', 'Forme', product.shapes],
    ['material', 'Materiali', product.materials],
    ['finish', 'Colori / Finiture', product.finishes],
    ['technique', 'Lavorazioni', product.techniques],
    ...(product.configurationParameters || []).map((parameter) => [parameter.code, parameter.label, parameter.values || []]),
  ];
  const update = (type, value, price) => onChange({
    configurationDefaults: {
      ...product.configurationDefaults,
      optionPrices: {
        ...(product.configurationDefaults?.optionPrices || {}),
        [optionPriceKey(type, value)]: Number(price || 0),
      },
    },
  });
  return <section className="catalog-product-editor-section catalog-price-components">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">PREZZO AUTOMATICO</p><h2>Contributo prezzo per opzione</h2><p>Il prezzo configurazione è la somma delle opzioni selezionate, modificabile singolarmente.</p></div></div>
    <div className="catalog-default-conditions">
      <label>Quantità minima<input type="number" min="1" value={product.configurationDefaults?.minimumQuantity || 1} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, minimumQuantity: Number(event.target.value || 1) } })} /></label>
      <label>Quantità massima<input type="number" min="1" value={product.configurationDefaults?.maximumQuantity ?? ''} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, maximumQuantity: event.target.value ? Number(event.target.value) : null } })} /></label>
      <label>Multiplo<input type="number" min="1" value={product.configurationDefaults?.quantityMultiple || 1} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, quantityMultiple: Number(event.target.value || 1) } })} /></label>
      <label>Consegna giorni<input type="number" min="0" value={product.configurationDefaults?.standardWorkingDays || 0} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, standardWorkingDays: Number(event.target.value || 0) } })} /></label>
      <label className="form-checkbox"><input type="checkbox" checked={Boolean(product.configurationDefaults?.urgentAvailable)} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, urgentAvailable: event.target.checked } })} /><span>Urgenza</span></label>
      {product.configurationDefaults?.urgentAvailable && <><label>Giorni urgenti<input type="number" min="0" value={product.configurationDefaults?.urgentWorkingDays || 0} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, urgentWorkingDays: Number(event.target.value || 0) } })} /></label><label>Extra urgenza<input type="number" min="0" step=".01" value={product.configurationDefaults?.urgentSurchargeValue || 0} onChange={(event) => onChange({ configurationDefaults: { ...product.configurationDefaults, urgentSurchargeValue: Number(event.target.value || 0) } })} /></label></>}
    </div>
    <div>{groups.map(([type, label, values]) => <article key={type}><strong>{label}</strong><div>{values.map((value) => <label key={value}><span>{value}</span><div><input type="number" min="0" step=".01" value={product.configurationDefaults?.optionPrices?.[optionPriceKey(type, value)] || 0} onChange={(event) => update(type, value, event.target.value)} /><b>€</b></div></label>)}</div></article>)}</div>
  </section>;
}

const standardFields = [
  { code: 'name', label: 'Nome', fieldType: 'text', required: false },
  { code: 'age', label: 'Età', fieldType: 'number', required: false },
  { code: 'theme', label: 'Tema', fieldType: 'text', required: false },
  { code: 'character', label: 'Personaggio', fieldType: 'text', required: false },
  { code: 'attachment', label: 'Eventuale allegato', fieldType: 'logo', required: false, allowedExtensions: ['.pdf', '.svg', '.ai', '.png', '.jpg', '.jpeg'], maxFileBytes: 10 * 1024 * 1024 },
  { code: 'notes', label: 'Note', fieldType: 'text', required: false, maxLength: 500 },
];

function StandardPersonalizationsEditor({ personalizations, onChange }) {
  const enabled = (code) => personalizations.some((field) => field.code === code);
  const toggle = (definition, checked) => {
    if (!checked) {
      onChange(personalizations.filter((field) => field.code !== definition.code));
      return;
    }
    onChange([...personalizations, {
      ...definition,
      customerVisible: true,
      laboratoryVisible: true,
      allowedExtensions: definition.allowedExtensions || [],
      options: [],
    }]);
  };
  const update = (code, changes) => onChange(personalizations.map((field) =>
    field.code === code ? { ...field, ...changes } : field));
  return <section className="catalog-product-editor-section">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">PRODOTTO STANDARD</p><h2>Dati richiesti al cliente</h2><p>Seleziona i campi che compariranno nell’ordine.</p></div></div>
    <div className="standard-product-fields">
      {standardFields.map((definition) => {
        const field = personalizations.find((item) => item.code === definition.code);
        return <article className={field ? 'enabled' : ''} key={definition.code}>
          <label className="form-checkbox"><input type="checkbox" checked={Boolean(field)} onChange={(event) => toggle(definition, event.target.checked)} /><span><strong>{definition.label}</strong><small>{definition.fieldType === 'logo' ? 'Upload file' : definition.fieldType === 'number' ? 'Campo numerico' : 'Campo testo'}</small></span></label>
          {field && <label className="form-checkbox"><input type="checkbox" checked={Boolean(field.required)} onChange={(event) => update(definition.code, { required: event.target.checked })} /><span>Obbligatorio</span></label>}
          {field?.fieldType === 'text' && <label>Etichetta<input value={field.label} onChange={(event) => update(definition.code, { label: event.target.value })} /></label>}
        </article>;
      })}
    </div>
  </section>;
}

function PricingEditor({ product, onChange }) {
  const [selected, setSelected] = useState([]);
  const [filters, setFilters] = useState({});
  const [bulk, setBulk] = useState({
    minimumQuantity: '', maximumQuantity: '', quantityMultiple: '', standardWorkingDays: '',
    urgentAvailable: null, urgentWorkingDays: '', urgentSurchargeType: 'percentage', urgentSurchargeValue: '',
  });
  const offers = product.catalogOffers;
  const configurable = product.productType === 'CONFIGURABLE';
  const filterDefinitions = [
    ['shape', 'Forma', product.shapes],
    ['material', 'Materiale', product.materials],
    ['finish', 'Colore / Finitura', product.finishes],
    ['technique', 'Lavorazione', product.techniques],
    ...(product.configurationParameters || []).map((parameter) => [
      `parameter:${parameter.code}`, parameter.label, parameter.values || [],
    ]),
  ].filter(([, , values]) => values.length);
  const filteredOffers = offers.map((offer, index) => ({ offer, index })).filter(({ offer }) =>
    filterDefinitions.every(([key]) => {
      const filter = filters[key];
      if (!filter) return true;
      if (key.startsWith('parameter:')) return (offer.selectedParameters || {})[key.slice(10)] === filter;
      return offer[key] === filter || (key === 'finish' && filter === '__none__' && !offer.finish);
    }));
  const selectFiltered = () => setSelected((items) => [
    ...new Set([...items, ...filteredOffers.map(({ index }) => index)]),
  ]);
  const update = (offerIndex, changes) => onChange(offers.map((offer, index) => index === offerIndex ? { ...offer, ...changes } : offer));
  const updateTier = (offerIndex, key, tierIndex, changes) => update(offerIndex, {
    [key]: offers[offerIndex][key].map((tier, index) => index === tierIndex ? { ...tier, ...changes } : tier),
  });
  const generatedConfigurations = () => {
    const combinations = [];
    const parameterCombinations = (product.configurationParameters || []).filter((parameter) => parameter.values?.length)
      .reduce((combinations, parameter) => combinations.flatMap((combination) =>
        parameter.values.map((value) => ({ ...combination, [parameter.code]: value }))), [{}]);
    product.shapes.forEach((shape) => product.materials.forEach((material) => {
      const finishes = product.materialFinishes?.[material]?.length ? product.materialFinishes[material] : [''];
      product.techniques
        .filter((technique) => product.compatibility?.[material]?.[technique] !== false)
        .forEach((technique) => finishes.forEach((finish) => parameterCombinations.forEach((selectedParameters) =>
          combinations.push({ shape, material, finish, technique, selectedParameters }))));
    }));
    return combinations;
  };
  const createMissingOffers = () => {
    const signature = (offer) => `${offer.shape}|${offer.material}|${offer.finish || ''}|${offer.technique}|${JSON.stringify(offer.selectedParameters || {})}`;
    const existing = new Set(offers.map(signature));
    const missing = generatedConfigurations()
      .filter((configuration) => !existing.has(signature(configuration)))
      .map((configuration) => {
        const offer = { ...offerDefaults(product), ...configuration };
        const basePrice = configurationBasePrice(product, configuration);
        offer.priceTiers = offer.priceTiers.map((tier) => ({ ...tier, unitPrice: basePrice }));
        return offer;
      });
    if (missing.length) onChange([...offers, ...missing]);
  };
  const bulkApply = () => {
    if (!selected.length) return;
    onChange(offers.map((offer, index) => {
      if (!selected.includes(index)) return offer;
      return {
        ...offer,
        minimumQuantity: bulk.minimumQuantity === '' ? offer.minimumQuantity : Number(bulk.minimumQuantity),
        maximumQuantity: bulk.maximumQuantity === '' ? offer.maximumQuantity : Number(bulk.maximumQuantity),
        quantityMultiple: bulk.quantityMultiple === '' ? offer.quantityMultiple : Number(bulk.quantityMultiple),
        standardWorkingDays: bulk.standardWorkingDays === '' ? offer.standardWorkingDays : Number(bulk.standardWorkingDays),
        urgentAvailable: bulk.urgentAvailable == null ? offer.urgentAvailable : bulk.urgentAvailable,
        urgentWorkingDays: bulk.urgentWorkingDays === '' ? offer.urgentWorkingDays : Number(bulk.urgentWorkingDays),
        urgentSurchargeType: bulk.urgentSurchargeType || offer.urgentSurchargeType,
        urgentSurchargeValue: bulk.urgentSurchargeValue === '' ? offer.urgentSurchargeValue : Number(bulk.urgentSurchargeValue),
      };
    }));
  };
  const recalculate = (offerIndex) => {
    const offer = offers[offerIndex];
    const price = configurationBasePrice(product, offer);
    update(offerIndex, { autoPrice: true, priceTiers: (offer.priceTiers.length ? offer.priceTiers : [{ minimumQuantity: offer.minimumQuantity, maximumQuantity: offer.maximumQuantity, unitPrice: 0 }]).map((tier) => ({ ...tier, unitPrice: price })) });
  };
  const chooseConfigurationImage = (offerIndex, event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => update(offerIndex, { configurationImage: { id: randomUUID(), name: file.name, type: file.type, size: file.size, data: String(reader.result) } });
    reader.readAsDataURL(file);
    event.target.value = '';
  };
  return <section className="catalog-product-editor-section">
    <div className="catalog-product-section-heading"><div><p className="eyebrow">PREZZI E TEMPI</p><h2>{configurable ? 'Configurazioni vendibili' : 'Listino prodotto'}</h2></div><div className="catalog-product-heading-buttons">{configurable && <button type="button" className="secondary-button" onClick={createMissingOffers}><Shapes size={14} /> Genera configurazioni valide</button>}<button type="button" className="secondary-button" onClick={() => onChange([...offers, offerDefaults(product)])}><Plus size={14} /> Aggiungi listino</button></div></div>
    {configurable && !!filterDefinitions.length && <div className="catalog-offer-filters">
      <div className="catalog-offer-filter-heading"><strong>Filtra configurazioni</strong><span>{filteredOffers.length} di {offers.length}</span></div>
      <div className="catalog-offer-filter-grid">{filterDefinitions.map(([key, label, values]) => <label key={key}>{label}<select value={filters[key] || ''} onChange={(event) => setFilters({ ...filters, [key]: event.target.value })}><option value="">Tutti</option>{key === 'finish' && <option value="__none__">Senza finitura</option>}{values.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>)}</div>
      <div className="catalog-offer-filter-actions"><button type="button" className="secondary-button" onClick={() => setFilters({})}>Azzera filtri</button><button type="button" className="primary-button" disabled={!filteredOffers.length} onClick={selectFiltered}>Seleziona filtrati ({filteredOffers.length})</button></div>
    </div>}
    {!!offers.length && <div className="catalog-bulk-editor">
      <label className="form-checkbox"><input type="checkbox" checked={selected.length === offers.length} onChange={(event) => setSelected(event.target.checked ? offers.map((_, index) => index) : [])} /><span>Seleziona tutte ({selected.length})</span></label>
      <label>Minimo<input type="number" min="1" value={bulk.minimumQuantity} onChange={(event) => setBulk({ ...bulk, minimumQuantity: event.target.value })} /></label>
      <label>Massimo<input type="number" min="1" value={bulk.maximumQuantity} onChange={(event) => setBulk({ ...bulk, maximumQuantity: event.target.value })} /></label>
      <label>Multiplo<input type="number" min="1" value={bulk.quantityMultiple} onChange={(event) => setBulk({ ...bulk, quantityMultiple: event.target.value })} /></label>
      <label>Giorni<input type="number" min="0" value={bulk.standardWorkingDays} onChange={(event) => setBulk({ ...bulk, standardWorkingDays: event.target.value })} /></label>
      <label>Urgenza<select value={bulk.urgentAvailable == null ? '' : String(bulk.urgentAvailable)} onChange={(event) => setBulk({ ...bulk, urgentAvailable: event.target.value === '' ? null : event.target.value === 'true' })}><option value="">Non modificare</option><option value="true">Sì</option><option value="false">No</option></select></label>
      {bulk.urgentAvailable && <><label>Giorni urgenti<input type="number" min="0" value={bulk.urgentWorkingDays} onChange={(event) => setBulk({ ...bulk, urgentWorkingDays: event.target.value })} /></label><label>Supplemento<input type="number" min="0" step=".01" value={bulk.urgentSurchargeValue} onChange={(event) => setBulk({ ...bulk, urgentSurchargeValue: event.target.value })} /></label></>}
      <button type="button" className="primary-button" disabled={!selected.length} onClick={bulkApply}>Applica ai selezionati</button>
    </div>}
    {!offers.length && <p>Nessun prezzo catalogo inserito.</p>}
    {filteredOffers.map(({ offer, index: offerIndex }) => <article className={`catalog-product-price-card ${selected.includes(offerIndex) ? 'selected' : ''}`} key={offer.id || offerIndex}>
      <div className="catalog-product-price-card-heading"><label className="form-checkbox"><input type="checkbox" checked={selected.includes(offerIndex)} onChange={(event) => setSelected((items) => event.target.checked ? [...items, offerIndex] : items.filter((index) => index !== offerIndex))} /><span><strong>{configurable ? `${offer.shape || 'Qualsiasi forma'} · ${offer.material || 'Materiale'} · ${offer.finish || 'Senza finitura'} · ${offer.technique || 'Lavorazione'}` : 'Prodotto standard'}</strong></span></label><div><strong>{money(configurationBasePrice(product, offer))} automatici</strong><button type="button" className="secondary-button" onClick={() => recalculate(offerIndex)}>Ricalcola</button><button type="button" className="icon-button danger" onClick={() => onChange(offers.filter((_, index) => index !== offerIndex))}><Trash2 size={14} /></button></div></div>
      <div className="catalog-configuration-image">{offer.configurationImage?.data ? <img src={offer.configurationImage.data} alt="Configurazione" /> : <ImageIcon size={28} />}<label><Upload size={13} /> {offer.configurationImage ? 'Cambia immagine' : 'Immagine configurazione'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => chooseConfigurationImage(offerIndex, event)} /></label>{offer.configurationImage && <button type="button" className="danger" onClick={() => update(offerIndex, { configurationImage: null })}>Rimuovi</button>}</div>
      <div className="form-grid">
        {configurable && <><label>Forma<select value={offer.shape || ''} onChange={(event) => update(offerIndex, { shape: event.target.value })}><option value="">Ogni forma</option>{product.shapes.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Materiale<select value={offer.material || ''} onChange={(event) => update(offerIndex, { material: event.target.value })}><option value="">Seleziona</option>{product.materials.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Colore / Finitura<select value={offer.finish || ''} onChange={(event) => update(offerIndex, { finish: event.target.value })}><option value="">Ogni finitura</option>{product.finishes.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label>Lavorazione<select value={offer.technique || ''} onChange={(event) => update(offerIndex, { technique: event.target.value })}><option value="">Seleziona</option>{product.techniques.map((item) => <option key={item}>{item}</option>)}</select></label>
        {(product.configurationParameters || []).map((parameter) => <label key={parameter.code}>{parameter.label}<select value={offer.selectedParameters?.[parameter.code] || ''} onChange={(event) => update(offerIndex, { selectedParameters: { ...(offer.selectedParameters || {}), [parameter.code]: event.target.value } })}><option value="">Seleziona</option>{(parameter.values || []).map((value) => <option key={value}>{value}</option>)}</select></label>)}</>}
        <label>Quantità minima<input type="number" min="1" value={offer.minimumQuantity} onChange={(event) => update(offerIndex, { minimumQuantity: Number(event.target.value || 1) })} /></label>
        <label>Quantità massima<input type="number" min="1" placeholder="Nessun limite" value={offer.maximumQuantity ?? ''} onChange={(event) => update(offerIndex, { maximumQuantity: event.target.value ? Number(event.target.value) : null })} /></label>
        <label>Multiplo<input type="number" min="1" value={offer.quantityMultiple} onChange={(event) => update(offerIndex, { quantityMultiple: Number(event.target.value || 1) })} /></label>
        <label>Data consegna (giorni)<input type="number" min="0" value={offer.standardWorkingDays} onChange={(event) => update(offerIndex, { standardWorkingDays: Number(event.target.value || 0) })} /></label>
      </div>
      <div className="catalog-product-tiers">
        <div><h3>Scaglioni prezzo</h3>{offer.priceTiers.map((tier, tierIndex) => <div className="catalog-tier-row" key={tierIndex}><label>Da<input type="number" min="1" value={tier.minimumQuantity} onChange={(event) => updateTier(offerIndex, 'priceTiers', tierIndex, { minimumQuantity: Number(event.target.value) })} /></label><label>A<input type="number" min="1" value={tier.maximumQuantity ?? ''} placeholder="+" onChange={(event) => updateTier(offerIndex, 'priceTiers', tierIndex, { maximumQuantity: event.target.value ? Number(event.target.value) : null })} /></label><label>€/pz<input type="number" min="0" step=".01" value={tier.unitPrice} onChange={(event) => updateTier(offerIndex, 'priceTiers', tierIndex, { unitPrice: Number(event.target.value) })} /></label><button type="button" onClick={() => update(offerIndex, { priceTiers: offer.priceTiers.filter((_, index) => index !== tierIndex) })}><X size={13} /></button></div>)}<button type="button" className="secondary-button" onClick={() => update(offerIndex, { priceTiers: [...offer.priceTiers, { minimumQuantity: 1, maximumQuantity: null, unitPrice: 0 }] })}><Plus size={13} /> Fascia prezzo</button></div>
        <div><h3>Tempi per quantità</h3>{(offer.deliveryTiers || []).map((tier, tierIndex) => <div className="catalog-tier-row" key={tierIndex}><label>Da<input type="number" min="1" value={tier.minimumQuantity} onChange={(event) => updateTier(offerIndex, 'deliveryTiers', tierIndex, { minimumQuantity: Number(event.target.value) })} /></label><label>A<input type="number" min="1" value={tier.maximumQuantity ?? ''} placeholder="+" onChange={(event) => updateTier(offerIndex, 'deliveryTiers', tierIndex, { maximumQuantity: event.target.value ? Number(event.target.value) : null })} /></label><label>Giorni<input type="number" min="0" value={tier.workingDays} onChange={(event) => updateTier(offerIndex, 'deliveryTiers', tierIndex, { workingDays: Number(event.target.value) })} /></label><button type="button" onClick={() => update(offerIndex, { deliveryTiers: offer.deliveryTiers.filter((_, index) => index !== tierIndex) })}><X size={13} /></button></div>)}<button type="button" className="secondary-button" onClick={() => update(offerIndex, { deliveryTiers: [...(offer.deliveryTiers || []), { minimumQuantity: 1, maximumQuantity: null, workingDays: offer.standardWorkingDays }] })}><Plus size={13} /> Fascia tempo</button></div>
      </div>
      <div className="catalog-product-urgent"><label className="form-checkbox"><input type="checkbox" checked={offer.urgentAvailable} onChange={(event) => update(offerIndex, { urgentAvailable: event.target.checked })} /><span>Urgenza disponibile</span></label>{offer.urgentAvailable && <><label>Giorni urgenti<input type="number" min="0" value={offer.urgentWorkingDays || 0} onChange={(event) => update(offerIndex, { urgentWorkingDays: Number(event.target.value || 0) })} /></label><label>Supplemento<select value={offer.urgentSurchargeType} onChange={(event) => update(offerIndex, { urgentSurchargeType: event.target.value })}><option value="percentage">%</option><option value="per_piece">€ / pezzo</option></select></label><label>Valore<input type="number" min="0" step=".01" value={offer.urgentSurchargeValue || 0} onChange={(event) => update(offerIndex, { urgentSurchargeValue: Number(event.target.value || 0) })} /></label></>}</div>
    </article>)}
  </section>;
}

function ProductEditor({ product: initialProduct, categories, onCategoriesChanged, onClose, onSaved }) {
  const [product, setProduct] = useState(() => normalize(initialProduct || newProduct()));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [categoryDraft, setCategoryDraft] = useState('');
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [materialOptions, setMaterialOptions] = useState([]);
  const [processOptions, setProcessOptions] = useState([]);
  useEffect(() => {
    Promise.all([api('/api/laboratory/materials'), api('/api/laboratory/processes')])
      .then(([materialData, processData]) => {
        setMaterialOptions(materialData.materials.filter((item) => item.active));
        setProcessOptions(processData.processes);
      })
      .catch(() => {});
  }, []);
  const change = (updates) => { setDirty(true); setProduct((current) => ({ ...current, ...updates })); };
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const requestClose = () => {
    if (dirty && !window.confirm('Chiudere la scheda senza salvare le modifiche al prodotto?')) return;
    onClose();
  };
  const createCategory = async () => {
    const name = categoryDraft.trim();
    if (!name) return;
    setCreatingCategory(true);
    setError('');
    try {
      const { category } = await api('/api/product-categories', {
        method: 'POST',
        body: JSON.stringify({ name, active: true, sortOrder: categories.length }),
      });
      onCategoriesChanged([...categories, category].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'it')));
      change({ category: category.name, categoryId: category.id });
      setCategoryDraft('');
    } catch (categoryError) {
      setError(categoryError.message);
    } finally {
      setCreatingCategory(false);
    }
  };
  const save = async (event) => {
    event.preventDefault();
    setError('');
    if (!product.name.trim()) return setError('Nome prodotto obbligatorio.');
    if (!product.categoryId && !product.category.trim()) return setError('Categoria obbligatoria.');
    if (product.id && !window.confirm(`Confermare le modifiche al prodotto "${product.name}"?`)) return;
    setSaving(true);
    try {
      const compatibility = Object.fromEntries(product.materials.map((material) => [
        material,
        Object.fromEntries(product.techniques.map((technique) => [
          technique,
          product.compatibility?.[material]?.[technique] !== false,
        ])),
      ]));
      const payload = product.productType === 'CONFIGURABLE' ? { ...product, compatibility } : product;
      const result = await api(product.id
        ? `/api/configurable-product-families/${product.id}`
        : '/api/configurable-product-families', {
        method: product.id ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      });
      onSaved(result.family);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setSaving(false);
    }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose(); }}><section className="catalog-product-modal" role="dialog" aria-modal="true">
    <header><div><p className="eyebrow">CATALOGO PRODOTTI</p><h2>{product.id ? 'Modifica prodotto' : 'Nuovo prodotto'}</h2></div><button type="button" className="icon-button" onClick={requestClose}><X size={18} /></button></header>
    <form onSubmit={save}>
      <div className="catalog-product-modal-body">
        <section className="catalog-product-editor-section">
          <div className="catalog-product-section-heading"><div><p className="eyebrow">ANAGRAFICA</p><h2>Dati prodotto</h2></div></div>
          <div className="catalog-product-anagraphic">
            <ImageEditor images={product.images} onChange={(images) => change({ images })} />
            <div className="form-grid">
              <label className="full-width">{product.productType === 'STANDARD' ? 'Articolo *' : 'Nome *'}<input value={product.name} onChange={(event) => change({ name: event.target.value })} autoFocus required /></label>
              <label>Codice<input value={product.code || ''} onChange={(event) => change({ code: event.target.value.toUpperCase() })} placeholder="CALAMITE" /></label>
              <label className="full-width">Categoria *<select value={product.categoryId || ''} onChange={(event) => { const category = categories.find((item) => item.id === event.target.value); change({ category: category?.name || '', categoryId: category?.id || null }); }} required><option value="">Scegli categoria</option>{categories.filter((category) => category.active).map((category) => <option key={category.id} value={category.id}>{category.parentId ? '— ' : ''}{category.name}</option>)}</select></label>
              <div className="catalog-new-category full-width"><span>Categoria non presente?</span><input value={categoryDraft} placeholder="Nome nuova categoria" onChange={(event) => setCategoryDraft(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); createCategory(); } }} /><button type="button" className="secondary-button" disabled={!categoryDraft.trim() || creatingCategory} onClick={createCategory}><Plus size={13} /> {creatingCategory ? 'Creazione...' : 'Crea categoria'}</button></div>
              <label>Tipo prodotto<select value={product.productType} onChange={(event) => change({ productType: event.target.value })}><option value="STANDARD">Standard</option><option value="CONFIGURABLE">Configurabile</option></select></label>
              <label className="full-width">Descrizione<textarea rows="4" value={product.description || ''} onChange={(event) => change({ description: event.target.value })} /></label>
              <label className="configurable-product-active"><input type="checkbox" checked={product.active !== false} onChange={(event) => change({ active: event.target.checked })} /><span><strong>Prodotto attivo</strong><small>Disponibile nel catalogo.</small></span></label>
            </div>
          </div>
        </section>
        {product.productType === 'CONFIGURABLE' && <>
          <CollapsibleCatalogSection title="Opzioni configurazione" summary="Forme, materiali, colori/finiture e lavorazioni" tone="green" defaultOpen>
          <div className="catalog-product-options-grid">
            <OptionSection title="Forme" items={product.shapes} onChange={(shapes) => change({ shapes })} placeholder="Es. Rotonda" />
            <MaterialOptionSection items={product.materials} options={materialOptions} onCreate={async (name) => {
              const { material } = await api('/api/laboratory/materials', { method: 'POST', body: JSON.stringify({ name }) });
              setMaterialOptions((items) => items.some((item) => item.id === material.id) ? items : [...items, material].sort((a, b) => a.name.localeCompare(b.name, 'it')));
            }} onChange={(materials) => change({ materials })} />
            <OptionSection title="Colori / Finiture" items={product.finishes} onChange={(finishes) => change({ finishes })} placeholder="Es. Oro" />
            <ProcessOptionSection items={product.techniques} options={processOptions} onCreate={async (name) => {
              const { process } = await api('/api/laboratory/processes', { method: 'POST', body: JSON.stringify({ name }) });
              setProcessOptions((items) => items.some((item) => item.id === process.id) ? items : [...items, process].sort((a, b) => a.name.localeCompare(b.name, 'it')));
            }} onChange={(techniques) => change({ techniques })} />
          </div>
          </CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Parametri aggiuntivi" summary={`${product.configurationParameters?.length || 0} parametri personalizzati`} tone="violet"><ParameterDefinitionsEditor parameters={product.configurationParameters} onChange={(configurationParameters) => change({ configurationParameters })} /></CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Prezzi automatici e condizioni" summary="Prezzo opzione, quantità, multipli, consegna e urgenza" tone="orange"><OptionPriceEditor product={product} onChange={change} /></CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Compatibilità e combinazioni" summary="Lavorazioni e finiture ammesse per materiale" tone="green"><ConfigurationRules product={product} onChange={change} /></CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Macchinari necessari" summary={`${product.materials.length + product.techniques.length} requisiti × macchinari`} tone="blue" defaultOpen><RequiredMachinesEditor product={product} onChange={change} /></CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Extra" summary={`${product.extras?.length || 0} opzioni aggiuntive`} tone="orange"><ExtrasEditor extras={product.extras} onChange={(extras) => change({ extras })} /></CollapsibleCatalogSection>
          <CollapsibleCatalogSection title="Personalizzazioni" summary={`${product.personalizations?.length || 0} campi cliente`} tone="violet"><section className="catalog-product-editor-section"><PersonalizationsPreview initialFields={product.personalizations} onChange={(personalizations) => change({ personalizations })} /></section></CollapsibleCatalogSection>
        </>}
        {product.productType === 'STANDARD' && <CollapsibleCatalogSection title="Dati richiesti al cliente" summary="Personalizzazioni del prodotto standard" tone="violet" defaultOpen><StandardPersonalizationsEditor personalizations={product.personalizations} onChange={(personalizations) => change({ personalizations })} /></CollapsibleCatalogSection>}
        <CollapsibleCatalogSection title="Configurazioni vendibili" summary={`${product.catalogOffers?.length || 0} combinazioni a listino`} tone="blue" defaultOpen><PricingEditor product={product} onChange={(catalogOffers) => change({ catalogOffers })} /></CollapsibleCatalogSection>
        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
      <footer><button type="button" className="secondary-button" onClick={requestClose}>Annulla</button><button className="primary-button" disabled={saving}><Save size={15} /> {saving ? 'Salvataggio...' : 'Salva prodotto'}</button></footer>
    </form>
  </section></div>;
}

export default function ConfigurableProductsPreview() {
  const { profile } = useAuth();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const load = async () => {
    setLoading(true);
    try {
      const [familyData, categoryData] = await Promise.all([
        api('/api/configurable-product-families'),
        api('/api/product-categories'),
      ]);
      setProducts(familyData.families || []);
      setCategories(categoryData.categories || []);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { if (profile?.role === 'admin') load(); }, [profile?.role]);
  const remove = async (product) => {
    if (!window.confirm(`Eliminare "${product.name}" dal catalogo?`)) return;
    try {
      await api(`/api/configurable-product-families/${product.id}`, { method: 'DELETE' });
      setProducts((items) => items.filter((item) => item.id !== product.id));
      setMessage('Prodotto eliminato dal catalogo.');
    } catch (error) {
      setMessage(error.message);
    }
  };
  if (profile?.role !== 'admin') return <section className="settings-card"><div className="warehouse-empty"><Shapes size={28} /><strong>Area riservata</strong><p>Il Catalogo Prodotti è disponibile agli amministratori.</p></div></section>;
  return <div className="catalog-products-page section-page">
    <div className="partyhouse-heading warehouse-heading"><div className="section-hero-icon"><Shapes size={30} /></div><div><p className="eyebrow">ANAGRAFICA COMMERCIALE</p><h1>Catalogo Prodotti</h1><p>Crea e gestisce i prodotti realmente venduti.</p></div><button type="button" className="primary-button" onClick={() => setEditing(newProduct())}><PackagePlus size={17} /> Nuovo Prodotto</button></div>
    <section className="warehouse-folder">
      <div className="warehouse-section-heading"><div><span className="warehouse-section-icon product"><Shapes size={20} /></span><div><h2>Prodotti catalogo</h2><p>{products.length} prodotti</p></div></div></div>
      {loading && <div className="warehouse-empty">Caricamento catalogo...</div>}
      {!loading && !products.length && <div className="warehouse-empty"><PackagePlus size={30} /><strong>Nessun prodotto</strong><p>Usa “Nuovo Prodotto” per inserire CALAMITE o il primo articolo del catalogo.</p></div>}
      {!!products.length && <div className="catalog-products-grid">{products.map((product) => <article key={product.id}>
        <div className="catalog-product-card-image">{product.images?.[0]?.data ? <img src={product.images[0].data} alt={product.name} /> : <ImageIcon size={35} />}</div>
        <div className="catalog-product-card-content"><div><span>{product.productType === 'STANDARD' ? 'Standard' : 'Configurabile'}</span><small>{product.category || 'Senza categoria'}</small></div><h2>{product.name}</h2><p>{product.description || 'Nessuna descrizione'}</p><div className="catalog-product-card-meta"><span>{product.images?.length || 0} immagini</span><span>{product.productType === 'CONFIGURABLE' ? `${product.shapes.length} forme` : 'Prodotto finito'}</span><span>{product.active ? 'Attivo' : 'Disattivo'}</span></div><footer><button type="button" className="secondary-button" onClick={() => setEditing(normalize(product))}><Edit3 size={14} /> Modifica</button><button type="button" className="secondary-button danger" onClick={() => remove(product)}><Trash2 size={14} /> Elimina</button></footer></div>
      </article>)}</div>}
    </section>
    {message && <div className="settings-user-message" role="status">{message}</div>}
    {editing && <ProductEditor product={editing} categories={categories} onCategoriesChanged={setCategories} onClose={() => setEditing(null)} onSaved={(saved) => { setProducts((items) => saved.id && items.some((item) => item.id === saved.id) ? items.map((item) => item.id === saved.id ? saved : item) : [saved, ...items]); setEditing(null); load(); setMessage('Prodotto salvato nel database.'); }} />}
  </div>;
}
import { randomUUID } from '../../uuid';
