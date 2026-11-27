import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import ts from 'typescript';
import { addDtsExtensions, addDtsExtensionsInDir } from './dts-extensions.mjs';

let root;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'dts-extensions-'));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function write(path, text) {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
}

// The shape tsc emits for a plugin built by scripts/generate-plugin.ts.
function writePlugin(dist) {
	write(
		'node_modules/@corsair-dev/demo/package.json',
		JSON.stringify({
			name: '@corsair-dev/demo',
			type: 'module',
			exports: { '.': { types: './dist/index.d.ts' } },
		}),
	);
	write(
		`${dist}/index.d.ts`,
		[
			"import type { DemoInputs } from './endpoints';",
			"export * from './client';",
			'export declare function post(input: DemoInputs): void;',
			"export declare const self: typeof import('.');",
		].join('\n'),
	);
	write(
		`${dist}/endpoints/index.d.ts`,
		"export type { DemoInputs } from './types';\nexport type Root = import('..').Client;",
	);
	write(
		`${dist}/endpoints/types.d.ts`,
		'export type DemoInputs = { channel: string };',
	);
	write(`${dist}/client.d.ts`, 'export type Client = { id: string };');
}

describe('addDtsExtensions', () => {
	beforeEach(() => writePlugin('dist'));
	const rewrite = (file, text) =>
		addDtsExtensions(text, join(root, 'dist', file));

	it('points a file specifier at its .js and a directory at its index.js', () => {
		assert.equal(
			rewrite(
				'index.d.ts',
				"import { A } from './endpoints';\nexport * from './client';",
			),
			"import { A } from './endpoints/index.js';\nexport * from './client.js';",
		);
	});

	it('rewrites import() types, including "." and ".."', () => {
		assert.equal(
			rewrite(
				'endpoints/index.d.ts',
				'type R = import("..").Client; type S = import(".").X;',
			),
			'type R = import("../index.js").Client; type S = import("./index.js").X;',
		);
	});

	it('leaves packages, extensioned and unresolvable specifiers alone', () => {
		const text = [
			"import { z } from 'zod';",
			"import type { C } from 'corsair/core';",
			"export * from './client.js';",
			"export * from './missing';",
		].join('\n');
		assert.equal(rewrite('index.d.ts', text), text);
	});

	it('is idempotent', () => {
		const once = rewrite('index.d.ts', "export * from './endpoints';");
		assert.equal(rewrite('index.d.ts', once), once);
	});

	it('does not touch specifier-like text in comments or strings', () => {
		const text =
			"/** see './client' */\nexport declare const s = \"from './client'\";";
		assert.equal(rewrite('index.d.ts', text), text);
	});
});

describe('a plugin consumed under moduleResolution nodenext', () => {
	// A consumer that passes a wrong field: tsc must report it, not see `any`.
	function diagnostics() {
		write(
			'consumer.mts',
			"import { post } from '@corsair-dev/demo';\npost({ chanel: 'C1' });\n",
		);
		const program = ts.createProgram([join(root, 'consumer.mts')], {
			module: ts.ModuleKind.NodeNext,
			moduleResolution: ts.ModuleResolutionKind.NodeNext,
			strict: true,
			noEmit: true,
			skipLibCheck: true,
			types: [],
		});
		return ts
			.getPreEmitDiagnostics(program)
			.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
	}

	it('loses the types before the rewrite and keeps them after', () => {
		const dist = 'node_modules/@corsair-dev/demo/dist';
		writePlugin(dist);
		assert.deepEqual(diagnostics(), []);

		assert.equal(addDtsExtensionsInDir(join(root, dist)), 2);
		const after = diagnostics();
		assert.equal(after.length, 1);
		assert.match(after[0], /'chanel' does not exist/);
	});
});
