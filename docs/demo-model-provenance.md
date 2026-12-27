# Public sample model provenance

- Asset: `public/demo/person-turntable.png`
- Generated: 2026-09-29 (America/Denver).
- Method: built-in Codex imagegen; no external API key.
- Source: one new original generation, with **no reference images**, no Photos library access, and no real-person likeness.
- Public-facing name: **Sample model**.
- Subject: a fictional adult male in a plain charcoal tee and light gray joggers.
- These garments are generic examples. This atlas is **not** a rendering of the user's selected products or an actual virtual try-on.
- Saved unchanged from the tool output. No raster transformations, compositing, or image resizing were applied.
- Dimensions: 1254 × 1254 PNG.
- Built-in generation ID: `01a0f0b6-6232-7512-913f-0a157ffe3328`.
- Output ID: `exec-5e67640e-2202-4ed4-ab51-9702e0166aed.png`.

## Visual verification

Inspected the complete generated image. It contains eight distinct sequential full-body angles, with the nose pointing screen-right at the first quarter/profile and screen-left at the last profile/quarter. The direct-back view contains no face. Heads, clothing, hands, and feet remain visible. Clothing and body proportions are consistent enough for a clearly labeled synthetic demo; this is an estimated appearance, not a measured fit model.

The generator's row boundary falls at y = 610 px rather than the mathematical midpoint of 627 px. Use the normalized crops below to keep heads and foot baselines consistent. Each displayed cell is 313.5 × 610 px (aspect ratio 0.5139344262); the bottom 34 px of blank floor are intentionally outside the crop. The underlying PNG remains unmodified. Basic 4×2 slicing is usable, but causes a minor vertical jump between rows.

## Presentation metadata

```json
{
  "sprite": "/demo/person-turntable.png",
  "columns": 4,
  "rows": 2,
  "width": 1254,
  "height": 1254,
  "frameAspect": 0.5139344262295082,
  "frames": [
    {
      "label": "Front",
      "estimated": true,
      "crop": {
        "x": 0,
        "y": 0,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Front right",
      "estimated": true,
      "crop": {
        "x": 0.25,
        "y": 0,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Right",
      "estimated": true,
      "crop": {
        "x": 0.5,
        "y": 0,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Back right",
      "estimated": true,
      "crop": {
        "x": 0.75,
        "y": 0,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Back",
      "estimated": true,
      "crop": {
        "x": 0,
        "y": 0.4864433811802233,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Back left",
      "estimated": true,
      "crop": {
        "x": 0.25,
        "y": 0.4864433811802233,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Left",
      "estimated": true,
      "crop": {
        "x": 0.5,
        "y": 0.4864433811802233,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    },
    {
      "label": "Front left",
      "estimated": true,
      "crop": {
        "x": 0.75,
        "y": 0.4864433811802233,
        "width": 0.25,
        "height": 0.4864433811802233
      }
    }
  ]
}
```

## Matching reference asset

- Asset: `public/demo/person-reference.png`.
- Method: one built-in imagegen edit of the fictional atlas above; no other inputs or personal photos.
- Change: light gray joggers become black joggers in all eight views. The fictional person, charcoal tee, proportions, poses, background, and camera framing remain visually consistent.
- Intended role: a visible black-jogger reference before the precomputed gray-jogger sample preview. Both states are synthetic demo assets, not live generated results.
- Saved unchanged from tool output; no raster transformations.
- Dimensions: 1254 × 1254 PNG, same normalized crops and frame aspect as the result atlas above. Change only the metadata sprite path to `/demo/person-reference.png`.
- Output ID: `exec-69c1877a-c81a-4113-9e64-402c0d0f5344.png`.
- Visual verification: inspected all eight views; pants are visibly black, while complete heads and feet, correct rotation order, and sample identity are preserved.

### Reference edit prompt

```text
Use case: identity-preserve.
Edit target: the attached full-body atlas of a fictional sample model. Make exactly ONE change: turn the LIGHT GRAY JOGGERS into plain BLACK JOGGERS in ALL EIGHT cells, preserving their exact shape, fit, cuffs, folds, realistic fabric texture and lighting.
Keep EVERYTHING ELSE unchanged: identical fictional person's face, hair, skin, head shape, body proportions, pose, hands, bare feet, charcoal tee, camera distance, background, shadows, eight distinct sequential rotational angles, 4-column 2-row layout, margins, head and foot positions. Preserve exact square canvas and cell layout. Do not alter the tee. Do not crop any head or feet. Do not add anything. No labels, text, logos or borders. This is a minor pants-color edit of the same fictional man, not a new person.
```

## Final generation prompt

```text
Use case: product-mockup
Asset type: public wardrobe demo full-body person rotation atlas; ONE image with EXACTLY 4 columns and 2 rows of equal cells, square overall image.
Primary request: create a wholly fictional adult male sample model, no real person references. Same photorealistic original person in all eight cells, natural tall adult proportions around 7.5 heads high, long but plausible legs, normal athletic build.
Clothing: plain charcoal crewneck short-sleeve tee and light gray tapered joggers, unbranded and no patterns; bare feet.
Background: seamless uniform light warm gray studio, very soft natural grounding shadows, consistent neutral lighting. No visible grid lines, borders, text, labels, logos or extra objects.
Composition: EACH of the eight equal portrait cells shows one centered full body from top of hair to bottom of feet. Fixed orthographic-style camera at waist height, same distance, scale and vertical baseline. Body occupies 88 percent of the cell height, with clear head and foot margins. All eight bodies maintain the same exact clothing, hair, face, build and pose with arms relaxed away from torso.
CRITICAL ROTATION ORDER, read top row left to right then bottom row left to right:
1 front facing camera (0 degrees)
2 front three-quarter, nose points toward SCREEN RIGHT (45 degrees)
3 true side profile, nose points directly SCREEN RIGHT (90 degrees)
4 rear three-quarter facing SCREEN RIGHT, mostly back of head, both shoulders and back visible (135 degrees)
5 back directly facing camera, back of head only, no face (180 degrees)
6 rear three-quarter facing SCREEN LEFT, mostly back of head, back and shoulders visible (225 degrees)
7 true side profile, nose points directly SCREEN LEFT (270 degrees)
8 front three-quarter, nose points toward SCREEN LEFT (315 degrees).
Rotate entire head, torso, pelvis and feet together consistently; do not duplicate front or rear-quarter views. Exactly one man per cell, exactly eight cells. These are eight photos of a single fictional sample model rotating naturally in place. Real skin/fabric detail, believable adult anatomy. NO captions or angle labels.
```
