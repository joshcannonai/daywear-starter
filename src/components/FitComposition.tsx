import { useState, type CSSProperties } from 'react';
import type { DemoController, Garment } from '../lib/demo-types';
import { Modal, Button } from '../prototypes/shared';

const slots = [
  { category: 'Tops', label: 'Top', className: 'top' },
  { category: 'Layers', label: 'Layer', className: 'layer' },
  { category: 'Bottoms', label: 'Bottoms', className: 'bottoms' },
  { category: 'Accessories', label: 'Accessories', className: 'accessories' },
  { category: 'Shoes', label: 'Shoes', className: 'shoes' },
] as const;

export function FitComposition({ garments, demo }: { garments: Garment[]; demo: DemoController }) {
  const [layout, setLayout] = useState<'classic' | 'editorial' | 'grid'>('classic');
  const [scale,setScale]=useState(1);
  const [pendingRemoval, setPendingRemoval] = useState<Garment | null>(null);
  return <section className="fit-layout-preview" aria-label="Flat lay preview">
    <div className="fit-layout-options" role="group" aria-label="Flat lay arrangement">
      {(['classic', 'editorial', 'grid'] as const).map(option => <button key={option} type="button" aria-pressed={layout === option} onClick={() => setLayout(option)}>{option === 'classic' ? 'Classic' : option === 'editorial' ? 'Editorial' : 'Grid'}</button>)}
    </div>
    <label className="fit-size-control"><span>Piece size</span><input aria-label="Piece size" type="range" min="0.8" max="1.35" step="0.05" value={scale} onChange={event=>setScale(Number(event.target.value))}/><output>{Math.round(scale*100)}%</output></label>
    <div style={{'--piece-scale':scale} as CSSProperties} className={`fit-composition layout-${layout} ${garments.length ? 'has-pieces' : 'is-empty'}`} aria-label="Your selected clothing composition">
    {slots.filter(slot => slot.category !== 'Accessories' || garments.some(piece => piece.category === 'Accessories')).map(slot => {
      const piece = garments.find(item => item.category === slot.category);
      return <div key={slot.category} className={`fit-composition-slot slot-${slot.className} ${piece ? 'is-filled' : ''}`}>
        {piece ? <>
          <img key={piece.id} src={piece.image} alt={piece.name} />
          <button className="fit-piece-remove" onClick={() => setPendingRemoval(piece)} aria-label={`Remove ${piece.name} from your fit`}><span>Remove item?</span></button>
          <span className="fit-composition-caption">{piece.name}</span>
        </> : <span className="fit-slot-label">{slot.label}{slot.category === 'Layers' && <small>Optional</small>}</span>}
      </div>;
    })}
    {!garments.length && <p className="fit-composition-invitation">Start with a piece you love.</p>}
  </div>
    {pendingRemoval && <Modal title="Remove from Your Fit?" className="fit-remove-dialog" onClose={() => setPendingRemoval(null)}>
      <p>Remove {pendingRemoval.name} from this fit? It will stay in your wardrobe.</p>
      <div className="fit-remove-actions"><Button onClick={() => setPendingRemoval(null)}>Keep item</Button><Button primary onClick={() => {
        if (garments.some(piece => piece.id === pendingRemoval.id)) demo.toggleGarment(pendingRemoval.id);
        setPendingRemoval(null);
      }}>Remove item</Button></div>
    </Modal>}
  </section>;
}
