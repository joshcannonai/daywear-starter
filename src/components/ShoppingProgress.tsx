import type { DemoController } from '../lib/demo-types';
import { ShoppingGlobe } from './beautiful-ui-shopping/ShoppingGlobe';
import './ShoppingProgress.css';

export function ShoppingProgress({ demo }: { demo: DemoController }) {
  const entries = Object.values(demo.shopping);
  const complete = entries.filter((item) => item.status === 'ready').length;
  if (!entries.length || complete === entries.length) return null;
  return <div className="shopping-progress" role="status" aria-live="polite">
    <ShoppingGlobe />
    <div><span>Preparing shopping links</span><small>Sample sources · {complete} of {entries.length}</small></div>
    <span className="shopping-progress-track" role="progressbar" aria-label="Sample shopping links prepared" aria-valuenow={complete} aria-valuemin={0} aria-valuemax={entries.length}><span style={{ width: `${complete / entries.length * 100}%` }} /></span>
  </div>;
}
