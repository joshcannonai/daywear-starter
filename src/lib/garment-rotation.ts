import type { Garment, Rotation16Index } from "./demo-types";

const labels8 = [
	"Front",
	"Front right",
	"Right",
	"Back right",
	"Back",
	"Back left",
	"Left",
	"Front left",
];
export const isRotation16Index = (key: string) =>
	/^(?:[0-9]|1[0-5])$/.test(key);
export const isRotationImage = (value: unknown): value is string =>
	typeof value === "string" &&
	/^(blob:|data:image\/(?:png|jpeg|webp|avif);base64,|https?:\/\/|\/[^/])/.test(
		value,
	);

export function isRotation16Map(
	value: unknown,
): value is NonNullable<Garment["rotation16Images"]> {
	return Boolean(
		value &&
			typeof value === "object" &&
			!Array.isArray(value) &&
			Object.entries(value).every(
				([key, image]) => isRotation16Index(key) && isRotationImage(image),
			),
	);
}

/** Real existing anchors can fill even positions. Missing intermediate views stay absent. */
export function garmentRotation(piece: Garment) {
	const extended =
		isRotation16Map(piece.rotation16Images) &&
		Object.keys(piece.rotation16Images).length > 0;
	const count = extended ? 16 : 8;
	const views = Array.from({ length: count }, (_, index) => {
		const originalIndex = extended ? index / 2 : index;
		const anchorIndex = Number.isInteger(originalIndex)
			? (originalIndex as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7)
			: undefined;
		const explicit = extended
			? piece.rotation16Images?.[index as Rotation16Index]
			: undefined;
		const anchor =
			anchorIndex === undefined
				? undefined
				: (piece.angleImages?.[anchorIndex] ??
					(anchorIndex === 0
						? piece.image
						: anchorIndex === 4
							? piece.backImage
							: undefined));
		const image = explicit ?? anchor;
		const label =
			index === 0 && piece.sourceView && !piece.angleImages?.[0] && !explicit
				? piece.sourceView
				: !extended
					? labels8[index]
					: index % 2 === 0
						? `${labels8[index / 2]} · ${index * 22.5}°`
						: `${index * 22.5}°`;
		const estimated = Boolean(
			image &&
				(explicit
					? piece.estimatedRotation16 !== false
					: anchorIndex !== undefined &&
						piece.angleImages?.[anchorIndex] &&
						piece.estimatedAngles),
		);
		return { index, label, image, estimated, originalIndex: anchorIndex };
	});
	return { count, views, available: views.filter((view) => view.image).length };
}

/** The last scrubber stop closes the turn using the existing front photograph. */
export function garmentRotationPosition(rotation: ReturnType<typeof garmentRotation>, step: number) {
	const position = Math.max(0, Math.min(rotation.count, Math.round(Number.isFinite(step) ? step : 0)));
	const view = rotation.views[position % rotation.count];
	return { ...view, position, degrees: position * (360 / rotation.count) };
}

/** Incomplete arcs return through their available views instead of snapping across a missing side. */
export function garmentHoverOrder<T extends { index: number }>(views:T[],count:number):T[] {
  if(views.length<2)return views;
  const sorted=[...views].sort((a,b)=>a.index-b.index);
  const gaps=sorted.map((view,index)=>(sorted[(index+1)%sorted.length].index-view.index+count)%count);
  const largest=Math.max(...gaps);
  if(largest<=count/3)return sorted;
  const start=(gaps.indexOf(largest)+1)%sorted.length;
  const arc=[...sorted.slice(start),...sorted.slice(0,start)];
  return [...arc,...arc.slice(1,-1).reverse()];
}
