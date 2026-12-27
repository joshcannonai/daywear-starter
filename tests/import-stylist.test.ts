import { expect, test } from "bun:test";
import type { Garment } from "../src/lib/demo-types";
import { matchReason } from "../src/lib/garment-matches";
import { packLocalValue, unpackLocalValue } from "../src/lib/local-persistence";
import {
	colorOf,
	getOutfitSuggestions,
	getStarterOutfits,
} from "../src/lib/outfit-matches";
import {
	normalizeProductSource,
	productImportReceipt,
} from "../src/lib/product-source";
import { createDemoStore } from "../src/lib/useDemo";

test("retailer color names normalize to useful families without guessing mixed palettes", () => {
	const colors: Record<string, string> = {
		Khaki: "beige",
		"Dark indigo": "blue",
		Maroon: "red",
		Mauve: "purple",
		Espresso: "brown",
		Oat: "beige",
		Sage: "green",
		Sand: "beige",
	};
	for (const [color, expected] of Object.entries(colors))
		expect(colorOf(piece("color", "Tops", color))).toBe(expected);
	expect(colorOf(piece("mixed", "Tops", "Espresso / sage"))).toBeUndefined();
});

test("active trousers keep athletic intent and accessory suggestions use the right item label", () => {
	const active = {
		...piece("active", "Bottoms", "Black"),
		name: "Active trousers",
		subtype: "Trousers",
	};
	const top = { ...piece("training", "Tops", "White"), subtype: "Training" };
	expect(matchReason(top, active)).toContain("sporty pairing");
	const accessory = {
		...piece("sunglasses", "Accessories", "Black"),
		subtype: "Sunglasses",
	};
	const suggestions = getOutfitSuggestions(
		[top, active, piece("shoe", "Shoes", "White")],
		[accessory],
	);
	expect(suggestions[0].reason).toContain("An optional accessory to try.");
	expect(suggestions[0].reason).not.toContain("An optional layer");
});

const piece = (
	id: string,
	category: Garment["category"],
	color: string,
): Garment => ({
	id,
	name: id,
	category,
	color,
	subtype:
		category === "Tops" ? "Tee" : category === "Bottoms" ? "Jeans" : "Sneakers",
	material: "Not confirmed",
	source: "photo",
	image: `/demo/${id}.png`,
	wardrobeStatus: "owned",
});

test("screenshot wishlist reference survives packing, restoration, fit selection and saved composition", async () => {
	const store = createDemoStore(undefined, { createID: () => "brown-jacket" });
	expect(
		store.actions.addPhotoGarment({
			name: "Brown leather jacket",
			category: "Layers",
			subtype: "Jackets",
			color: "Brown",
			material: "Leather, unverified",
			image: "blob:jacket",
			wardrobeStatus: "wishlist",
			sourceUrl: "https://www.amazon.com/dp/example#photo",
		}),
	).toBe(true);
	expect(store.getSnapshot().wardrobeFilter).toBe("wishlist");
	const packed = await packLocalValue(
		store.getSnapshot(),
		async () => new Blob(["screenshot"], { type: "image/png" }),
	);
	const restored = unpackLocalValue<ReturnType<typeof store.getSnapshot>>(
		packed,
		() => "blob:restored-jacket",
	);
	const second = createDemoStore();
	second.restore(restored.value, restored.urls);
	const jacket = second.getSnapshot().garments[0];
	expect(jacket).toMatchObject({
		wardrobeStatus: "wishlist",
		image: "blob:restored-jacket",
		sourceUrl: "https://www.amazon.com/dp/example",
	});
	second.actions.addImportedGarment(piece("white-tee", "Tops", "White"));
	second.actions.selectPieces(["brown-jacket", "white-tee"]);
	second.actions.saveLook("Jacket idea");
	expect(
		second.getSnapshot().looks[0].pieces?.map((p) => p.wardrobeStatus),
	).toEqual(["wishlist", "owned"]);
	expect(second.getSnapshot().looks[0].frames).toBeUndefined();
	store.dispose();
	second.dispose();
});

