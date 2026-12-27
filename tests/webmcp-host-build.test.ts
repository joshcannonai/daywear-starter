import { expect, test } from "bun:test";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
test("host freshness check is portable and rejects source, dependency, schema and artifact drift", () => {
	const temporary = mkdtempSync(join(tmpdir(), "daywear-host-freshness-"));
	const relocated = join(temporary, "different root with spaces");
	const copy = (path: string) => {
		const target = join(relocated, path);
		mkdirSync(dirname(target), { recursive: true });
		cpSync(join(sourceRoot, path), target, { recursive: true });
	};
	try {
		for (const path of [
			"scripts/build-webmcp-host.ts",
			"server/webmcp-host-runtime.ts",
			"src/lib/webmcp-privacy.ts",
			"src/lib/webmcp-host-bridge.ts",
			"src/lib/wardrobe-page-tools.ts",
		])
			copy(path);
		for (const name of ["@mcp-b/webmcp-polyfill", "@nekuda/webmcp-sdk"]) {
			copy(`node_modules/${name}/package.json`);
			copy(`node_modules/${name}/dist`);
		}
		const check = () =>
			Bun.spawnSync({
				cmd: [
					process.execPath,
					join(relocated, "scripts/build-webmcp-host.ts"),
					"--check",
				],
				cwd: relocated,
				stdout: "pipe",
				stderr: "pipe",
			});
		const initial = check();
		expect(initial.exitCode).toBe(0);
		expect(JSON.parse(initial.stdout.toString()).mode).toBe("verified");
		for (const path of [
			"src/lib/webmcp-host-bridge.ts",
			"node_modules/@nekuda/webmcp-sdk/dist/index.js",
			"node_modules/@mcp-b/webmcp-polyfill/dist/index.js",
		]) {
			const file = join(relocated, path);
			const original = readFileSync(file, "utf8");
			writeFileSync(
				file,
				`${original}\n// Changed input must invalidate the committed runtime.\n`,
			);
			expect(check().exitCode).not.toBe(0);
			writeFileSync(file, original);
		}
		const toolFile = join(relocated, "src/lib/wardrobe-page-tools.ts");
		const originalTools = readFileSync(toolFile, "utf8");
		writeFileSync(
			toolFile,
			originalTools.replace(
				"Find pieces in the open wardrobe",
				"Discover pieces in the open wardrobe",
			),
		);
		expect(check().exitCode).not.toBe(0);
		writeFileSync(toolFile, originalTools);
		const artifactFile = join(relocated, "server/webmcp-host-runtime.ts");
		const originalArtifact = readFileSync(artifactFile, "utf8");
		const match = /^export const daywearHostWebMcpRuntime = (.+);$/m.exec(
			originalArtifact,
		)!;
		const runtime = JSON.parse(match[1]) as string;
		writeFileSync(
			artifactFile,
			originalArtifact.replace(
				match[0],
				`export const daywearHostWebMcpRuntime = ${JSON.stringify(`${runtime}/* unexpected change */`)};`,
			),
		);
		expect(check().exitCode).not.toBe(0);
		writeFileSync(artifactFile, originalArtifact);
		expect(check().exitCode).toBe(0);
	} finally {
		rmSync(temporary, { recursive: true, force: true });
	}
});
