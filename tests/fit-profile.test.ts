import { expect, test } from 'bun:test';
import {
  bodyMeasurementFields,
  compareSizing,
  fromCentimeters,
  garmentMeasurementFields,
  isFitProfile,
  isPieceFit,
  isSizingCandidate,
  isWardrobeFitData,
  toCentimeters,
  type SizingCandidate,
  type SizingReferencePiece,
} from '../cloud/fit-profile';

const chart = {
  brand: 'Abercrombie', name: 'Khaki relaxed chinos', category: 'Bottoms', subtype: 'Trousers',
  basis: 'garment', unit: 'in', sourceUrl: 'https://retailer.example/chinos/measurements',
  sizes: [
    { size: '34 × 32', measurements: { waistCircumference: 35, inseam: 32 } },
    { size: '36 × 32', measurements: { waistCircumference: 37, inseam: 32 } },
  ],
} satisfies SizingCandidate;

const reference = {
  id: 'dockers-01', name: 'Dark gray Dockers', category: 'Bottoms', subtype: 'Trousers',
  source: 'photo', brand: 'Dockers', size: '34 × 32',
  pieceFit: {
    score: 5, fitsWell: 'Room through the thigh',
    garmentMeasurements: { waistCircumference: 94, inseam: 81.28 },
    measurementSource: { kind: 'measured' },
  },
} satisfies SizingReferencePiece;

test('body and garment guides keep different measurement definitions', () => {
  expect(bodyMeasurementFields.find(field => field.key === 'sleeveLength')?.guide).toContain('wrist');
  expect(garmentMeasurementFields('Tops').find(field => field.key === 'sleeveLength')?.guide).toContain('cuff');
  expect(garmentMeasurementFields('Bottoms').map(field => field.key)).toContain('frontRise');
  expect(bodyMeasurementFields.map(field => field.key)).not.toContain('frontRise');
  expect(toCentimeters(32.25, 'in')).toBeCloseTo(81.915);
  expect(fromCentimeters(81.915, 'in')).toBeCloseTo(32.25);
});

test('body measurements and fit annotations validate independently', () => {
  expect(isFitProfile({ bodyMeasurements: { inseam: 82, sleeveLength: 70 }, allowAgentSizing: false })).toBe(true);
  expect(isFitProfile({ bodyMeasurements: { bodyLength: 82 }, allowAgentSizing: false })).toBe(false);
  expect(isFitProfile({ bodyMeasurements: { waistCircumference: 0 }, allowAgentSizing: true })).toBe(false);
  expect(isFitProfile({ bodyMeasurements: { inseam: 82 } })).toBe(false);
  expect(isPieceFit({})).toBe(true);
  expect(isPieceFit(reference.pieceFit)).toBe(true);
  expect(isPieceFit({ score: 5.5 })).toBe(false);
  expect(isPieceFit({ fitsWell: 'a'.repeat(501) })).toBe(false);
  expect(isPieceFit({ garmentMeasurements: { inseam: Infinity } })).toBe(false);
  expect(isPieceFit({ measurementSource: { kind: 'retailer', sourceUrl: 'javascript:void(0)' } })).toBe(false);
});

test('wardrobe fit metadata accepts stable keys and rejects reserved or invalid ones', () => {
  expect(isWardrobeFitData({ pieces: { [reference.id]: reference.pieceFit } })).toBe(true);
  expect(isWardrobeFitData({ pieces: { 'bad key': {} } })).toBe(false);
  expect(isWardrobeFitData(JSON.parse('{"pieces":{"__proto__":{}}}'))).toBe(false);
  expect(isWardrobeFitData({ pieces: { constructor: {} } })).toBe(false);
  expect(isWardrobeFitData({ pieces: { 'my-closet-ok': { score: 7 } } })).toBe(false);
});

