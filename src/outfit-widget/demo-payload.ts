import type { OutfitWidgetPayload, WidgetPiece, WidgetSlot } from '../../platform/outfit-widget-data';
import { WIDGET_SLOTS } from '../../platform/outfit-widget-data';

// Public sample garments from public/demo (see docs/demo-asset-manifest.json).
// Front cutouts only: backs are shown as labeled mirrored estimates.
const piece = (
  id: string,
  name: string,
  slot: WidgetSlot,
  category: string,
  subtype: string,
  color: string,
  image: string | null,
  weatherFit?: string,
): WidgetPiece => ({
  id,
  name,
  slot,
  category,
  subtype,
  color_primary: color,
  front: image ? `/demo/${image}` : null,
  back: null,
  frames: null,
  weather_fit: Boolean(weatherFit),
  weather_fit_label: weatherFit ?? null,
});

const PIECES: WidgetPiece[] = [
  piece('demo-blue-tee', 'Washed Blue Tee', 'top', 'top', 'T-shirt', 'blue', 'blue-tee.png', 'Mild'),
  piece('demo-white-tee', 'White Classic Tee', 'top', 'top', 'T-shirt', 'white', 'white-tee.png', 'Mild'),
  piece('demo-charcoal-tee', 'Charcoal Pocket Tee', 'top', 'top', 'T-shirt', 'charcoal', 'charcoal-tee.png', 'Mild'),
  piece('demo-polo', 'Navy Knit Polo', 'top', 'top', 'Polo shirt', 'navy', 'polo.png'),
  piece('demo-print-shirt', 'Printed Camp Shirt', 'top', 'top', 'Button-down shirt', 'cream', 'print-shirt.png'),
  piece('demo-hoodie', 'Navy Pullover Hoodie', 'layer', 'outerwear', 'Hoodie', 'navy', 'hoodie.png', 'Cool evening'),
  piece('demo-cream-knit', 'Cream Crewneck Sweater', 'layer', 'top', 'Sweater', 'cream', 'cream-knit.png', 'Cool evening'),
  piece('demo-jeans', 'Indigo Straight Jeans', 'bottom', 'bottom', 'Jeans', 'indigo', 'jeans.png', 'Mild'),
  piece('demo-tan-trousers', 'Tan Chino Trousers', 'bottom', 'bottom', 'Trousers', 'khaki', 'tan-trousers.png', 'Mild'),
  piece('demo-shorts', 'Stone Drawstring Shorts', 'bottom', 'bottom', 'Shorts', 'beige', 'shorts.png'),
  piece('demo-gray-joggers', 'Gray Joggers', 'bottom', 'bottom', 'Joggers', 'gray', 'gray-joggers.png'),
  piece('demo-cargo', 'Olive Cargo Pants', 'bottom', 'bottom', 'Cargo trousers', 'olive', 'cargo.png'),
  piece('demo-white-shoes', 'White Leather Sneakers', 'footwear', 'footwear', 'Sneakers', 'white', 'white-shoes.png', 'Dry'),
  piece('demo-black-shoes', 'Black Leather Sneakers', 'footwear', 'footwear', 'Sneakers', 'black', 'black-shoes.png'),
  piece('demo-beanie', 'Charcoal Rib Beanie', 'headwear', 'accessory', 'Beanie', 'charcoal', null, 'Cool evening'),
];

export function buildDemoOutfitPayload(): OutfitWidgetPayload {
  const pieces = Object.fromEntries(PIECES.map(p => [p.id, p]));
  const alternatives = Object.fromEntries(
    WIDGET_SLOTS.map(slot => [
      slot,
      PIECES.filter(p => p.slot === slot)
        .sort((a, b) => Number(Boolean(b.weather_fit)) - Number(Boolean(a.weather_fit)))
        .map(p => p.id),
    ]),
  ) as Record<WidgetSlot, string[]>;
  return {
    version: 1,
    title: 'Weekend Market Walk',
    occasion: 'Casual weekend',
    place: 'Sample city',
    weather_label: '64–72°F · partly cloudy',
    looks: [
      { title: 'Weekend Market Walk', item_ids: ['demo-blue-tee', 'demo-jeans', 'demo-white-shoes'] },
      { title: 'Cool Evening Layers', item_ids: ['demo-charcoal-tee', 'demo-hoodie', 'demo-tan-trousers', 'demo-black-shoes'] },
      { title: 'Warm Afternoon', item_ids: ['demo-white-tee', 'demo-shorts', 'demo-white-shoes'] },
    ],
    pieces,
    alternatives,
  };
}