test("reference links reject executable URLs and duplicate retailer imports reuse the saved piece", () => {
	for (const url of [
		"javascript:alert(1)",
		"data:text/html,x",
		"https://user:secret@example.com/x",
		"file:///etc/passwd",
	])
		expect(normalizeProductSource(url)).toBeUndefined();
	const store = createDemoStore();
	const imported = {
		...piece("jacket", "Layers", "Brown"),
		source: "link" as const,
		sourceUrl: "https://example.com/jacket",
		wardrobeStatus: "wishlist" as const,
	};
	expect(store.actions.addImportedGarment(imported)).toBe("jacket");
	expect(
		store.actions.addImportedGarment({ ...imported, id: "duplicate" }),
	).toBe("jacket");
	expect(store.getSnapshot().garments).toHaveLength(1);
	expect(
		store.actions.addImportedGarment({
			...imported,
			id: "unsafe",
			sourceUrl: "javascript:alert(1)",
		}),
	).toBeNull();
	store.dispose();
});

test("cross-collection duplicate imports report the actual saved destination without moving ownership", () => {
	for (const existingStatus of ["owned", "wishlist"] as const) {
		const store = createDemoStore();
		const existing = {
			...piece("jacket", "Layers", "Brown"),
			source: "link" as const,
			sourceUrl: "https://example.com/jacket",
			wardrobeStatus: existingStatus,
		};
		store.actions.addImportedGarment(existing);
		const requestedStatus = existingStatus === "owned" ? "wishlist" : "owned";
		const id = store.actions.addImportedGarment({
			...existing,
			id: "duplicate",
			wardrobeStatus: requestedStatus,
		});
		if (!id) throw new Error("Expected reused item");
		const receipt = productImportReceipt(id, store.getSnapshot().garments);
		expect(receipt?.status).toBe(existingStatus);
		expect(receipt?.collection).toBe(
			existingStatus === "owned" ? "My Closet" : "Wishlist",
		);
		expect(receipt?.piece.image).toBe(existing.image);
		expect(store.getSnapshot().garments).toHaveLength(1);
		expect(store.getSnapshot().garments[0].wardrobeStatus).toBe(existingStatus);
		if (!receipt) throw new Error("Expected success receipt");
		store.actions.setWardrobeFilter(receipt.status);
		expect(store.getSnapshot().wardrobeFilter).toBe(existingStatus);
		store.dispose();
	}
});

test("stylist understands tonal qualifiers and does not invent a dominant color for multicolor pieces", () => {
	expect(colorOf(piece("a", "Tops", "Heather gray"))).toBe("gray");
	expect(colorOf(piece("b", "Tops", "Dark charcoal"))).toBe("gray");
	expect(colorOf(piece("c", "Tops", "Brown / blue"))).toBeUndefined();
	expect(
		matchReason(
			piece("a", "Tops", "Heather gray"),
			piece("b", "Bottoms", "Dark gray"),
		),
	).toContain("share a color family");
});

test("starter fits use owned personal pieces, avoid duplicates and remain deterministic", () => {
	const wardrobe = [
		piece("cream-tee", "Tops", "Cream"),
		piece("navy-tee", "Tops", "Navy"),
		piece("jeans", "Bottoms", "Dark blue"),
		piece("shoes", "Shoes", "White"),
		{
			...piece("wish", "Bottoms", "Black"),
			wardrobeStatus: "wishlist" as const,
		},
		{ ...piece("sample", "Tops", "White"), source: "sample" as const },
	];
	const fits = getStarterOutfits(wardrobe);
	expect(fits.length).toBeGreaterThan(0);
	expect(fits).toEqual(getStarterOutfits([...wardrobe].reverse()));
	expect(
		fits.every(
			(fit) =>
				fit.pieces.length === 3 &&
				fit.pieces.every(
					(p) => p.wardrobeStatus === "owned" && p.source !== "sample",
				),
		),
	).toBe(true);
	expect(fits.every((fit) => fit.reasons.length > 0)).toBe(true);
	expect(getStarterOutfits(wardrobe, 0)).toEqual([]);
});
