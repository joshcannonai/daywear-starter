import { useId, useState, type FormEvent } from 'react';
import {
  bodyMeasurementFields,
  fromCentimeters,
  garmentMeasurementFields,
  isFitProfile,
  isPieceFit,
  toCentimeters,
  type FitProfile,
  type MeasurementKey,
  type MeasurementUnit,
  type MeasurementValues,
  type PieceFit,
} from '../../cloud/fit-profile';
import type { Garment } from '../lib/demo-types';
import './FitProfile.css';

type MeasurementField = { key: MeasurementKey; label: string; guide?: string };
type MeasurementEntry = { unit: MeasurementUnit; value: string };
type MeasurementDraft = Partial<Record<MeasurementKey, MeasurementEntry>>;

const maxMeasurement = 300;
const readingFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 3 });

function readMeasurement(entry: MeasurementEntry): number | undefined {
  const value = entry.value.trim();
  if (!value) return undefined;
  if (!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(value)) return NaN;

  const centimeters = toCentimeters(Number(value.replace(',', '.')), entry.unit);
  return centimeters > 0 && centimeters <= maxMeasurement ? centimeters : NaN;
}

function useMeasurementDraft(initial: MeasurementValues | undefined) {
  const [unit, setUnit] = useState<MeasurementUnit>('in');
  const [draft, setDraft] = useState<MeasurementDraft>({});

  function display(key: MeasurementKey) {
    const edit = draft[key];
    if (edit?.unit === unit) return edit.value;
    const centimeters = edit ? readMeasurement(edit) : initial?.[key];
    if (centimeters === undefined) return '';
    if (Number.isNaN(centimeters)) return edit?.value ?? '';
    return readingFormat.format(fromCentimeters(centimeters, unit));
  }

  function saveValues(fields: readonly MeasurementField[]) {
    const values = { ...initial };
    for (const { key, label } of fields) {
      const edit = draft[key];
      if (!edit) continue;
      const next = readMeasurement(edit);
      if (Number.isNaN(next)) throw new Error(`Enter a positive measurement for ${label.toLowerCase()} up to ${maxMeasurement} cm (118.11 in).`);
      if (next === undefined) delete values[key];
      else values[key] = next;
    }
    return values;
  }

  return {
    unit,
    setUnit,
    display,
    saveValues,
    invalid: (key: MeasurementKey) => !!draft[key] && Number.isNaN(readMeasurement(draft[key])),
    change: (key: MeasurementKey, value: string) => setDraft(previous => ({ ...previous, [key]: { unit, value } })),
    dirty: Object.keys(draft).length > 0,
    reset: () => setDraft({}),
  };
}

function MeasurementFields({ fields, input, onEdit, showErrors }: {
  fields: readonly MeasurementField[];
  input: ReturnType<typeof useMeasurementDraft>;
  onEdit: () => void;
  showErrors: boolean;
}) {
  const id = useId();
  return <>
    <label className="fit-profile-unit">Measurement units
      <select value={input.unit} onChange={event => input.setUnit(event.target.value as MeasurementUnit)}>
        <option value="in">Inches</option>
        <option value="cm">Centimeters</option>
      </select>
    </label>
    <div className="fit-profile-grid">
      {fields.map(field => {
        const fieldId = `${id}-${field.key}`;
        const guideId = `${fieldId}-guide`;
        return <label className="fit-profile-field" key={field.key}>
          <span id={fieldId}>{field.label}</span>
          <span className="fit-profile-number">
            <input
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={15}
              value={input.display(field.key)}
              aria-labelledby={fieldId}
              aria-describedby={field.guide ? guideId : undefined}
              aria-invalid={showErrors && input.invalid(field.key) ? true : undefined}
              onChange={event => {
                input.change(field.key, event.target.value);
                onEdit();
              }}
            />
            <small aria-hidden="true">{input.unit}</small>
          </span>
          {field.guide && <small id={guideId}>{field.guide}</small>}
        </label>;
      })}
    </div>
  </>;
}

function SaveRow({ button, dirty, saved, error }: {
  button: string;
  dirty: boolean;
  saved: boolean;
  error: string;
}) {
  return <div className="fit-profile-save">
    <button type="submit" className="button" disabled={!dirty}>{button}</button>
    <span role="status">{saved ? 'Saved' : ''}</span>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function BodyMeasurementsForm({ profile, onSave }: {
  profile?: FitProfile;
  onSave: (profile: FitProfile) => void;
}) {
  const input = useMeasurementDraft(profile?.bodyMeasurements);
  const [allowAgentSizing, setAllowAgentSizing] = useState<boolean>();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const allowed = allowAgentSizing ?? profile?.allowAgentSizing ?? false;
  const permissionId = useId();

  function clearFeedback() {
    setError('');
    setSaved(false);
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const next = { bodyMeasurements: input.saveValues(bodyMeasurementFields), allowAgentSizing: allowed };
      if (!isFitProfile(next)) throw new Error('Check your body measurement entries.');
      onSave(next);
      input.reset();
      setAllowAgentSizing(undefined);
      setError('');
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save your body measurements.');
    }
  }

  return <details className="fit-profile">
    <summary>Body measurements</summary>
    <form className="fit-profile-form" onSubmit={save}>
      <p>Measure your body with a soft tape. Leave any fields you do not know blank. These measurements sync to your private wardrobe when signed in.</p>
      <MeasurementFields fields={bodyMeasurementFields} input={input} onEdit={clearFeedback} showErrors={!!error} />
      <label className="fit-profile-permission">
        <input
          type="checkbox"
          checked={allowed}
          aria-labelledby={`${permissionId}-label`}
          aria-describedby={`${permissionId}-description`}
          onChange={event => {
            setAllowAgentSizing(event.target.checked);
            clearFeedback();
          }}
        />
        <span>
          <strong id={`${permissionId}-label`}>Let connected DayWear agents use body measurements for sizing</strong>
          <small id={`${permissionId}-description`}>Agents can compare retailer body-size charts with your measurements and receive the comparison results. The tool keeps the raw measurements private.</small>
        </span>
      </label>
      <SaveRow button="Save body measurements" dirty={input.dirty || allowAgentSizing !== undefined} saved={saved} error={error} />
    </form>
  </details>;
}

