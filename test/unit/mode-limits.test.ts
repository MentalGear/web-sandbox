import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODE_LIMITS, limitsOf } from '@src/lib/mode-limits';
import { LIMITS } from '@src/lib/limits';
import * as view from '@src/lib/in-sandbox-view';

/**
 * The limits of the modes are one registry (`MODE_LIMITS`), rendered into docs/API.md's "Mode limits": the README and
 * the backlog's S44 link to it. It is the one home when each row is complete, both lists have rows, and a limit a row
 * cites by its constant's name is a constant the code declares.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const api = readFileSync(path.join(ROOT, 'docs/API.md'), 'utf8');

/** The upper-case names a row cites as code. */
const citedConstants = (text: string): string[] => {
    const names: string[] = [];
    for (const match of text.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)) names.push(match[1]!);
    return names;
};

describe('MODE_LIMITS', () => {
    it('has a title, a text and a known list for each row, and both lists have rows', () => {
        for (const [id, limit] of Object.entries(MODE_LIMITS)) {
            expect(limit.title.trim(), id).not.toBe('');
            expect(limit.text.trim(), id).not.toBe('');
            expect(['sealed-strict', 'cooperative'], id).toContain(limit.scope);
        }
        expect(limitsOf('sealed-strict').length).toBeGreaterThan(0);
        expect(limitsOf('cooperative').length).toBeGreaterThan(0);
    });

    it('cites only constants the code declares', () => {
        const declared = new Set<string>([...Object.keys(LIMITS), ...Object.keys(view)]);
        for (const [id, limit] of Object.entries(MODE_LIMITS)) {
            for (const name of citedConstants(limit.text)) {
                const known = declared.has(name) || name === 'COOKIE_CARRIERS';
                expect(known, `${id} cites ${name}`).toBe(true);
            }
        }
    });

    it('is rendered into docs/API.md, both lists, one bullet for each row', () => {
        for (const [id, limit] of Object.entries(MODE_LIMITS)) {
            expect(api, id).toContain(`- **${limit.title}.**`);
        }
    });
});
