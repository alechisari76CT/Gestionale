import { useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Rect, Circle, Star, Text, Image as KonvaImage, Transformer, Line, Group } from 'react-konva';
import { SketchPicker } from 'react-color';
import {
  addArchivedBackgrounds,
  imageFileToDataUrl,
  readArchivedBackgrounds,
  saveInvitationDocument,
} from '../../invitationArchive';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Copy,
  FolderDown,
  ImagePlus,
  Layers,
  MessageCircle,
  Plus,
  RotateCw,
  Save,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react';

const WIDTH = 1200;
const HEIGHT = 1800;
const STORAGE_KEY = 'partyhouse-invitation-projects';
const SETTINGS_KEY = 'partyhouse-invitation-settings';
const displayWidth = 400;
const displayScale = displayWidth / WIDTH;

const DEFAULT_BACKGROUND = { name: 'Bianco', color: '#ffffff', gradient: null, image: null };

const decorations = [
  { name: 'Palloncini', type: 'balloons' },
  { name: 'Corona', type: 'crown' },
  { name: 'Stelle', type: 'stars' },
  { name: 'Cornice', type: 'frame' },
  { name: 'Personaggio', type: 'character' },
];

const fonts = ['Manrope', 'DM Sans', 'Arial', 'Georgia', 'Trebuchet MS', 'Courier New'];
const uid = () => randomUUID();

function readProjects() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function readInvitationSettings() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{"phrases":[],"fonts":[],"backgrounds":[]}');
  } catch {
    return { phrases: [], fonts: [], backgrounds: [] };
  }
}

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

async function pngAt300Dpi(blob) {
    const source = new Uint8Array(await blob.arrayBuffer());
    const signatureLength = 8;
    const parts = [source.slice(0, signatureLength)];
    let physInserted = false;
    const view = new DataView(source.buffer);
    const dpi = 11811;
    let offset = signatureLength;
    while (offset < source.length) {
      const length = view.getUint32(offset);
      const type = String.fromCharCode(...source.slice(offset + 4, offset + 8));
      if (type === 'pHYs') {
        offset += 12 + length;
        continue;
      }
      const chunkEnd = offset + 12 + length;
      if (type === 'IDAT' && !physInserted) {
        const chunkType = new Uint8Array([112, 72, 89, 115]);
        const data = new Uint8Array(9);
        const dataView = new DataView(data.buffer);
        dataView.setUint32(0, dpi);
        dataView.setUint32(4, dpi);
        data[8] = 1;
        const chunk = new Uint8Array(4 + 4 + 9 + 4);
        const chunkView = new DataView(chunk.buffer);
        chunkView.setUint32(0, 9);
        chunk.set(chunkType, 4);
        chunk.set(data, 8);
        chunkView.setUint32(17, crc32(new Uint8Array([...chunkType, ...data])));
        parts.push(chunk);
        physInserted = true;
      }
      parts.push(source.slice(offset, chunkEnd));
      offset = chunkEnd;
    }
    return new Blob(parts, { type: 'image/png' });
}

function useKonvaImage(src) {
  const [image, setImage] = useState(null);
  useEffect(() => {
    if (!src) return setImage(null);
    const next = new window.Image();
    next.crossOrigin = 'anonymous';
    next.onload = () => setImage(next);
    next.onerror = () => setImage(null);
    next.src = src;
    return () => { next.onload = null; next.onerror = null; };
  }, [src]);
  return image;
}

function solidImageFilter(imageData) {
  const data = imageData.data;
  const color = this?.outlineColor || '#000000';
  const hex = color.replace('#', '');
  const red = parseInt(hex.slice(0, 2), 16) || 0;
  const green = parseInt(hex.slice(2, 4), 16) || 0;
  const blue = parseInt(hex.slice(4, 6), 16) || 0;
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] === 0) continue;
    data[index] = red;
    data[index + 1] = green;
    data[index + 2] = blue;
  }
}

function OutlineLayer({ image, element, offset }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !image) return;
    node.outlineColor = element.stroke || '#000000';
    node.clearCache();
    node.cache();
  }, [image, element.stroke]);
  return <KonvaImage ref={ref} image={image} x={offset.x} y={offset.y} width={element.width} height={element.height} filters={[solidImageFilter]} />;
}

function OutlinedKonvaImage({ image, element }) {
  const strokeWidth = Math.max(0, Number(element.strokeWidth || 0));
  const offsets = [];
  const steps = 10;
  for (let index = 0; index < steps; index += 1) {
    const angle = (Math.PI * 2 * index) / steps;
    offsets.push({ x: Math.cos(angle) * strokeWidth, y: Math.sin(angle) * strokeWidth });
  }
  return <>
    {strokeWidth > 0 && offsets.map((offset, index) => <OutlineLayer key={index} image={image} element={element} offset={offset} />)}
  </>;
}

