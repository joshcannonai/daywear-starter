import { useEffect, useMemo } from 'react';
import { buildDemoOutfitPayload } from '../outfit-widget/demo-payload';
import { OutfitWidgetView } from '../outfit-widget/OutfitWidgetView';
import { DaywearBrand } from './DaywearBrand';
import './outfit-swap-page.css';

/** Public demo of the outfit widget using only bundled sample garments. */
export function OutfitDemoPage() {
  const payload = useMemo(() => buildDemoOutfitPayload(), []);
  useEffect(() => {
    document.title = 'Outfit demo · DayWear';
  }, []);
  return (
    <div className="swap-page">
      <div className="swap-shell">
        <div className="swap-topbar">
          <a className="swap-brand-link" href="/">
            <DaywearBrand />
          </a>
          <a className="swap-closet-link" href="/">
            Open DayWear
          </a>
        </div>
        <OutfitWidgetView
          payload={payload}
          wide
          notice="Demo wardrobe with sample garments. Saving is simulated and nothing leaves this page."
          onSave={async () => ({ ok: true, message: 'Saved (simulated demo)' })}
        />
      </div>
    </div>
  );
}

export default OutfitDemoPage;
