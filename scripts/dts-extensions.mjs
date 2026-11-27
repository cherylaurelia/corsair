// Plugins emit declarations with tsc under moduleResolution "Bundler", which
// keeps extensionless relative specifiers (`./schema`, `..`). Their packages are
// `"type": "module"`, so a consumer on node16/nodenext (`tsc --init`'s default)
// can't resolve those imports and every plugin type silently becomes `any`
// (#2551). This points each relative specifier at the file that exists:
// `./client` -> `./client.js`, `./endpoints` -> `./endpoints/index.js`.
// Bundler resolution reads the rewritten paths the same way.
//
//   node scripts/dts-extensions.mjs <dist dir>...
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

function resolveSpecifier(specifier, fromDir) {
	if (!specifier.startsWith('.')) return null;
	const target = resolve(fromDir, specifier);
	if (existsSync(`${target}.d.ts`)) return `${specifier}.js`;
	if (existsSync(join(target, 'index.d.ts'))) {
		return `${specifier.replace(/\/$/, '')}/index.js`;
	}
	return null;
}

/** Returns `text` (the contents of the declaration file at `file`) with its relative specifiers extensioned. */
export function addDtsExtensions(text, file) {
	// preProcessFile finds module names in import/export declarations and
	// import() types only, never in comments or other strings.
	const { importedFiles } = ts.preProcessFile(text, true, true);
	let out = '';
	let last = 0;
	for (const { fileName, pos } of importedFiles) {
		const replacement = resolveSpecifier(fileName, dirname(file));
		if (!replacement) continue;
		// `pos` is the opening quote; the name starts right after it.
		const start = text.indexOf(fileName, pos);
		if (start < 0 || start > pos + 1) {
			throw new Error(`${file}: can't locate specifier ${fileName}`);
		}
		out += text.slice(last, start) + replacement;
		last = start + fileName.length;
	}
	return out + text.slice(last);
}

function declarationFiles(dir) {
	return readdirSync(dir, { withFileTypes: true, recursive: true })
		.filter((e) => e.isFile() && e.name.endsWith('.d.ts'))
		.map((e) => join(e.parentPath, e.name));
}

/** Rewrites every .d.ts under `distDir` in place; returns how many files changed. */
export function addDtsExtensionsInDir(distDir) {
	let changed = 0;
	for (const file of declarationFiles(distDir)) {
		const text = readFileSync(file, 'utf-8');
		const next = addDtsExtensions(text, file);
		if (next !== text) {
			writeFileSync(file, next);
			changed++;
		}
	}
	return changed;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	for (const dir of process.argv.slice(2)) {
		console.log(
			`${dir}: ${addDtsExtensionsInDir(dir)} declaration file(s) updated`,
		);
	}
}
