export type MeasurementUnit = 'in' | 'cm';

export type MeasurementKey =
  | 'waistCircumference' | 'hipCircumference' | 'inseam' | 'thighCircumference'
  | 'chestCircumference' | 'shoulderWidth' | 'upperArmCircumference' | 'sleeveLength'
  | 'bodyLength' | 'frontRise' | 'legOpeningCircumference';

export type MeasurementValues = Partial<Record<MeasurementKey, number>>;
export type FitProfile = { bodyMeasurements: MeasurementValues; allowAgentSizing: boolean };
export type PieceFit = {
  description?: string;
  score?: number;
  fitsWell?: string;
  fitIssues?: string;
  garmentMeasurements?: MeasurementValues;
  measurementSource?: { kind: 'measured' | 'retailer'; sourceUrl?: string };
};
export type WardrobeFitData = { profile?: FitProfile; pieces: Record<string, PieceFit> };

type MeasurementField = { key: MeasurementKey; label: string; guide?: string };

export const bodyMeasurementFields: readonly MeasurementField[] = [
  { key: 'waistCircumference', label: 'Waist', guide: 'Around your natural waist.' },
  { key: 'hipCircumference', label: 'Hips / seat', guide: 'Around the fullest part of your hips.' },
  { key: 'inseam', label: 'Inseam', guide: 'From the crotch to the ankle along the inside leg.' },
  { key: 'thighCircumference', label: 'Thigh', guide: 'Around the fullest part of your thigh.' },
  { key: 'chestCircumference', label: 'Chest', guide: 'Around the fullest part of your chest.' },
  { key: 'shoulderWidth', label: 'Shoulder width', guide: 'Across your back from shoulder point to shoulder point.' },
  { key: 'upperArmCircumference', label: 'Upper arm', guide: 'Around the widest part of your upper arm.' },
  { key: 'sleeveLength', label: 'Arm length', guide: 'From the shoulder point to the wrist.' },
];

const lowerGarmentFields: readonly MeasurementField[] = [
  { key: 'waistCircumference', label: 'Waist around', guide: 'Double the laid-flat waistband width.' },
  { key: 'hipCircumference', label: 'Seat around', guide: 'Double the laid-flat width across the seat.' },
  { key: 'inseam', label: 'Inseam', guide: 'Measure the inner seam from crotch to hem.' },
  { key: 'thighCircumference', label: 'Thigh around', guide: 'Double the laid-flat thigh width.' },
  { key: 'frontRise', label: 'Front rise', guide: 'Measure the front seam from the crotch to the top of the waistband.' },
  { key: 'legOpeningCircumference', label: 'Leg opening around', guide: 'Double the laid-flat width across one hem.' },
];

const upperGarmentFields: readonly MeasurementField[] = [
  { key: 'chestCircumference', label: 'Chest around', guide: 'Double the laid-flat armpit-to-armpit width.' },
  { key: 'shoulderWidth', label: 'Shoulder width', guide: 'Measure shoulder seam to shoulder seam across the back.' },
  { key: 'sleeveLength', label: 'Sleeve length', guide: 'Measure from the shoulder seam to the cuff.' },
  { key: 'upperArmCircumference', label: 'Upper sleeve around', guide: 'Double the laid-flat upper sleeve width.' },
  { key: 'bodyLength', label: 'Garment length', guide: 'Measure from the high shoulder point to the hem.' },
];

export function garmentMeasurementFields(category: string): readonly MeasurementField[] {
  if (category === 'Bottoms') return lowerGarmentFields;
  if (category === 'Tops' || category === 'Layers') return upperGarmentFields;
  return [];
}

const bodyKeys = bodyMeasurementFields.map(({ key }) => key);
const garmentKeys = [...lowerGarmentFields, ...upperGarmentFields].map(({ key }) => key);
const categoryNames = ['Tops', 'Layers', 'Bottoms', 'Shoes', 'Accessories'] as const;
const maxNoteLength = 500;
const maxSourceLength = 2048;
const maxMeasurementCm = 300;
const maxChartSizes = 30;
const minimumDimensionsForClosestMatch = 2;