type PieceDraft = {
  description?: string;
  score?: string;
  fitsWell?: string;
  fitIssues?: string;
  source?: NonNullable<PieceFit['measurementSource']>['kind'] | '';
  sourceUrl?: string;
};

export function PieceFitForm({ garment, fit, onSave }: {
  garment: Garment;
  fit?: PieceFit;
  onSave: (fit: PieceFit) => void;
}) {
  const fields = garmentMeasurementFields(garment.category);
  const input = useMeasurementDraft(fit?.garmentMeasurements);
  const [draft, setDraft] = useState<PieceDraft>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const owned = garment.wardrobeStatus !== 'wishlist';
  const description = draft.description ?? fit?.description ?? '';
  const score = draft.score ?? fit?.score?.toString() ?? '';
  const fitsWell = draft.fitsWell ?? fit?.fitsWell ?? '';
  const fitIssues = draft.fitIssues ?? fit?.fitIssues ?? '';
  const source = draft.source ?? fit?.measurementSource?.kind ?? '';
  const sourceUrl = draft.sourceUrl ?? fit?.measurementSource?.sourceUrl ?? '';

  function clearFeedback() {
    setError('');
    setSaved(false);
  }

  function edit(patch: PieceDraft) {
    setDraft(previous => ({ ...previous, ...patch }));
    clearFeedback();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const measurements = input.saveValues(fields);
      const hasMeasurements = Object.keys(measurements).length > 0;
      if (hasMeasurements && !source) throw new Error('Choose a source for these garment measurements.');
      if (hasMeasurements && source === 'retailer') {
        let chart: URL | undefined;
        try { chart = new URL(sourceUrl.trim()); } catch { /* The form reports an invalid chart link below. */ }
        if (!chart || chart.protocol !== 'https:' || chart.username || chart.password) {
          throw new Error('Enter the retailer’s full HTTPS garment measurement chart link.');
        }
      }
      const next: PieceFit = {};
      if (description.trim()) next.description = description.trim();
      if (score) next.score = Number(score);
      if (fitsWell.trim()) next.fitsWell = fitsWell.trim();
      if (fitIssues.trim()) next.fitIssues = fitIssues.trim();
      if (hasMeasurements && source) {
        next.garmentMeasurements = measurements;
        next.measurementSource = source === 'retailer'
          ? { kind: source, sourceUrl: sourceUrl.trim() }
          : { kind: source };
      }
      if (!isPieceFit(next)) throw new Error('Check your fit details and garment measurements.');
      onSave(next);
      input.reset();
      setDraft({});
      setError('');
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save fit details.');
    }
  }

  return <details className="fit-profile">
    <summary>Fit details</summary>
    <form className="fit-profile-form" onSubmit={save}>
      <p>Use these details to help connected DayWear agents compare pieces in your wardrobe and advise on purchases.</p>
      <label className="fit-profile-field">Garment description
        <textarea rows={2} maxLength={500} value={description} onChange={event => edit({ description: event.target.value })} />
      </label>
      {owned && <>
        <label className="fit-profile-unit">Fit rating
          <select value={score} onChange={event => edit({ score: event.target.value })}>
            <option value="">Unrated</option>
            <option value="1">1 · Poor fit</option>
            <option value="2">2 · Below average</option>
            <option value="3">3 · Okay</option>
            <option value="4">4 · Good fit</option>
            <option value="5">5 · Excellent fit</option>
          </select>
        </label>
        <div className="fit-profile-grid">
          <label className="fit-profile-field">What fits well
            <textarea rows={2} maxLength={500} value={fitsWell} onChange={event => edit({ fitsWell: event.target.value })} />
          </label>
          <label className="fit-profile-field">What could fit better
            <textarea rows={2} maxLength={500} value={fitIssues} onChange={event => edit({ fitIssues: event.target.value })} />
          </label>
        </div>
      </>}
      {fields.length > 0 && <fieldset className="fit-profile-measurement-group">
        <legend>Garment measurements</legend>
        <p>Measure this piece laid flat, or use a retailer chart for this exact garment and size. If you measure a flat width, double it for circumference fields.</p>
        <MeasurementFields fields={fields} input={input} onEdit={clearFeedback} showErrors={!!error} />
        <label className="fit-profile-field">Measurement source
          <select value={source} onChange={event => edit({ source: event.target.value as PieceDraft['source'] })}>
            <option value="">Choose a source</option>
            <option value="measured">Measured with a tape</option>
            <option value="retailer">Retailer garment measurement chart</option>
          </select>
        </label>
        {source === 'retailer' && <label className="fit-profile-field">Retailer chart link
          <input type="url" maxLength={2048} value={sourceUrl} onChange={event => edit({ sourceUrl: event.target.value })} />
        </label>}
      </fieldset>}
      <SaveRow button="Save fit details" dirty={input.dirty || Object.keys(draft).length > 0} saved={saved} error={error} />
    </form>
  </details>;
}
