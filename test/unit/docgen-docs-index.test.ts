import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { docsIndex } from '../../tools/docgen/extractors/docs-index';

/**
 * docs/README.md's ADR and research indexes are read from the files' own headers (tools/docgen/extractors/docs-index.ts):
 * every ADR and every research folder with a README is listed once, and a line is one line of plain, linkable text.
 */
const DOCS = path.resolve(import.meta.dirname, '../../docs');

const entries = (region: string): string[] => docsIndex.regions[region]!().split('\n');

describe('the docs index', () => {
    it('lists every ADR file once, in the order of its number', () => {
        const files = readdirSync(DOCS).filter(name => /^ADR-\d+-.*\.md$/.test(name)).sort();
        const listed = entries('adr-index');
        expect(listed.length).toBe(files.length);
        for (const [index, file] of files.entries()) expect(listed[index], file).toContain(`](${file})`);
    });

    it('lists every research folder with a README once, in the order of its number', () => {
        const folders = readdirSync(path.join(DOCS, 'research'), { withFileTypes: true })
            .filter(entry => entry.isDirectory() && /^\d+_/.test(entry.name))
            .map(entry => entry.name)
            .sort();
        const listed = entries('research-index');
        expect(listed.length).toBe(folders.length);
        for (const [index, folder] of folders.entries()) expect(listed[index], folder).toContain(`](research/${folder}/README.md)`);
    });

    it('gives an ADR its status and date, and no summary line is longer than a short sentence', () => {
        for (const line of entries('adr-index')) expect(line).toMatch(/ — Accepted, \d{4}-\d{2}-\d{2}/);
        for (const line of entries('research-index')) {
            const summary = line.slice(line.indexOf('README.md) — ') + 'README.md) — '.length);
            expect(summary.length, line).toBeGreaterThan(0);
            expect(summary.length, line).toBeLessThanOrEqual(201);
            expect(summary, line).not.toMatch(/\]\(|\*\*/);
        }
    });
});