export const toCentimeters = (value: number, unit: MeasurementUnit) => unit === 'in' ? value * 2.54 : value;
export const fromCentimeters = (value: number, unit: MeasurementUnit) => unit === 'in' ? value / 2.54 : value;

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, allowed: readonly string[]) => Object.keys(value).every(key => allowed.includes(key));
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || text(value, max);
const validMeasurement = (value: unknown, unit: MeasurementUnit = 'cm'): value is number => (
  typeof value === 'number' && Number.isFinite(value) && value > 0 && toCentimeters(value, unit) <= maxMeasurementCm
);
const validValues = (value: unknown, allowed: readonly MeasurementKey[]) => (
  object(value) && only(value, allowed) && Object.values(value).every(measurement => validMeasurement(measurement))
);

function validSource(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > maxSourceLength || !/^https:\/\//.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const source = new URL(value);
    return source.protocol === 'https:' && /\.[a-z][a-z0-9-]*$/i.test(source.hostname) && !source.username && !source.password;
  } catch { return false; }
}

export function isFitProfile(value: unknown): value is FitProfile {
  return object(value) && only(value, ['bodyMeasurements', 'allowAgentSizing']) &&
    typeof value.allowAgentSizing === 'boolean' && validValues(value.bodyMeasurements, bodyKeys);
}

export function isPieceFit(value: unknown): value is PieceFit {
  if (!object(value) || !only(value, ['description', 'score', 'fitsWell', 'fitIssues', 'garmentMeasurements', 'measurementSource'])) return false;
  if (![value.description, value.fitsWell, value.fitIssues].every(note => optionalText(note, maxNoteLength))) return false;
  if (value.score !== undefined && !(typeof value.score === 'number' && Number.isInteger(value.score) && value.score >= 1 && value.score <= 5)) return false;
  if (value.garmentMeasurements !== undefined && !validValues(value.garmentMeasurements, garmentKeys)) return false;
  const source = value.measurementSource;
  return source === undefined || (object(source) && only(source, ['kind', 'sourceUrl']) &&
    (source.kind === 'measured' || source.kind === 'retailer') && (source.sourceUrl === undefined || validSource(source.sourceUrl)));
}

export function isWardrobeFitData(value: unknown): value is WardrobeFitData {
  if (!object(value) || !only(value, ['profile', 'pieces']) || !object(value.pieces)) return false;
  if (value.profile !== undefined && !isFitProfile(value.profile)) return false;
  const pieces = Object.entries(value.pieces);
  return pieces.length <= 2000 && pieces.every(([id, fit]) => (
    /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(id) && id !== 'constructor' && id !== 'prototype' && isPieceFit(fit)
  ));
}

type ChartMeasurement = number | { min: number; max: number };
type ChartMeasurements = Partial<Record<MeasurementKey, ChartMeasurement>>;
type ChartSize = { size: string; measurements: ChartMeasurements };
export type SizingCandidate = {
  brand?: string;
  name: string;
  category: typeof categoryNames[number];
  subtype?: string;
  basis: 'body' | 'garment';
  unit: MeasurementUnit;
  sourceUrl: string;
  sizes: ChartSize[];
};

const textSchema = { type: 'string', minLength: 1, maxLength: 200 };
const measurementSchema = { type: 'number', exclusiveMinimum: 0, maximum: maxMeasurementCm };
const chartValueSchema = { oneOf: [measurementSchema, { type: 'object', properties: { min: measurementSchema, max: measurementSchema }, required: ['min', 'max'], additionalProperties: false }] };
const chartMeasurementsSchema = (keys: readonly MeasurementKey[]) => ({
  type: 'object', minProperties: 1, additionalProperties: false,
  properties: Object.fromEntries(keys.map(key => [key, chartValueSchema])),
});
const chartSizeSchema = (keys: readonly MeasurementKey[]) => ({
  type: 'object', required: ['size', 'measurements'], additionalProperties: false,
  properties: { size: { ...textSchema, maxLength: 60 }, measurements: chartMeasurementsSchema(keys) },
});