function CanvasElement({ element, selected, onSelect, onChange }) {
  const image = useKonvaImage(element.type === 'image' ? element.src : null);
  const common = {
    id: element.id,
    x: element.x,
    y: element.y,
    width: element.width,
    height: element.height,
    rotation: element.rotation || 0,
    opacity: element.opacity ?? 1,
    draggable: true,
    onClick: () => onSelect(element.id),
    onTap: () => onSelect(element.id),
    onDragEnd: (event) => onChange({ ...element, x: event.target.x(), y: event.target.y() }),
    onTransformEnd: (event) => {
      const node = event.target;
      const scaleX = node.scaleX();
      const scaleY = node.scaleY();
      node.scaleX(1);
      node.scaleY(1);
      onChange({
        ...element,
        x: node.x(),
        y: node.y(),
        rotation: node.rotation(),
        width: Math.max(20, (element.width || node.width()) * scaleX),
        height: Math.max(20, (element.height || node.height()) * scaleY),
      });
    },
  };
  if (element.type === 'text') {
    return <Text {...common} text={element.text} fontFamily={element.fontFamily || 'Manrope'} fontSize={element.fontSize || 64} fill={element.fill || '#1f251c'} stroke={element.stroke || ''} strokeWidth={element.strokeWidth || 0} shadowColor={element.shadow || '#000'} shadowBlur={element.shadow ? 12 : 0} shadowOffset={{ x: element.shadow ? 5 : 0, y: element.shadow ? 5 : 0 }} fontStyle={element.fontStyle || 'normal'} align={element.align || 'center'} letterSpacing={element.letterSpacing || 0} lineHeight={element.lineHeight || 1.15} padding={element.padding || 0} />;
  }
  if (element.type === 'image' && image) {
    return <Group {...common}>
      <OutlinedKonvaImage image={image} element={element} />
      <KonvaImage image={image} width={element.width} height={element.height} />
    </Group>;
  }
  if (element.type === 'decoration') {
    if (element.variant === 'balloons') {
      return <Group {...common}><Circle x={0} y={0} width={element.width * .65} height={element.height} fill="#f38f7c" /><Circle x={element.width * .5} y={element.height * .1} width={element.width * .65} height={element.height} fill="#9ecf72" /><Line points={[element.width * .32, element.height, element.width * .32, element.height * 1.45]} stroke="#68745f" strokeWidth={4} /><Line points={[element.width * .82, element.height * 1.1, element.width * .82, element.height * 1.55]} stroke="#68745f" strokeWidth={4} /></Group>;
    }
    if (element.variant === 'stars') return <Star {...common} x={element.x} y={element.y} width={element.width} height={element.height} numPoints={5} innerRadius={element.width / 4} outerRadius={element.width / 2} fill="#f5d45d" stroke="#b88820" strokeWidth={4} />;
    if (element.variant === 'frame') return <Rect {...common} x={element.x} y={element.y} width={element.width} height={element.height} fill="transparent" stroke="#c4f06b" strokeWidth={18} cornerRadius={30} dash={[26, 16]} />;
    if (element.variant === 'crown') return <Text {...common} text="♛" fontSize={Math.min(element.width, element.height)} fontFamily="Georgia" fill="#e8b84f" align="center" />;
    return <Text {...common} text="✦ PERSONAGGIO ✦" fontSize={Math.min(element.width, element.height) / 5} fontFamily="Manrope" fontStyle="bold" fill="#77578f" align="center" width={element.width} />;
  }
  return null;
}

