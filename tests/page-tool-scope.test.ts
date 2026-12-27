import { expect, test } from "bun:test";
import { registerTools, type SpecTool } from "@nekuda/webmcp-sdk";
import type { DemoController } from "../src/lib/demo-types";
import { bindPageToolRegistrationScope } from "../src/lib/use-wardrobe-page-tools";
import { createDemoStore } from "../src/lib/useDemo";
import {
	activateWardrobePageTools,
	type PageToolContext,
	wardrobePageTools,
} from "../src/lib/wardrobe-page-tools";

function account(scope: string) {
	const store = createDemoStore(
		undefined,
		{ createID: () => `${scope}-fit` },
		true,
	);
	const effects: string[] = [];
	const context = (): PageToolContext => ({
		demo: {
			...store.getSnapshot(),
			...store.actions,
			allGarments: store.getSnapshot().garments,
		} as DemoController,
		scope,
		ready: true,
		cloudEnabled: false,
		showWardrobe: () => effects.push("wardrobe"),
		showFit: () => effects.push("fit"),
		showSavedFits: () => effects.push("saved"),
		inspect: () => effects.push("inspect"),
	});
	return { store, effects, context };
}
function registrationSurface(isCurrent: () => boolean) {
	const handlers = new Map<string, SpecTool>();
	const guarded = bindPageToolRegistrationScope(
		{
			async registerTool(tool, options) {
				handlers.set(tool.name, tool);
				options?.signal?.addEventListener("abort", () =>
					handlers.delete(tool.name),
				);
			},
		},
		isCurrent,
	);
	return { handlers, guarded };
}
test("captured old native SDK handler rejects before touching a newly active account", async () => {
	const first = account("A"),
		second = account("B");
	let scope = "A";
	let mounted = true;
	const surface = registrationSurface(() => mounted && scope === "A");
	const deactivateFirst = activateWardrobePageTools(first.context);
	const registration = registerTools(wardrobePageTools, {
		modelContext: surface.guarded,
		telemetry: false,
	});
	await registration.ready;
	const old = surface.handlers.get("daywear_get_current_fit")!;
	expect(old.inputSchema).toEqual(
		wardrobePageTools.find((tool) => tool.name === old.name)!.inputSchema,
	);
	const beforeSecond = second.store.getSnapshot();
	mounted = false;
	scope = "B";
	registration.unregister();
	deactivateFirst();
	const deactivateSecond = activateWardrobePageTools(second.context);
	try {
		await expect(old.execute({})).rejects.toThrow("account changed");
		expect(second.effects).toEqual([]);
		expect(second.store.getSnapshot()).toBe(beforeSecond);
	} finally {
		deactivateSecond();
	}
});
test("render-time scope change blocks a queued native call even before effect cleanup", async () => {
	const first = account("A"),
		second = account("B");
	let scope = "A";
	const surface = registrationSurface(() => scope === "A");
	const deactivateFirst = activateWardrobePageTools(first.context);
	const registration = registerTools(wardrobePageTools, {
		modelContext: surface.guarded,
		telemetry: false,
	});
	await registration.ready;
	const old = surface.handlers.get("daywear_build_fit")!;
	scope = "B";
	const deactivateSecond = activateWardrobePageTools(second.context);
	try {
		await expect(
			old.execute({ itemIds: [second.store.getSnapshot().garments[0].id] }),
		).rejects.toThrow("account changed");
		expect(second.store.getSnapshot().selectedIds).toEqual([]);
		expect(second.effects).toEqual([]);
	} finally {
		registration.unregister();
		deactivateFirst();
		deactivateSecond();
	}
});
test("pending old-account native save cannot return data after another account becomes active", async () => {
	const first = account("A"),
		second = account("B");
	let scope = "A";
	let mounted = true;
	first.store.actions.selectPieces([first.store.getSnapshot().garments[0].id]);
	const surface = registrationSurface(() => mounted && scope === "A");
	const deactivateFirst = activateWardrobePageTools(first.context);
	const registration = registerTools(wardrobePageTools, {
		modelContext: surface.guarded,
		telemetry: false,
	});
	await registration.ready;
	const old = surface.handlers.get("daywear_save_current_fit")!;
	const pending = old
		.execute({ name: "Only A fit" })
		.catch((error) => error as Error);
	mounted = false;
	scope = "B";
	registration.unregister();
	deactivateFirst();
	const deactivateSecond = activateWardrobePageTools(second.context);
	try {
		expect((await pending).message).toContain("account changed");
		expect(second.store.getSnapshot().looks).toHaveLength(0);
		expect(second.effects).toEqual([]);
		expect(first.store.getSnapshot().looks).toHaveLength(1);
	} finally {
		deactivateSecond();
	}
});
