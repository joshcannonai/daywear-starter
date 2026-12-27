import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Outfits } from '../src/components/Outfits';
import { GarmentStructuredMetadata } from '../src/components/PlatformPanels';
import type { DemoLook, Garment } from '../src/lib/demo-types';

const trousers: Garment = {
  id: 'demo-11-charcoal-relaxed-trousers',
  name: 'Charcoal relaxed twill trousers',
  category: 'Bottoms',
  subtype: 'Trousers',
  color: 'Charcoal',
  material: 'Not confirmed',
  brand: 'COS',
  size: '32 x 32',
  image: '/synthetic-trousers.png',
  source: 'sample',
  wardrobeStatus: 'owned',
  catalogFitNote: 'The owner likes how these fit.',
};

test('Outfits badges agent-proposed fits with rationale, warnings, flatlay preview and feedback actions', () => {
  const proposal: DemoLook = {
    id: 'outfit-kauai-1',
    name: 'Kauai Dinner Proposal',
    itemIds: [trousers.id],
    pieces: [trousers],
    angle: 0,
    createdAt: '2026-12-19T00:00:00Z',
    source: 'saved',
    createdBy: 'agent:trip-planner',
    status: 'proposed',
    rationale: 'Balanced smart-casual look for 77°F humid evening.',
    warnings: ['Missing footwear slot — add shoes or browse footwear candidates.'],
    flatlayUrl: '/api/v1/outfits/outfit-kauai-1/flatlay.png',
    context: { place: 'Kauai', weather: { temp_f: 77 } },
  };

  const html = renderToStaticMarkup(
    <Outfits
      looks={[proposal]}
      garments={[trousers]}
      onLoad={() => {}}
      onFeedback={() => {}}
    />,
  );
  expect(html).toContain('Agent proposal');
  expect(html).toContain('agent:trip-planner');
  expect(html).toContain('Kauai');
  expect(html).toContain('77°F');
  expect(html).toContain('Balanced smart-casual look');
  expect(html).toContain('Missing footwear slot');
  expect(html).toContain('/api/v1/outfits/outfit-kauai-1/flatlay.png');
  expect(html).toContain('Keep');
  expect(html).toContain('Swap');
  expect(html).toContain('Reject');
});

test('GarmentStructuredMetadata renders warmth, formality, preference, condition, laundry, location and uncertain field confirm controls', () => {
  const html = renderToStaticMarkup(<GarmentStructuredMetadata garment={trousers} />);
  expect(html).toContain('Structured garment metadata');
  expect(html).toContain('Warmth W2');
  expect(html).toContain('smart casual');
  expect(html).toContain('Preference: liked');
  expect(html).toContain('Laundry: clean');
  expect(html).toContain('Location: closet');
  expect(html).toContain('Uncertain extracted fields');
  expect(html).toContain('Confirm material');
});
