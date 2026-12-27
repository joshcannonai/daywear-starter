import type { Garment } from "./demo-types";

/** The completion destination comes from the saved piece, including reused imports. */
export function productImportReceipt(id: string, garments: readonly Garment[]) {
	const piece = garments.find((garment) => garment.id === id);
	if (!piece) return undefined;
	const status = piece.wardrobeStatus === "wishlist" ? "wishlist" : "owned";
	return {
		piece,
		status,
		collection: status === "wishlist" ? "Wishlist" : "My Closet",
	} as const;
}

/** Product links are references only; the import server applies its own network boundary. */
export function normalizeProductSource(value: unknown): string | undefined {
	if (typeof value !== "string" || !value.trim()) return undefined;
	try {
		if (value.length > 2048) return undefined;
		const url = new URL(value.trim());
		if (url.protocol !== "https:" || url.username || url.password)
			return undefined;
		url.hash = "";
		return url.href;
	} catch {
		return undefined;
	}
}
