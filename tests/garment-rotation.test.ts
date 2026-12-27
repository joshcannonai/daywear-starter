import { expect, test } from "bun:test";
import type { Garment } from "../src/lib/demo-types";
import { garmentRotation, garmentHoverOrder, garmentRotationPosition, isRotation16Map } from "../src/lib/garment-rotation";
import { createDemoStore, loadMyClosetCatalog } from "../src/lib/useDemo";
import {
	decodeWardrobeBackup,
	encodeWardrobeBackup,
} from "../src/lib/wardrobe-backup";

const piece: Garment = {
	id: "shirt",
	name: "Shirt",
	category: "Tops",
	subtype: "Shirt",
	color: "Blue",
	material: "Cotton",
	source: "video",
	image: "/api/my-closet/image/shirt/front",
	backImage: "/api/my-closet/image/shirt/back",
};

test("scrubbing follows numeric angle order regardless of map insertion and closes at the front", () => {
	const angleImages = Object.fromEntries([7, 3, 5, 1, 6, 2, 4, 0].map(index => [index, `/views/${index * 45}.png`]));
	const rotation16Images = Object.fromEntries([15, 5, 11, 1, 13, 7, 3, 9].map(index => [index, `/views/${index * 22.5}.png`]));
	for (const garment of [{ ...piece, angleImages }, { ...piece, angleImages, rotation16Images }]) {
		const rotation = garmentRotation(garment);
		const turn = Array.from({ length: rotation.count + 1 }, (_, step) => garmentRotationPosition(rotation, step));
		expect(turn.map(view => view.image)).toEqual(Array.from({ length: rotation.count + 1 }, (_, step) => `/views/${(step % rotation.count) * 360 / rotation.count}.png`));
		expect(turn.at(-1)).toMatchObject({ index: 0, degrees: 360, position: rotation.count });
		expect(rotation.available).toBe(rotation.count);
		expect(turn[rotation.count / 2].image).toBe('/views/180.png');
	}
});

test("scrubber keeps missing views honest and bounds invalid positions", () => {
	const rotation = garmentRotation({ ...piece, rotation16Images: { 1: '/views/22.5.png' } });
	for (const step of [-1, NaN, Infinity]) expect(garmentRotationPosition(rotation, step).index).toBe(0);
	expect(garmentRotationPosition(rotation, 99)).toMatchObject({ index: 0, degrees: 360 });
	expect(garmentRotationPosition(rotation, 3).image).toBeUndefined();
	expect(garmentRotationPosition(rotation, 16).image).toBe(piece.image);
});

test("legacy garments remain eight views and empty sixteen maps do not opt in", () => {
	for (const value of [piece, { ...piece, rotation16Images: {} }]) {
		const rotation = garmentRotation(value);
		expect(rotation.count).toBe(8);
		expect(rotation.available).toBe(2);
		expect(rotation.views[4].image).toBe(piece.backImage);
		expect(rotation.views[1].image).toBeUndefined();
	}
});

test("partial sixteen views use real eight-view anchors only at matching positions", () => {
	const rotation = garmentRotation({
		...piece,
		angleImages: { 1: "/dream/right45.webp" },
		rotation16Images: { 1: "/dream/right22.webp", 15: "/dream/left22.webp" },
		estimatedRotation16: true,
	});
	expect(rotation.count).toBe(16);
	expect(rotation.available).toBe(5);
	expect(rotation.views[0].image).toBe(piece.image);
	expect(rotation.views[2].image).toBe("/dream/right45.webp");
	expect(rotation.views[8].image).toBe(piece.backImage);
	expect(rotation.views[1]).toMatchObject({
		label: "22.5°",
		image: "/dream/right22.webp",
		estimated: true,
	});
	expect(rotation.views[3].image).toBeUndefined();
	expect(rotation.views[15].label).toBe("337.5°");
	expect(rotation.views[0].estimated).toBe(false);
});

test("sixteen map validation rejects arrays, malformed indices and unsafe image schemes", () => {
	for (const value of [
		null,
		[],
		{ 16: "/dream/x.png" },
		{ "-1": "/dream/x.png" },
		{ "01": "/dream/x.png" },
		{ 1: "javascript:alert(1)" },
		{ 1: "//external.invalid/image" },
	])
		expect(isRotation16Map(value)).toBe(false);
	expect(
		isRotation16Map({
			0: "/dream/front.webp",
			15: "data:image/webp;base64,YQ==",
		}),
	).toBe(true);
});