export const sizingCandidateSchema = {
  type: 'object', additionalProperties: false,
  required: ['name', 'category', 'basis', 'unit', 'sourceUrl', 'sizes'],
  properties: {
    name: textSchema,
    brand: textSchema,
    category: { type: 'string', enum: categoryNames },
    subtype: textSchema,
    basis: { type: 'string', enum: ['body', 'garment'], description: 'Whether the chart gives recommended body dimensions or actual garment dimensions.' },
    unit: { type: 'string', enum: ['in', 'cm'] },
    sourceUrl: { type: 'string', format: 'uri', maxLength: maxSourceLength, pattern: '^https://', description: 'Direct retailer or brand product chart supporting these measurements.' },
    sizes: { type: 'array', minItems: 1, maxItems: maxChartSizes, items: chartSizeSchema(garmentKeys) },
  },
  allOf: [{
    if: { properties: { basis: { const: 'body' } } },
    then: { properties: { sizes: { items: chartSizeSchema(bodyKeys) } } },
  }],
};

function validChartMeasurement(value: unknown, unit: MeasurementUnit): value is ChartMeasurement {
  return validMeasurement(value, unit) || (object(value) && only(value, ['min', 'max']) &&
    validMeasurement(value.min, unit) && validMeasurement(value.max, unit) && value.min <= value.max);
}

export function isSizingCandidate(value: unknown): value is SizingCandidate {
  if (!object(value) || !only(value, ['brand', 'name', 'category', 'subtype', 'basis', 'unit', 'sourceUrl', 'sizes'])) return false;
  if (!text(value.name, 200) || !optionalText(value.brand, 200) || !optionalText(value.subtype, 200) || !validSource(value.sourceUrl)) return false;
  if (!categoryNames.some(category => value.category === category) || (value.basis !== 'body' && value.basis !== 'garment')) return false;
  const unit = value.unit;
  if (unit !== 'cm' && unit !== 'in') return false;
  if (!Array.isArray(value.sizes) || value.sizes.length < 1 || value.sizes.length > maxChartSizes) return false;
  const keys = value.basis === 'body' ? bodyKeys : garmentMeasurementFields(String(value.category)).map(({ key }) => key);
  const seen = new Set<string>();
  for (const row of value.sizes) {
    if (!object(row) || !only(row, ['size', 'measurements']) || typeof row.size !== 'string' || !text(row.size, 60) ||
      !object(row.measurements) || !only(row.measurements, keys)) return false;
    const measurements = Object.values(row.measurements);
    if (!measurements.length || !measurements.every(measurement => validChartMeasurement(measurement, unit))) return false;
    const size = row.size.trim().toLowerCase();
    if (seen.has(size)) return false;
    seen.add(size);
  }
  return true;
}

export type SizingReferencePiece = {
  id?: unknown; name?: unknown; category?: unknown; subtype?: unknown; source?: unknown;
  wardrobeStatus?: unknown; brand?: unknown; size?: unknown; pieceFit?: unknown;
};

type Reference = {
  id: string;
  name: string;
  brand?: string;
  size?: string;
  subtype?: string;
  fitScore: number;
  fitsWell?: string;
  fitIssues?: string;
  measurementSource: NonNullable<PieceFit['measurementSource']>;
};

type RelativeToChart = 'below' | 'within' | 'above';
type Rank = {
  size: string;
  matchedDimensions: MeasurementKey[];
  measurements: { key: MeasurementKey; relativeToChart: RelativeToChart; differenceCm?: number }[];
};

