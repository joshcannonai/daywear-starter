import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import {
	type GarmentBounds,
	garmentFrameLayout,
	transparentGarmentBounds,
} from "../lib/garment-framing";
import {
	type garmentRotation,
	garmentRotationPosition,
} from "../lib/garment-rotation";
import { Icon } from "./Icon";

type Rotation = ReturnType<typeof garmentRotation>;

export function GarmentTurntable({
	name,
	rotation,
	step,
	reference,
	onChange,
}: {
	name: string;
	rotation: Rotation;
	step: number;
	reference?: { image: string; view: string };
	onChange: (step: number) => void;
}) {
	const id = useId();
	const stage = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ width: 0, height: 0 });
	const [bounds, setBounds] = useState<Record<string, GarmentBounds | null>>(
		{},
	);
	const [loaded, setLoaded] = useState<Set<string>>(() => new Set());
	const [failed, setFailed] = useState<Set<string>>(() => new Set());
	const selected = garmentRotationPosition(rotation, step);
	const image = reference?.image ?? selected.image;
	const [shownImage, setShownImage] = useState<string | undefined>(undefined);
	const label =
		reference?.view ??
		`${selected.label.split(" · ")[0]}${selected.label.includes("°") && !selected.label.includes(" · ") ? "" : ` · ${selected.degrees}°`}`;
	const images = [
		...new Set(
			[...rotation.views.map((view) => view.image), reference?.image].filter(
				(url): url is string => Boolean(url),
			),
		),
	];
	const landmarks = ["Front", "Right", "Back", "Left", "Front"];
	const rotationImages = [
		...new Set(
			rotation.views
				.map((view) => view.image)
				.filter((url): url is string => Boolean(url)),
		),
	];
	const settled = rotationImages.every(
		(url) => loaded.has(url) || failed.has(url),
	);
	const sequenceBounds = rotationImages
		.map((url) => bounds[url])
		.filter((view): view is GarmentBounds => Boolean(view));
	const ready = Boolean(shownImage);
	const unavailable = !image || failed.has(image);

	useEffect(() => {
		if (image && loaded.has(image)) setShownImage(image);
	}, [image, loaded]);

	useEffect(() => {
		if (!stage.current) return;
		const observer = new ResizeObserver(([entry]) =>
			setSize({
				width: entry.target.clientWidth,
				height: entry.target.clientHeight,
			}),
		);
		observer.observe(stage.current);
		return () => observer.disconnect();
	}, []);

	return (
		<>
			<div
				ref={stage}
				className="product-details-image garment-turntable-stage"
				aria-busy={!unavailable && !ready}
			>
				{images.map((url) => (
					<img
						key={url}
						src={url}
						style={
							!reference && size.width && bounds[url]
								? {
										...garmentFrameLayout(
											bounds[url],
											sequenceBounds.length ? sequenceBounds : [bounds[url]!],
											size.width,
											size.height,
										),
										right: "auto",
										bottom: "auto",
									}
								: undefined
						}
						className={`garment-turntable-frame${url === shownImage ? " is-current" : ""}`}
						alt={url === shownImage ? `${name}, ${label.toLowerCase()} view` : ""}
						aria-hidden={url !== shownImage}
						loading="eager"
						decoding="async"
						draggable={false}
						onLoad={async (event) => {
							const frame = event.currentTarget;
							try {
								await frame.decode();
							} catch {
								/* The load event still confirms a usable image. */
							}
							let measured: GarmentBounds | null = null;
							try {
								const scale = Math.min(
									1,
									256 / Math.max(frame.naturalWidth, frame.naturalHeight),
								);
								const canvas = document.createElement("canvas");
								canvas.width = Math.max(
									1,
									Math.round(frame.naturalWidth * scale),
								);
								canvas.height = Math.max(
									1,
									Math.round(frame.naturalHeight * scale),
								);
								const context = canvas.getContext("2d", {
									willReadFrequently: true,
								});
								if (context) {
									context.drawImage(frame, 0, 0, canvas.width, canvas.height);
									measured = transparentGarmentBounds(
										context.getImageData(0, 0, canvas.width, canvas.height)
											.data,
										canvas.width,
										canvas.height,
									);
								}
							} catch {
								/* Cross-origin photos remain usable with their original framing. */
							}
							setBounds((previous) => ({ ...previous, [url]: measured }));
							setLoaded((previous) => new Set(previous).add(url));
						}}
						onError={() => setFailed((previous) => new Set(previous).add(url))}
					/>
				))}
				{!ready && (
					<div className="product-view-unavailable" role="status">
						{unavailable ? (
							<>
								<Icon name="camera" size={30} />
								<h3>{label} view unavailable</h3>
								<p>
									{image
										? "This photo could not load."
										: "This angle hasn’t been added yet."}
								</p>
							</>
						) : (
							<p>Loading {label.toLowerCase()} view…</p>
						)}
					</div>
				)}
			</div>
			<div className="piece-rotation piece-turntable-control" dir="ltr">
				<div className="rotation-caption">
					<label htmlFor={id}>Rotate piece</label>
					<output htmlFor={id}>{label}</output>
				</div>
				<div
					className="piece-turntable-track"
					style={
						{
							"--rotation-progress": `${(selected.position / rotation.count) * 100}%`,
						} as CSSProperties
					}
				>
					<input
						id={id}
						type="range"
						min={0}
						max={rotation.count}
						step={1}
						value={selected.position}
						aria-label="Rotate clothing item"
						aria-valuetext={label}
						aria-describedby={`${id}-hint`}
						onChange={(event) => onChange(Number(event.target.value))}
					/>
					<div className="piece-angle-marks" aria-hidden="true">
						{[...rotation.views, rotation.views[0]].map((view, position) => (
							<span
								key={`${view.index}-${position === rotation.count ? "closing" : "view"}`}
								className={`${selected.position === position ? "active " : ""}${view.image ? "" : "missing"}`}
							/>
						))}
					</div>
				</div>
				<div className="piece-turntable-landmarks">
					{landmarks.map((landmark, quarter) => {
						const position = (quarter * rotation.count) / 4;
						return (
							<button
								key={`${landmark}-${position}`}
								type="button"
								aria-label={`Show ${landmark.toLowerCase()} at ${quarter * 90} degrees`}
								aria-pressed={!reference && selected.position === position}
								onClick={() => onChange(position)}
							>
								<span>{landmark}</span>
								<small>{quarter * 90}°</small>
							</button>
						);
					})}
				</div>
				<p id={`${id}-hint`} className="piece-turntable-hint">
					Drag to turn. Use arrow keys for one view at a time.
				</p>
			</div>
		</>
	);
}