export default function InvitationEditor({ event, onClose }) {
  const stageRef = useRef(null);
  const transformerRef = useRef(null);
  const [projects, setProjects] = useState(readProjects);
  const eventProjects = projects.filter((project) => project.eventId === event?.id);
  const initial = eventProjects[0];
  const [projectId, setProjectId] = useState(initial?.id || uid());
  const [projectName, setProjectName] = useState(initial?.name || `Invito ${event?.clientName || 'evento'}`);
  const [elements, setElements] = useState(initial?.elements || []);
  const [background, setBackground] = useState(initial?.background || DEFAULT_BACKGROUND);
  const [selectedId, setSelectedId] = useState(null);
  const [colorPicker, setColorPicker] = useState(false);
  const [notice, setNotice] = useState('');
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [backgroundSearch, setBackgroundSearch] = useState('');
  const [backgroundSourceOpen, setBackgroundSourceOpen] = useState(false);
  const [backgroundArchiveOpen, setBackgroundArchiveOpen] = useState(false);
  const [pendingArchiveImage, setPendingArchiveImage] = useState(null);
  const [pendingTags, setPendingTags] = useState('');
  const localBackgroundInputRef = useRef(null);
  const [invitationSettings] = useState(readInvitationSettings);
  const [archivedBackgrounds, setArchivedBackgrounds] = useState([]);
  useEffect(() => {
    let active = true;
    readArchivedBackgrounds().then((items) => { if (active) setArchivedBackgrounds(items); });
    return () => { active = false; };
  }, []);
  const archivedTags = [...new Set(archivedBackgrounds.flatMap((item) => item.tags || []))].sort((a, b) => a.localeCompare(b, 'it'));
  const availableFonts = [...fonts, ...(invitationSettings.fonts || []).map((font) => font.name)].filter((font, index, values) => values.indexOf(font) === index);
  const filteredBackgrounds = archivedBackgrounds.filter((background) => {
    const query = backgroundSearch.trim().toLocaleLowerCase('it');
    if (!query) return true;
    return `${background.name} ${(background.tags || []).join(' ')}`.toLocaleLowerCase('it').includes(query);
  });
  const selected = elements.find((element) => element.id === selectedId) || null;
  const eventData = useMemo(() => ({
    name: [event?.celebrantFirstName, event?.celebrantLastName].filter(Boolean).join(' ') || event?.clientName || '',
    age: event?.celebrantAge || event?.age || '',
    date: event?.date ? new Date(`${event.date}T12:00:00`).toLocaleDateString('it-IT') : '',
    time: event?.start || '',
    place: event?.room ? `PartyHouse · Sala ${event.room}` : event?.location || 'PartyHouse',
    phone: event?.clientPhone || event?.phone || '',
    notes: event?.notes || '',
  }), [event]);
  // Replaces #placeholders in predefined phrases with the event sheet data,
  // e.g. "#nomefesteggiato" becomes the celebrant's name.
  const resolvePhrase = (text) => {
    const values = {
      nomefesteggiato: event?.celebrantFirstName || '',
      cognomefesteggiato: event?.celebrantLastName || '',
      nome: event?.celebrantFirstName || '',
      cognome: event?.celebrantLastName || '',
      festeggiato: [event?.celebrantFirstName, event?.celebrantLastName].filter(Boolean).join(' '),
      eta: eventData.age,
      età: eventData.age,
      anni: eventData.age,
      compleanno: eventData.age,
      data: eventData.date,
      dataevento: eventData.date,
      datafesta: eventData.date,
      giorno: eventData.date,
      ora: eventData.time,
      orario: eventData.time,
      inizio: eventData.time,
      inizioevento: eventData.time,
      orainizio: eventData.time,
      oraevento: eventData.time,
      fine: event?.startEnd || '',
      fineevento: event?.startEnd || '',
      orafine: event?.startEnd || '',
      luogo: eventData.place,
      sala: event?.room || '',
      telefono: eventData.phone,
      note: eventData.notes,
      cliente: event?.clientName || '',
      tema: event?.theme || '',
      evento: event?.eventType || '',
      tipoevento: event?.eventType || '',
    };
    return text.replace(/#([a-zà-ù]+)/gi, (match, key) => {
      const value = values[key.toLocaleLowerCase('it')];
      return value !== undefined && String(value).trim() ? String(value) : match;
    });
  };
  // Italian mobile numbers without a country prefix get "39" so wa.me opens the right chat.
  const whatsappNumber = (() => {
    let digits = String(eventData.phone || '').replace(/\D/g, '').replace(/^00/, '');
    if (digits.length >= 9 && digits.length <= 10 && digits.startsWith('3')) digits = `39${digits}`;
    return digits;
  })();

  useEffect(() => {
    const transformer = transformerRef.current;
    const stage = stageRef.current;
    if (!transformer || !stage) return;
    const node = stage.findOne(`#${selectedId}`);
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [selectedId, elements]);

  useEffect(() => {
    (invitationSettings.fonts || []).forEach((font) => {
      if (!font.data) return;
      const fontFace = new FontFace(font.name, `url(${font.data})`);
      fontFace.load().then((loaded) => document.fonts.add(loaded)).catch(() => {});
    });
  }, [invitationSettings.fonts]);

  const updateElement = (next) => setElements((items) => items.map((item) => item.id === next.id ? next : item));
  const addText = (text = 'Nuovo testo') => {
    const element = {
      id: uid(), type: 'text', text, x: WIDTH / 2 - 360, y: HEIGHT / 2 - 80,
      width: 720, height: 160, fontSize: 68, fontFamily: 'Manrope', fill: '#24301f',
      strokeWidth: 0, stroke: '#000000', shadow: '', align: 'center', rotation: 0,
    };
    setElements((items) => [...items, element]);
    setSelectedId(element.id);
  };
  const addDecoration = (variant) => {
    const element = { id: uid(), type: 'decoration', variant, x: 420, y: 600, width: variant === 'frame' ? 1000 : 260, height: variant === 'frame' ? 1400 : 260, rotation: 0, opacity: 1 };
    if (variant === 'frame') { element.x = 100; element.y = 120; }
    setElements((items) => [...items, element]);
    setSelectedId(element.id);
  };
  const readFile = (file, callback) => {
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/i.test(file.type)) {
      window.alert('Seleziona un file PNG, JPG o JPEG.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => callback(String(reader.result), file.name);
    reader.readAsDataURL(file);
  };
  const addImage = (event) => readFile(event.target.files?.[0], (src, name) => {
    const element = { id: uid(), type: 'image', src, name, x: 250, y: 450, width: 700, height: 700, rotation: 0, opacity: 1, strokeWidth: 0, stroke: '#000000' };
    setElements((items) => [...items, element]);
    setSelectedId(element.id);
  });
  const setBackgroundImage = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\/(png|jpe?g)$/i.test(file.type)) {
      window.alert('Seleziona un file PNG, JPG o JPEG.');
      return;
    }
    imageFileToDataUrl(file).then((src) => {
      setBackground({ ...background, image: src, imageName: file.name, gradient: null, color: '#ffffff' });
      setPendingArchiveImage({ src, name: file.name });
      setBackgroundSourceOpen(false);
    }).catch(() => window.alert('Immagine non valida o illeggibile.'));
  };
  const selectArchivedBackground = (item) => {
    setBackground({ image: item.data, imageName: item.name, color: '#ffffff', gradient: null });
    setBackgroundArchiveOpen(false);
    setBackgroundSourceOpen(false);
    setBackgroundSearch('');
  };
  const archiveLocalBackground = () => {
    if (!pendingArchiveImage) return;
    const tags = pendingTags.split(',').map((tag) => tag.trim().toLocaleLowerCase('it')).filter(Boolean);
    if (!tags.length) {
      window.alert('Inserisci almeno un tag per salvare lo sfondo nell’archivio.');
      return;
    }
    const entry = {
      id: uid(),
      name: pendingArchiveImage.name,
      tags: [...new Set(tags)],
      data: pendingArchiveImage.src,
      createdAt: new Date().toISOString(),
    };
    addArchivedBackgrounds([entry]).then(() => {
      setArchivedBackgrounds((current) => [entry, ...current]);
      setPendingArchiveImage(null);
      setPendingTags('');
      setNotice('Sfondo salvato nell’archivio gestionale.');
    }).catch(() => {
      window.alert('Salvataggio nell’archivio non riuscito. Lo sfondo resta comunque caricato nel progetto.');
    });
  };
  const reorder = (direction) => {
    const index = elements.findIndex((element) => element.id === selectedId);
    if (index < 0) return;
    const nextIndex = Math.max(0, Math.min(elements.length - 1, index + direction));
    const next = [...elements];
    [next[index], next[nextIndex]] = [next[nextIndex], next[index]];
    setElements(next);
  };
  const persist = () => {
    const project = { id: projectId, eventId: event?.id || '', name: projectName.trim() || 'Invito', elements, background, updatedAt: new Date().toISOString() };
    const current = readProjects();
    const next = [...current.filter((item) => item.id !== projectId), project];
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setProjects(next);
      setNotice('Progetto invito salvato.');
    } catch {
      window.alert('Spazio di archiviazione insufficiente. Riduci immagini o dimensioni del progetto.');
    }
  };
  const loadProject = (project) => {
    setProjectId(project.id);
    setProjectName(project.name);
    setElements(project.elements || []);
    setBackground(project.background || DEFAULT_BACKGROUND);
    setSelectedId(null);
    setProjectsOpen(false);
  };
  const duplicate = () => {
    const id = uid();
    const duplicateProject = { id, eventId: event?.id || '', name: `${projectName} — copia`, elements, background, updatedAt: new Date().toISOString() };
    const next = [...readProjects(), duplicateProject];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setProjects(next);
    loadProject(duplicateProject);
    setNotice('Progetto duplicato.');
  };
  const removeProject = () => {
    if (!window.confirm(`Eliminare il progetto “${projectName}”?`)) return;
    const next = readProjects().filter((project) => project.id !== projectId);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    setProjects(next);
    setProjectId(uid());
    setProjectName(`Invito ${event?.clientName || 'evento'}`);
    setElements([]);
    setSelectedId(null);
    setNotice('Progetto eliminato.');
  };
  const renderInvitationBlob = async () => {
    setSelectedId(null);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const stage = stageRef.current;
    if (!stage) return null;
    const dataUrl = stage.toDataURL({ pixelRatio: 3, mimeType: 'image/png', quality: 0.96 });
    const rawBlob = await (await fetch(dataUrl)).blob();
    return pngAt300Dpi(rawBlob);
  };
  const archiveInvitation = async () => {
    const blob = await renderInvitationBlob();
    if (!blob) return;
    const data = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsDataURL(blob);
    });
    persist();
    try {
      await saveInvitationDocument({
        eventId: event?.id || '',
        clientId: event?.clientId || '',
        clientName: event?.clientName || '',
        name: `${projectName.trim() || 'Invito'}.png`,
        type: 'image/png',
        data,
      });
      setNotice('Invito archiviato nei documenti del cliente.');
    } catch {
      window.alert('Archiviazione dell’invito non riuscita. Riprova.');
    }
  };
  const sendWhatsApp = async () => {
    if (!whatsappNumber) {
      window.alert('Numero di telefono del cliente mancante: aggiorna la scheda cliente per l’invio su WhatsApp.');
      return;
    }
    // The popup must be opened synchronously on click: after the async canvas
    // rendering the user activation expires and the browser blocks window.open.
    const popup = window.open('about:blank', '_blank');
    try {
      if (popup) {
        popup.document.write('<p style="font-family:sans-serif;padding:24px">Preparazione invito e apertura WhatsApp…</p>');
      }
      const blob = await renderInvitationBlob();
      if (!blob) {
        popup?.close();
        return;
      }
      const fileName = `${projectName || 'invito'}.png`;
      const message = 'Ciao, ti invio la bozza del tuo invito.';
      // Native share only on phones/tablets: on desktop it can hang silently.
      const isMobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isMobile) {
        const file = new File([blob], fileName, { type: blob.type });
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: projectName, text: message });
            popup?.close();
            return;
          } catch (error) {
            if (error?.name === 'AbortError') {
              popup?.close();
              return;
            }
          }
        }
      }
      const link = document.createElement('a');
      const fileUrl = URL.createObjectURL(blob);
      link.download = fileName;
      link.href = fileUrl;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
      const chatUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
      if (popup && !popup.closed) popup.location.replace(chatUrl);
      else window.open(chatUrl, '_blank', 'noopener');
      setNotice('Invito scaricato: allegalo nella chat WhatsApp appena aperta.');
    } catch {
      popup?.close();
      window.alert('Invio su WhatsApp non riuscito. Riprova.');
    }
  };
  const backgroundImage = useKonvaImage(background.image);

  return (
    <div className="invitation-editor-overlay">
      <header className="invitation-editor-topbar">
        <div><p className="eyebrow">EDITOR INVITO</p><input value={projectName} onChange={(event) => setProjectName(event.target.value)} aria-label="Nome progetto invito" /></div>
        <div className="invitation-editor-actions">
          <button type="button" className="secondary-button" onClick={() => setProjectsOpen((value) => !value)}><Layers size={16} /> Progetti ({eventProjects.length})</button>
          <button type="button" className="secondary-button" onClick={duplicate}><Copy size={16} /> Duplica</button>
          <button type="button" className="secondary-button danger" onClick={removeProject}><Trash2 size={16} /> Elimina</button>
          <button type="button" className="primary-button" onClick={persist}><Save size={16} /> Salva progetto</button>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Chiudi editor inviti"><X size={20} /></button>
        </div>
      </header>
      {projectsOpen && <div className="invitation-project-menu">{eventProjects.length ? eventProjects.map((project) => <button key={project.id} type="button" onClick={() => loadProject(project)}><span>{project.name}</span><small>{new Date(project.updatedAt).toLocaleString('it-IT')}</small></button>) : <p>Nessun progetto salvato per questo evento.</p>}</div>}
      <div className="invitation-editor-layout">
        <aside className="invitation-tools-panel">
          <section><h3><ImagePlus size={17} /> Sfondo</h3>
            <button type="button" className="invitation-upload-wide" onClick={() => setBackgroundSourceOpen(true)}><ImagePlus size={16} /> Carica immagine</button>
            <input ref={localBackgroundInputRef} type="file" accept="image/png,image/jpeg" onChange={setBackgroundImage} hidden />
          </section>
          <section><h3><Sparkles size={17} /> Decorazioni</h3>
            <div className="invitation-overlay-upload">
              <label className="invitation-upload-wide"><ImagePlus size={16} /> Carica PNG sopra sfondo<input type="file" accept=".png,image/png" onChange={addImage} /></label>
              <small>Il PNG viene inserito come elemento trasparente, separato dallo sfondo.</small>
            </div>
          </section>
          <section><h3><Type size={17} /> Testi</h3>
            <button type="button" className="invitation-wide-button" onClick={() => addText()}><Plus size={15} /> Aggiungi testo</button>
            {!!invitationSettings.phrases?.length && <>
              <p className="invitation-phrase-title">Frasi predefinite</p>
              <div className="invitation-phrase-list">{invitationSettings.phrases.map((phrase, index) => <button type="button" key={`${phrase}-${index}`} onClick={() => addText(resolvePhrase(phrase))}>{phrase}</button>)}</div>
            </>}
            {selected?.type === 'text' && <div className="invitation-quick-text">
              <select value={selected.fontFamily} onChange={(event) => updateElement({ ...selected, fontFamily: event.target.value })}>{availableFonts.map((font) => <option key={font}>{font}</option>)}</select>
              <div className="invitation-text-buttons">
                <button className={selected.fontStyle?.includes('bold') ? 'active' : ''} onClick={() => updateElement({ ...selected, fontStyle: selected.fontStyle?.includes('bold') ? selected.fontStyle.replace('bold', '').trim() || 'normal' : `${selected.fontStyle || 'normal'} bold`.replace('normal ', '') })}>B</button>
                <button className={selected.fontStyle?.includes('italic') ? 'active' : ''} onClick={() => updateElement({ ...selected, fontStyle: selected.fontStyle?.includes('italic') ? selected.fontStyle.replace('italic', '').trim() || 'normal' : `${selected.fontStyle || 'normal'} italic`.replace('normal ', '') })}><i>I</i></button>
                <button onClick={() => updateElement({ ...selected, align: 'left' })}><AlignLeft size={15} /></button>
                <button onClick={() => updateElement({ ...selected, align: 'center' })}><AlignCenter size={15} /></button>
                <button onClick={() => updateElement({ ...selected, align: 'right' })}><AlignRight size={15} /></button>
              </div>
            </div>}
          </section>
          <section><h3><Sparkles size={17} /> Dati evento</h3><div className="invitation-data-buttons">
            {Object.entries({ name: 'Nome', age: 'Età', date: 'Data', time: 'Ora', place: 'Luogo', phone: 'Telefono', notes: 'Note' }).map(([key, label]) => <button key={key} type="button" disabled={key !== 'notes' && !eventData[key]} onClick={() => addText(eventData[key] || '')}>{label}</button>)}
          </div></section>
        </aside>
        <main className="invitation-canvas-area">
          <div className="invitation-canvas-label"><span>1200 × 1800 px</span><small>Canvas verticale · 2 colonne A/B disponibili</small></div>
          <div className="invitation-stage-wrap">
            <Stage ref={stageRef} width={WIDTH * displayScale} height={HEIGHT * displayScale} scaleX={displayScale} scaleY={displayScale} onMouseDown={(event) => event.target === event.target.getStage() && setSelectedId(null)} onTouchStart={(event) => event.target === event.target.getStage() && setSelectedId(null)}>
              <Layer>
                {background.gradient ? <Rect width={WIDTH} height={HEIGHT} fillLinearGradientStartPoint={{ x: 0, y: 0 }} fillLinearGradientEndPoint={{ x: WIDTH, y: HEIGHT }} fillLinearGradientColorStops={[0, background.gradient.from, 1, background.gradient.to]} /> : <Rect width={WIDTH} height={HEIGHT} fill={background.color || '#ffffff'} />}
                {backgroundImage && <KonvaImage image={backgroundImage} width={WIDTH} height={HEIGHT} />}
                {elements.map((element) => <CanvasElement key={element.id} element={element} selected={element.id === selectedId} onSelect={setSelectedId} onChange={updateElement} />)}
                <Transformer ref={transformerRef} rotateEnabled boundBoxFunc={(oldBox, newBox) => newBox.width < 30 || newBox.height < 20 ? oldBox : newBox} />
              </Layer>
            </Stage>
          </div>
          <div className="invitation-export-bar">
            <button type="button" className="primary-button" onClick={archiveInvitation}><FolderDown size={16} /> Salva e archivia nei documenti del cliente</button>
            <button type="button" className="secondary-button whatsapp" onClick={sendWhatsApp} title={whatsappNumber ? `Invia a ${eventData.phone}` : 'Numero cliente mancante'}><MessageCircle size={16} /> Invia su WhatsApp</button>
          </div>
        </main>
        <aside className="invitation-properties-panel">
          <h3>Proprietà</h3>
          {!selected && <p>Seleziona un elemento dal canvas.</p>}
          {selected && <>
            {selected.type === 'text' && <label>Testo<textarea value={selected.text} onChange={(event) => updateElement({ ...selected, text: event.target.value })} /></label>}
            {selected.type !== 'text' && <label>Origine<span>{selected.name || selected.variant}</span></label>}
            <div className="invitation-property-grid">
              <label>X<input type="number" value={Math.round(selected.x)} onChange={(event) => updateElement({ ...selected, x: Number(event.target.value) })} /></label>
              <label>Y<input type="number" value={Math.round(selected.y)} onChange={(event) => updateElement({ ...selected, y: Number(event.target.value) })} /></label>
              <label>Larghezza<input type="number" min="20" value={Math.round(selected.width)} onChange={(event) => updateElement({ ...selected, width: Number(event.target.value) })} /></label>
              <label>Altezza<input type="number" min="20" value={Math.round(selected.height)} onChange={(event) => updateElement({ ...selected, height: Number(event.target.value) })} /></label>
              <label>Rotazione<input type="number" min="-360" max="360" value={Math.round(selected.rotation || 0)} onChange={(event) => updateElement({ ...selected, rotation: Number(event.target.value) })} /></label>
              <label>Opacità<input type="range" min="0" max="1" step=".05" value={selected.opacity ?? 1} onChange={(event) => updateElement({ ...selected, opacity: Number(event.target.value) })} /></label>
            </div>
            {selected.type === 'text' && <>
              <label>Font<select value={selected.fontFamily} onChange={(event) => updateElement({ ...selected, fontFamily: event.target.value })}>{availableFonts.map((font) => <option key={font}>{font}</option>)}</select></label>
              <label>Grandezza<input type="number" min="8" max="240" value={selected.fontSize} onChange={(event) => updateElement({ ...selected, fontSize: Number(event.target.value) })} /></label>
              <label>Spaziatura<input type="number" min="-5" max="30" value={selected.letterSpacing || 0} onChange={(event) => updateElement({ ...selected, letterSpacing: Number(event.target.value) })} /></label>
              <label>Colore testo<input type="color" value={selected.fill || '#24301f'} onChange={(event) => updateElement({ ...selected, fill: event.target.value })} /></label>
              <button className="invitation-color-picker-button" type="button" onClick={() => setColorPicker((value) => !value)}>Seleziona colore avanzato</button>
              {colorPicker && <SketchPicker color={selected.fill || '#24301f'} onChange={(color) => updateElement({ ...selected, fill: color.hex })} />}
              <label>Spessore bordo<input type="range" min="0" max="16" value={selected.strokeWidth || 0} onChange={(event) => updateElement({ ...selected, strokeWidth: Number(event.target.value) })} /></label>
              <label>Colore bordo<input type="color" value={selected.stroke || '#000000'} onChange={(event) => updateElement({ ...selected, stroke: event.target.value })} /></label>
              <label className="invitation-check"><input type="checkbox" checked={Boolean(selected.shadow)} onChange={(event) => updateElement({ ...selected, shadow: event.target.checked ? '#000000' : '' })} /> Ombra testo</label>
            </>}
            {selected.type === 'image' && <>
              <div className="invitation-outer-border">
                <h4>Bordo esterno</h4>
                <label>Spessore<input type="range" min="0" max="60" value={selected.strokeWidth || 0} onChange={(event) => updateElement({ ...selected, strokeWidth: Number(event.target.value) })} /></label>
                <label>Colore<input type="color" value={selected.stroke || '#000000'} onChange={(event) => updateElement({ ...selected, stroke: event.target.value })} /></label>
              </div>
              <label>Scala<input type="range" min=".1" max="2" step=".05" value={Math.min(2, selected.width / 700)} onChange={(event) => { const scale = Number(event.target.value); updateElement({ ...selected, width: 700 * scale, height: 700 * scale }); }} /></label>
            </>}
            <div className="invitation-layer-actions">
              <button type="button" onClick={() => reorder(1)}><ArrowUp size={15} /> Sopra</button>
              <button type="button" onClick={() => reorder(-1)}><ArrowDown size={15} /> Sotto</button>
              <button type="button" onClick={() => updateElement({ ...selected, rotation: (selected.rotation || 0) + 15 })}><RotateCw size={15} /> Ruota</button>
              <button type="button" className="danger" onClick={() => { setElements((items) => items.filter((item) => item.id !== selectedId)); setSelectedId(null); }}><Trash2 size={15} /> Elimina</button>
            </div>
          </>}
          {notice && <div className="invitation-notice" role="status">{notice}</div>}
        </aside>
      </div>
      {backgroundSourceOpen && <div className="invitation-picker-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setBackgroundSourceOpen(false)}>
        <div className="invitation-picker-modal" role="dialog" aria-modal="true" aria-labelledby="background-source-title">
          <button type="button" className="icon-button invitation-picker-close" onClick={() => setBackgroundSourceOpen(false)} aria-label="Chiudi selezione sfondo"><X size={19} /></button>
          <p className="eyebrow">SFONDO</p>
          <h2 id="background-source-title">Da dove vuoi caricare l'immagine?</h2>
          <div className="invitation-source-options">
            <button type="button" onClick={() => { setBackgroundArchiveOpen(true); setBackgroundSourceOpen(false); }}><Layers size={25} /><strong>Archivio gestionale</strong><span>Scegli tra gli sfondi salvati</span></button>
            <button type="button" onClick={() => localBackgroundInputRef.current?.click()}><ImagePlus size={25} /><strong>Dal tuo computer</strong><span>Seleziona un file PNG, JPG o JPEG</span></button>
          </div>
        </div>
      </div>}
      {backgroundArchiveOpen && <div className="invitation-picker-backdrop">
        <div className="invitation-picker-modal invitation-archive-modal" role="dialog" aria-modal="true" aria-labelledby="background-archive-title">
          <button type="button" className="icon-button invitation-picker-close" onClick={() => setBackgroundArchiveOpen(false)} aria-label="Chiudi archivio sfondi"><X size={19} /></button>
          <p className="eyebrow">ARCHIVIO GESTIONALE</p>
          <h2 id="background-archive-title">Scegli uno sfondo</h2>
          <input value={backgroundSearch} onChange={(event) => setBackgroundSearch(event.target.value)} placeholder="Cerca per nome o tag..." aria-label="Cerca sfondi" />
          <div className="invitation-background-results">
            {filteredBackgrounds.map((item) => <button key={item.id} type="button" onClick={() => selectArchivedBackground(item)}><img src={item.data} alt={item.name} /><span>{item.name}</span><small>{item.tags?.join(', ') || 'Senza tag'}</small></button>)}
          </div>
          {!filteredBackgrounds.length && <p className="invitation-archive-empty">{archivedBackgrounds.length ? 'Nessuno sfondo trovato.' : 'L’archivio sfondi è vuoto. Puoi caricare uno sfondo dal computer.'}</p>}
        </div>
      </div>}
      {pendingArchiveImage && <div className="invitation-picker-backdrop">
        <div className="invitation-picker-modal invitation-save-archive-modal" role="dialog" aria-modal="true" aria-labelledby="save-background-title">
          <p className="eyebrow">ARCHIVIO GESTIONALE</p>
          <h2 id="save-background-title">Salvare anche questo sfondo nell'archivio?</h2>
          <img className="invitation-pending-image" src={pendingArchiveImage.src} alt={pendingArchiveImage.name} />
          <p>{pendingArchiveImage.name}</p>
          <label>Tag<input value={pendingTags} onChange={(event) => setPendingTags(event.target.value)} placeholder="Es. principesse, compleanno" autoFocus /></label>
          {!!archivedTags.length && <div className="invitation-tag-suggestions">
            <span>Tag già usati:</span>
            {archivedTags.map((tag) => <button type="button" key={tag} onClick={() => {
              const current = pendingTags.split(',').map((item) => item.trim()).filter(Boolean);
              setPendingTags([...new Set([...current, tag])].join(', '));
            }}>{tag}</button>)}
          </div>}
          <div className="invitation-save-archive-actions">
            <button type="button" className="secondary-button" onClick={() => { setPendingArchiveImage(null); setPendingTags(''); }}>No, usa solo qui</button>
            <button type="button" className="primary-button" onClick={archiveLocalBackground}><Save size={16} /> Sì, salva in archivio</button>
          </div>
        </div>
      </div>}
    </div>
  );
}
import { randomUUID } from '../../uuid';