test("rotation maps survive saved fits, backups, and refreshed catalogs without replacing restored bytes", async () => {
	const store = createDemoStore();
	const catalog = {
		...piece,
		rotation16Images: {
			1: "/api/my-closet/image/shirt/rotation16-1",
			15: "/api/my-closet/image/shirt/rotation16-15",
		},
		estimatedRotation16: true,
	};
	store.mergeLocalGarments([catalog]);
	store.actions.selectPieces([piece.id]);
	store.actions.saveLook("Sixteen view fit");
	const reads: string[] = [];
	const backup = await encodeWardrobeBackup(
		store.getSnapshot(),
		async (url) => {
			reads.push(url);
			return new Blob([url], { type: "image/webp" });
		},
	);
	expect(reads).toHaveLength(4);
	let n = 0;
	const restored = decodeWardrobeBackup(backup, () => `blob:restored-${++n}`);
	const before = restored.value.garments[0].rotation16Images;
	store.restore(restored.value, restored.urls);
	store.mergeLocalGarments([
		{
			...catalog,
			rotation16Images: {
				...catalog.rotation16Images,
				3: "/api/my-closet/image/shirt/rotation16-3",
			},
		},
	]);
	const updated = store.getSnapshot().garments[0];
	expect(updated.rotation16Images?.[1]).toBe(before?.[1]);
	expect(updated.rotation16Images?.[3]).toBe(
		"/api/my-closet/image/shirt/rotation16-3",
	);
	expect(updated.estimatedRotation16).toBe(true);
	expect(store.getSnapshot().looks[0].pieces?.[0].rotation16Images).toEqual(
		updated.rotation16Images,
	);
	expect(store.getSnapshot().looks[0].frames).toBeUndefined();
	expect(store.getSnapshot().angle).toBe(0);
	store.dispose();
});

test("public wishlist catalog accepts valid sixteen maps and reports invalid maps as unavailable", async () => {
	const fetcher = (value: unknown) =>
		(async (url: string | URL | Request) =>
			Response.json(
				String(url).includes("/dream/") ? [value] : [],
			)) as typeof fetch;
	const valid = await loadMyClosetCatalog(
		fetcher({ ...piece, rotation16Images: { 11: "/dream/2475.webp" } }),
	);
	expect(valid.complete).toBe(true);
	expect(valid.pieces[0].wardrobeStatus).toBe("wishlist");
	expect(valid.pieces[0].rotation16Images?.[11]).toBe("/dream/2475.webp");
	expect(
		(
			await loadMyClosetCatalog(
				fetcher({ ...piece, rotation16Images: { 16: "/dream/bad.webp" } }),
			)
		).complete,
	).toBe(false);
});

test("backup refuses malformed sixteen maps in a saved fit", async () => {
	const store = createDemoStore();
	store.mergeLocalGarments([piece]);
	store.actions.selectPieces([piece.id]);
	store.actions.saveLook("Invalid fixture");
	const savedPiece = store.getSnapshot().looks[0].pieces?.[0];
	if (!savedPiece) throw new Error("Expected saved piece fixture");
	savedPiece.rotation16Images = {
		16: "/dream/out-of-range.png",
	} as Garment["rotation16Images"];
	await expect(
		encodeWardrobeBackup(
			store.getSnapshot(),
			async () => new Blob(["bytes"], { type: "image/png" }),
		),
	).rejects.toThrow("not a valid");
	store.dispose();
});


test('hover loops full turns but bounces incomplete arcs without crossing missing angles',()=>{
  for(const count of [8,16]){
    const views=Array.from({length:count},(_,index)=>({index}));
    expect(garmentHoverOrder(views,count).map(view=>view.index)).toEqual(views.map(view=>view.index));
  }
  expect(garmentHoverOrder([0,1,2].map(index=>({index})),8).map(view=>view.index)).toEqual([0,1,2,1]);
  expect(garmentHoverOrder([0,6,7].map(index=>({index})),8).map(view=>view.index)).toEqual([6,7,0,7]);
  expect(garmentHoverOrder([{index:0}],8)).toEqual([{index:0}]);
  expect(garmentHoverOrder([],8)).toEqual([]);
});
