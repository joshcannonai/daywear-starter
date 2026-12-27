import type { Category, Garment, ShoppingSource, WardrobeFilter } from './demo-types';

const SUBTYPES: Record<string, string> = {
  hoodie: 'Hoodies', 'black-shoes': 'Sneakers', 'white-shoes': 'Sneakers', 'cream-knit': 'Knitwear',
  'blue-tee': 'Short sleeve', 'charcoal-tee': 'Short sleeve', 'white-tee': 'Short sleeve',
  'gray-joggers': 'Joggers', 'black-joggers': 'Joggers', cargo: 'Cargo', jeans: 'Jeans',
  'tan-trousers': 'Trousers', 'print-shirt': 'Collared', polo: 'Collared', shorts: 'Shorts',
};

/** Sample catalog with prepared clothing-only cutouts; names and tags are illustrative. */
export const allGarments: Garment[] = [
  { id: 'hoodie', name: 'Everyday hoodie', category: 'Layers', color: 'Blue', material: 'Cotton fleece' },
  { id: 'black-shoes', name: 'Black court sneakers', category: 'Shoes', color: 'Black', material: 'Leather' },
  { id: 'white-shoes', name: 'White court sneakers', category: 'Shoes', color: 'White', material: 'Leather' },
  { id: 'cream-knit', name: 'Sunday knit', category: 'Layers', color: 'Cream', material: 'Cotton knit' },
  { id: 'blue-tee', name: 'Washed blue tee', category: 'Tops', color: 'Blue', material: 'Cotton' },
  { id: 'charcoal-tee', name: 'Charcoal pocket tee', category: 'Tops', color: 'Charcoal', material: 'Cotton' },
  { id: 'white-tee', name: 'Essential white tee', category: 'Tops', color: 'White', material: 'Cotton' },
  { id: 'gray-joggers', name: 'Gray lounge joggers', category: 'Bottoms', color: 'Gray', material: 'Cotton jersey' },
  { id: 'black-joggers', name: 'Black lounge joggers', category: 'Bottoms', color: 'Black', material: 'Cotton jersey' },
  { id: 'cargo', name: 'Charcoal cargo pants', category: 'Bottoms', color: 'Charcoal', material: 'Cotton twill' },
  { id: 'jeans', name: 'Straight blue jeans', category: 'Bottoms', color: 'Indigo', material: 'Denim' },
  { id: 'tan-trousers', name: 'Weekend trousers', category: 'Bottoms', color: 'Tan', material: 'Cotton twill' },
  { id: 'print-shirt', name: 'Printed vacation shirt', category: 'Tops', color: 'Cream', material: 'Linen blend' },
  { id: 'polo', name: 'Classic polo', category: 'Tops', color: 'Navy', material: 'Cotton piqué' },
  { id: 'shorts', name: 'Easy summer shorts', category: 'Bottoms', color: 'Stone', material: 'Cotton' },
].map((garment) => ({ ...garment, subtype: SUBTYPES[garment.id], category: garment.category as Garment['category'], image: `/demo/${garment.id}.png`, source: 'sample' as const }));
// No backImage is supplied: the demo must show an unavailable state, never a mirrored front.

export const demoGarments = allGarments;
export function subtypeOptions(category: Category, garments: Garment[]): string[] {
  return ['All', ...new Set(garments.filter((garment) => category === 'All' || garment.category === category).map((garment) => garment.subtype))];
}

/** Search destinations only. None represents a found, checked, or priced listing. */
export function sampleShoppingSources(garment: Garment): ShoppingSource[] {
  const query = encodeURIComponent([garment.brand, garment.name].filter(Boolean).join(' '));
  return [
    { id: 'official', label: garment.brand ? `${garment.brand} official store search` : 'Brand & retailer search', url: `https://www.google.com/search?q=${query}%20official%20store`, kind: 'search', verified: false },
    { id: 'ebay', label: 'eBay', url: `https://www.ebay.com/sch/i.html?_nkw=${query}`, kind: 'search', verified: false },
    { id: 'grailed', label: 'Grailed', url: `https://www.grailed.com/search?query=${query}`, kind: 'search', verified: false },
  ];
}
export const SAMPLE_OUTFIT_IDS = ['charcoal-tee', 'gray-joggers'] as const;
export const ANGLE_LABELS = ['Front', 'Front right', 'Right', 'Back right', 'Back', 'Back left', 'Left', 'Front left'] as const;

/** The app displays one supplied fictional atlas, not newly generated output. */
export const DEMO_PERSON = {
  name: 'Alex',
  image: '/demo/person-turntable.png',
  columns: 4,
  rows: 2,
  frameAspect: 0.5139344262295082,
  angles: ANGLE_LABELS,
  disclosure: 'Fictional sample person · prerecorded outfit preview',
} as const;

export const DEMO_WEATHER = [
  { day: 'Today', high: 72, low: 61, condition: 'sunny' },
  { day: 'Wed', high: 70, low: 59, condition: 'cloudy' },
  { day: 'Thu', high: 68, low: 58, condition: 'rain' },
  { day: 'Fri', high: 71, low: 60, condition: 'sunny' },
  { day: 'Sat', high: 74, low: 62, condition: 'sunny' },
  { day: 'Sun', high: 73, low: 61, condition: 'cloudy' },
  { day: 'Mon', high: 69, low: 58, condition: 'cloudy' },
] as const;

export function isSampleOutfit(ids: readonly string[]): boolean {
  return ids.length === SAMPLE_OUTFIT_IDS.length && SAMPLE_OUTFIT_IDS.every((id) => ids.includes(id));
}

/** Old catalog entries without an explicit status are owned. */
export function matchesWardrobeFilter(garment: Garment, filter: WardrobeFilter): boolean {
  return filter === 'all' || (garment.wardrobeStatus ?? 'owned') === filter;
}
