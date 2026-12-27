export type GarmentBounds = {
	x: number;
	y: number;
	width: number;
	height: number;
	imageWidth: number;
	imageHeight: number;
};

export function transparentGarmentBounds(
	data: Uint8ClampedArray,
	width: number,
	height: number,
): GarmentBounds | null {
	let left = width,
		top = height,
		right = -1,
		bottom = -1,
		clear = 0;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const alpha = data[(y * width + x) * 4 + 3];
			if (alpha <= 16) {
				clear++;
				continue;
			}
			left = Math.min(left, x);
			top = Math.min(top, y);
			right = Math.max(right, x);
			bottom = Math.max(bottom, y);
		}
	}
	// Opaque source photos retain their original framing.
	if (right < left || clear < width * height * 0.01) return null;
	return {
		x: left,
		y: top,
		width: right - left + 1,
		height: bottom - top + 1,
		imageWidth: width,
		imageHeight: height,
	};
}

export function garmentFrameLayout(
	bounds: GarmentBounds,
	sequence: GarmentBounds[],
	width: number,
	height: number,
	padding = 22,
	sizing: 'height' | 'longest-side' = 'height',
) {
	const unit = (view: GarmentBounds) => sizing === 'longest-side' ? Math.max(view.width, view.height) : view.height;
	const frames = [...sequence, bounds];
	const widest = Math.max(...frames.map(view => view.width / unit(view)));
	const tallest = Math.max(...frames.map(view => view.height / unit(view)));
	const size = Math.max(0, Math.min((height - padding * 2) / tallest, (width - padding * 2) / widest));
	const scale = size / unit(bounds);
	return {
		width: bounds.imageWidth * scale,
		height: bounds.imageHeight * scale,
		left: (width - bounds.width * scale) / 2 - bounds.x * scale,
		top: (height - bounds.height * scale) / 2 - bounds.y * scale,
	};
}