test('retailer charts require an explicit basis, usable exact source and valid rows', () => {
  expect(isSizingCandidate(chart)).toBe(true);
  expect(isSizingCandidate({ ...chart, basis: undefined })).toBe(false);
  expect(isSizingCandidate({ ...chart, sourceUrl: 'http://retailer.example/chinos' })).toBe(false);
  expect(isSizingCandidate({ ...chart, sourceUrl: 'https://ignored:secret@retailer.example/chinos' })).toBe(false);
  expect(isSizingCandidate({ ...chart, sourceUrl: 'https://127.0.0.1/private' })).toBe(false);
  expect(isSizingCandidate({ ...chart, sizes: [{ size: '34', measurements: {} }] })).toBe(false);
  expect(isSizingCandidate({ ...chart, sizes: [...chart.sizes, { ...chart.sizes[0], size: ' 34 × 32 ' }] })).toBe(false);
  expect(isSizingCandidate({ ...chart, sizes: [{ size: '34', measurements: { inseam: { min: 34, max: 32 } } }] })).toBe(false);
  expect(isSizingCandidate({ ...chart, sizes: [{ size: '32', measurements: { inseam: 300 } }] })).toBe(false);
  expect(isSizingCandidate({ ...chart, sizes: [{ size: '32', measurements: { sleeveLength: 32 } }] })).toBe(false);
  expect(isSizingCandidate({ ...chart, basis: 'body', sizes: [{ size: '32', measurements: { frontRise: 10 } }] })).toBe(false);
});

test('tagged sizes stay separate from measured dimensions across brands', () => {
  const result = compareSizing(chart, [reference]);
  expect(result.status).toBe('closest_match');
  expect(result.sourceUrl).toBe(chart.sourceUrl);
  expect(result.reference).toMatchObject({ id: reference.id, size: '34 × 32', brand: 'Dockers' });
  expect(result.rankings[0]).toMatchObject({ size: '36 × 32', matchedDimensions: ['waistCircumference', 'inseam'] });
  expect(result.rankings[1].measurements[0]).toMatchObject({ key: 'waistCircumference', relativeToChart: 'above', differenceCm: -5.1 });
});

test('unmeasured, poor-fitting, wishlist and sample records are ineligible references', () => {
  const result = compareSizing(chart, [
    { ...reference, id: 'unmeasured', pieceFit: { score: 5 } },
    { ...reference, id: 'low', pieceFit: { ...reference.pieceFit, score: 3 } },
    { ...reference, id: 'wishlist', wardrobeStatus: 'wishlist' },
    { ...reference, id: 'sample', source: 'sample' },
    { ...reference, id: 'unknown-retailer-chart', pieceFit: { ...reference.pieceFit, measurementSource: { kind: 'retailer' } } },
  ]);
  expect(result.status).toBe('insufficient_evidence');
  expect(result.rankings).toEqual([]);
  expect(compareSizing(chart, [reference], undefined, ['another-piece']).status).toBe('insufficient_evidence');
});

test('one measurement, uneven chart coverage and tied distances preserve uncertainty', () => {
  const thin = { ...reference, pieceFit: { ...reference.pieceFit, garmentMeasurements: { inseam: 81.28 } } };
  expect(compareSizing(chart, [thin]).status).toBe('insufficient_evidence');
  const uneven = { ...chart, sizes: [chart.sizes[0], { size: '36 × 32', measurements: { waistCircumference: 37 } }] };
  expect(compareSizing(uneven, [reference]).status).toBe('ambiguous');
  const tie = { ...chart, sizes: [chart.sizes[0], { ...chart.sizes[0], size: '35 × 32' }] };
  expect(compareSizing(tie, [reference]).status).toBe('ambiguous');
});

test('body advice is opt-in, category-specific and limits disclosure to comparison directions', () => {
  const bodyChart: SizingCandidate = {
    ...chart, basis: 'body',
    sizes: [
      { size: '34 × 32', measurements: { waistCircumference: { min: 33, max: 35 }, inseam: { min: 31, max: 33 }, chestCircumference: 50 } },
      { size: '36 × 32', measurements: { waistCircumference: { min: 35, max: 37 }, inseam: { min: 31, max: 33 }, chestCircumference: 44 } },
    ],
  };
  const body = { bodyMeasurements: { waistCircumference: 86.352, inseam: 82.153, chestCircumference: 111.75 } };
  expect(compareSizing(bodyChart, [reference], { ...body, allowAgentSizing: false }).rankings).toEqual([]);
  const optedIn = compareSizing(bodyChart, [], { ...body, allowAgentSizing: true });
  expect(optedIn.status).toBe('closest_match');
  expect(optedIn.rankings[0].size).toBe('34 × 32');
  expect(optedIn.rankings[0].matchedDimensions).toEqual(['waistCircumference', 'inseam']);
  const output = JSON.stringify(optedIn);
  expect(output).not.toContain('86.352');
  expect(output).not.toContain('82.153');
  expect(output).not.toContain('differenceCm');
});