type SizingComparison = {
  status: 'closest_match' | 'ambiguous' | 'insufficient_evidence';
  basis: SizingCandidate['basis'];
  sourceUrl: string;
  candidate: Pick<SizingCandidate, 'name' | 'brand' | 'category' | 'subtype' | 'unit'>;
  rankings: Rank[];
  reference?: Reference;
  notes: string[];
};

function findReference(candidate: SizingCandidate, pieces: readonly SizingReferencePiece[], referencePieceIds?: readonly string[]) {
  const preferred = referencePieceIds ? new Set(referencePieceIds) : null;
  const chartKeys = new Set(candidate.sizes.flatMap(row => Object.keys(row.measurements)));
  const options = [];
  for (const piece of pieces) {
    if (typeof piece.id !== 'string' || typeof piece.name !== 'string' || piece.category !== candidate.category ||
      (piece.wardrobeStatus ?? 'owned') !== 'owned' || piece.source === 'sample' || (preferred && !preferred.has(piece.id))) continue;
    const fit = piece.pieceFit;
    if (!isPieceFit(fit) || fit.score === undefined || fit.score < 4 || !fit.garmentMeasurements || !fit.measurementSource ||
      (fit.measurementSource.kind === 'retailer' && !fit.measurementSource.sourceUrl)) continue;
    const overlap = Object.keys(fit.garmentMeasurements).filter(key => chartKeys.has(key)).length;
    if (!overlap) continue;
    const measurements = fit.garmentMeasurements;
    const minimumOverlap = Math.min(...candidate.sizes.map(row => (
      Object.keys(row.measurements).filter(key => Object.hasOwn(measurements, key)).length
    )));
    const sameSubtype = typeof piece.subtype === 'string' && candidate.subtype !== undefined &&
      piece.subtype.trim().toLowerCase() === candidate.subtype.trim().toLowerCase();
    const sameBrand = typeof piece.brand === 'string' && candidate.brand !== undefined &&
      piece.brand.trim().toLowerCase() === candidate.brand.trim().toLowerCase();
    const reference: Reference = {
      id: piece.id, name: piece.name,
      ...(typeof piece.brand === 'string' ? { brand: piece.brand } : {}),
      ...(typeof piece.size === 'string' ? { size: piece.size } : {}),
      ...(typeof piece.subtype === 'string' ? { subtype: piece.subtype } : {}),
      ...(fit.fitsWell ? { fitsWell: fit.fitsWell } : {}),
      ...(fit.fitIssues ? { fitIssues: fit.fitIssues } : {}),
      fitScore: fit.score, measurementSource: fit.measurementSource,
    };
    options.push({ reference, measurements, overlap, minimumOverlap, sameSubtype, sameBrand });
  }
  return options.sort((a, b) => (
    Number(b.minimumOverlap >= minimumDimensionsForClosestMatch) - Number(a.minimumOverlap >= minimumDimensionsForClosestMatch) ||
    Number(b.overlap >= minimumDimensionsForClosestMatch) - Number(a.overlap >= minimumDimensionsForClosestMatch) ||
    Number(b.sameSubtype) - Number(a.sameSubtype) || b.minimumOverlap - a.minimumOverlap || b.overlap - a.overlap ||
    Number(b.sameBrand) - Number(a.sameBrand) || b.reference.fitScore - a.reference.fitScore
  ))[0];
}

function comparableBodyKeys(category: SizingCandidate['category']): readonly MeasurementKey[] {
  if (category === 'Bottoms') return ['waistCircumference', 'hipCircumference', 'inseam', 'thighCircumference'];
  if (category === 'Tops' || category === 'Layers') return ['chestCircumference', 'shoulderWidth', 'upperArmCircumference', 'sleeveLength', 'waistCircumference'];
  return [];
}

