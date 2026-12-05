import { ArrowRight, Plus } from 'lucide-react';

function SectionTemplate({ icon: Icon, title, label, description, color, cards }) {
  return (
    <div className="section-page">
      <div className="section-hero" style={{ '--section-color': color }}>
        <div className="section-hero-icon"><Icon size={30} /></div>
        <div>
          <p className="eyebrow">{label}</p>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <button className="primary-button"><Plus size={18} /> Aggiungi nuovo</button>
      </div>

      <div className="section-grid">
        {cards.map((card) => (
          <article className="data-card" key={card}>
            <div><span>{card}</span><strong>0</strong></div>
            <button>Gestisci <ArrowRight size={16} /></button>
          </article>
        ))}
      </div>

      <section className="panel section-empty">
        <p className="eyebrow">PRIMI PASSI</p>
        <h2>Questa area è pronta per i tuoi dati</h2>
        <p>Dimmi quali campi inserire e come vuoi organizzare le informazioni.</p>
        <div className="empty-table">
          <span>Nome</span><span>Stato</span><span>Data</span><span>Azioni</span>
        </div>
        <div className="empty-message">Nessun elemento ancora. La tabella verrà configurata insieme.</div>
      </section>
    </div>
  );
}

export default SectionTemplate;
