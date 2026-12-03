// Test-only TypeScript/Next alias loader; no application modules are mocked.
import ts from 'typescript';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
        return { url: 'data:text/javascript,export {};', shortCircuit: true };
    }
    if (specifier === 'next/server') specifier = 'next/server.js';
    if (specifier.startsWith('@/')) {
        specifier = new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href;
    } else if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        specifier += '.ts';
    }
    return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
    if (url.endsWith('.ts') || url.endsWith('.tsx')) {
        const source = await readFile(new URL(url), 'utf8');
        return {
            format: 'module', shortCircuit: true,
            source: ts.transpileModule(source, {
                fileName: fileURLToPath(url),
                compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
            }).outputText,
        };
    }
    return nextLoad(url, context);
}