export function compareSizing(
  candidate: SizingCandidate,
  pieces: readonly SizingReferencePiece[],
  profile?: FitProfile,
  referencePieceIds?: readonly string[],
): SizingComparison {
  const { basis, sourceUrl, name, brand, category, subtype, unit } = candidate;
  const base = { basis, sourceUrl, candidate: { name, brand, category, subtype, unit } };
  const insufficient = (note: string): SizingComparison => ({ ...base, status: 'insufficient_evidence', rankings: [], notes: [note] });
  const reference = basis === 'garment' ? findReference(candidate, pieces, referencePieceIds) : undefined;
  if (basis === 'garment' && !reference) return insufficient('A comparison needs an owned garment in this category with a fit score of at least 4/5 and measured dimensions from a recorded source. Tag sizes do not establish actual dimensions.');
  if (basis === 'body' && !profile?.allowAgentSizing) return insufficient('Enable agent sizing with body measurements in the private fit profile to compare a body size chart.');
  const personalMeasurements = (basis === 'body' ? profile?.bodyMeasurements : reference?.measurements) ?? {};
  const dimensions = basis === 'body' ? comparableBodyKeys(category) : garmentMeasurementFields(category).map(({ key }) => key);
  const rows = candidate.sizes.map(row => {
    const measurements: Rank['measurements'] = [];
    let totalDistance = 0;
    for (const key of dimensions) {
      const value = row.measurements[key];
      const personal = personalMeasurements[key];
      if (value === undefined || personal === undefined) continue;
      const minimum = toCentimeters(typeof value === 'number' ? value : value.min, unit);
      const maximum = toCentimeters(typeof value === 'number' ? value : value.max, unit);
      const difference = personal < minimum ? minimum - personal : personal > maximum ? maximum - personal : 0;
      totalDistance += Math.abs(difference);
      measurements.push({
        key,
        relativeToChart: difference > 0 ? 'below' : difference < 0 ? 'above' : 'within',
        ...(basis === 'garment' ? { differenceCm: Math.round(difference * 100) / 100 } : {}),
      });
    }
    const matchedDimensions = measurements.map(({ key }) => key);
    const rank: Rank = { size: row.size, matchedDimensions, measurements };
    return { rank, distance: matchedDimensions.length ? totalDistance / matchedDimensions.length : Infinity };
  }).sort((a, b) => b.rank.matchedDimensions.length - a.rank.matchedDimensions.length || a.distance - b.distance);

  const first = rows[0];
  const second = rows[1];
  const count = first?.rank.matchedDimensions.length ?? 0;
  const rankings = rows.map(({ rank }) => rank);
  const common = first?.rank.matchedDimensions.join(',');
  const unequalCoverage = rows.some(row => row.rank.matchedDimensions.join(',') !== common);
  const close = second && Math.abs(first.distance - second.distance) < 0.5;
  const status = count < minimumDimensionsForClosestMatch ? 'insufficient_evidence' : unequalCoverage || close ? 'ambiguous' : 'closest_match';
  const notes = [basis === 'body'
    ? 'This uses the provided body size chart. Raw body measurements are not included.'
    : 'This compares actual garment measurements. Positive differences mean the chart measurement is larger than the reference, and negative differences mean it is smaller.'];
  if (count < minimumDimensionsForClosestMatch) notes.push('Fewer than two recorded dimensions overlap with the chart.');
  else if (unequalCoverage) notes.push('Sizes have different measurement coverage, so the rankings cannot establish one best match.');
  else if (close) notes.push('The leading sizes are less than 0.5 cm apart on average, so the available measurements do not distinguish them.');
  if (subtype && reference && !reference.sameSubtype) notes.push('The reference is from the same wardrobe category. Its cut may differ.');
  notes.push('This comparison uses the supplied chart. Fabric, cut and wearing preference can change fit.');
  return { ...base, status, rankings, ...(reference ? { reference: reference.reference } : {}), notes };
}
