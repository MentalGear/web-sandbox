import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET_ENFORCERS, CHANNEL_BUDGETS, EGRESS } from '@src/lib/egress';
import { LIMITS, limitValues, type LimitName } from '@src/lib/limits';

/**
 * The budgets table (backlog S61.4): docs/API.md, "Budgets", is src/lib/egress.ts's CHANNEL_BUDGETS rendered with the
 * code's constants (a generated region: `bun run docs:check`). What the rendering cannot see is checked here: every
 * constant a channel names exists, every channel has its bounds, cost and test, and a surface of the egress table that
 * relays, budgets or caps has a channel.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

// Every constant the table may name, with the value the code has: the limits registry (src/lib/limits.ts).
const VALUES: Record<string, number> = limitValues();

/** docs/API.md's text under `## <heading>`, up to the next heading of that level. */
function section(heading: string): string {
    const lines = read('docs/API.md').split('\n');
    const start = lines.indexOf(`## ${heading}`);
    if (start < 0) throw new Error(`docs/API.md has no "## ${heading}"`);
    const end = lines.findIndex((line, i) => i > start && /^## /.test(line));
    return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

describe('docs/API.md, Budgets: every channel of guest activity, from egress.ts', () => {
    it('every constant a channel names is one the code has, and every one listed here is named', () => {
        const named = new Set<string>();
        for (const row of CHANNEL_BUDGETS) {
            for (const cell of [row.count, row.bytes, row.time]) for (const match of cell.matchAll(/\{([A-Za-z_.]+)\}/g)) named.add(match[1]!);
        }
        // every name is a limit, and every limit the Limits table does not list is named here
        expect([...named].filter(name => !Object.hasOwn(LIMITS, name))).toEqual([]);
        expect((Object.keys(LIMITS) as LimitName[]).filter(name => LIMITS[name].label === null && !named.has(name))).toEqual([]);
        for (const [name, value] of Object.entries(VALUES)) expect(Number.isFinite(value) && value > 0, name).toBe(true);
    });

    it('every channel has its three bounds, its cost and its test, and every test it names exists', () => {
        for (const row of CHANNEL_BUDGETS) {
            for (const [dimension, text] of Object.entries({ count: row.count, bytes: row.bytes, time: row.time, cost: row.cost, test: row.test })) {
                expect(text.trim().length, `${row.channel}: ${dimension}`).toBeGreaterThan(3);
            }
            for (const file of row.test.matchAll(/((?:src|test)\/[\w./-]+\.ts)/g)) expect(existsSync(path.join(ROOT, file[1]!)), file[1]).toBe(true);
            expect(row.surfaces.length, row.channel).toBeGreaterThan(0);
        }
    });

    it('every surface of the egress table that relays, budgets or caps is a channel\'s, and every channel\'s surface is a row', () => {
        const surfaces = new Set(CHANNEL_BUDGETS.flatMap(row => row.surfaces.map(([realm, surface]) => `${realm} ${surface}`)));
        const rows = new Set(EGRESS.map(row => `${row.realm} ${row.surface}`));
        for (const row of EGRESS) {
            if (!row.handling.some(handling => handling === 'relayed' || handling === 'budgeted' || handling === 'capped')) continue;
            expect(surfaces.has(`${row.realm} ${row.surface}`), `${row.realm} ${row.surface} (${row.modes.join(', ')})`).toBe(true);
        }
        for (const surface of surfaces) expect(rows.has(surface), surface).toBe(true);
    });

    it('the limits and the view\'s cost link the table, and CONTRIBUTING\'s availability rule names it', () => {
        expect(section('Limits')).toContain('[Budgets](#budgets)');
        expect(section("The view's cost to the host page")).toContain('[Budgets](#budgets)');
        expect(read('CONTRIBUTING.md')).toContain('docs/API.md#budgets');
    });
});

// The general rule's first leg (CONTRIBUTING, availability findings): every bound names where it is enforced, and a bound
// the guest's realm alone enforces (BD15:REALM-2) names the path that counts it, which reads nothing the guest can change.
describe('docs/API.md, Budgets: where each channel is enforced', () => {
    const bootstrap = read('src/lib/in-sandbox-script.ts');
    // A function of the bootstrap at its top level: its declaration's line to the next statement of the same indentation.
    const declarationOf = (name: string): string => {
        const lines = bootstrap.split('\n');
        const start = lines.findIndex(line => line.startsWith(`    const ${name} = `));
        if (start < 0) return '';
        let end = start + 1;
        while (end < lines.length && !/^ {4}\S/.test(lines[end]!) && !/^\S/.test(lines[end]!)) end++;
        return lines.slice(start, end).join('\n');
    };

    it('every channel says where its bounds are enforced, from the list of places, once each; none only where it has no bound', () => {
        for (const row of CHANNEL_BUDGETS) {
            expect(new Set(row.enforced).size, row.channel).toBe(row.enforced.length);
            for (const where of row.enforced) expect(BUDGET_ENFORCERS, row.channel).toContain(where);
            if (row.enforced.length === 0) expect(row.cost, row.channel).toMatch(/^unbounded/);
        }
    });

    it("a channel the guest's realm alone enforces names its path and its test; no other names one", () => {
        for (const row of CHANNEL_BUDGETS) {
            const inRealmOnly = row.enforced.length === 1 && row.enforced[0] === 'guest realm';
            expect(row.guestRealmPath !== undefined, row.channel).toBe(inRealmOnly);
            if (!row.guestRealmPath) continue;
            expect(row.guestRealmPath.functions.length, row.channel).toBeGreaterThan(0);
            for (const file of row.guestRealmPath.test.matchAll(/((?:src|test)\/[\w./-]+\.ts)/g)) expect(existsSync(path.join(ROOT, file[1]!)), file[1]).toBe(true);
        }
        expect(CHANNEL_BUDGETS.filter(row => row.guestRealmPath).length).toBeGreaterThan(0); // not vacuous
    });

    it("each function on such a path is the bootstrap's, after its captured list (the capture scan covers it), and builds no descriptor", () => {
        const capturePoint = bootstrap.indexOf('const CAPTURE_POINT = ');
        expect(capturePoint).toBeGreaterThan(0);
        for (const row of CHANNEL_BUDGETS) {
            for (const name of row.guestRealmPath?.functions ?? []) {
                const text = declarationOf(name);
                expect(text, `${row.channel}: ${name}`).not.toBe('');
                expect(bootstrap.indexOf(text), name).toBeGreaterThan(capturePoint);
                // the helpers that hand a descriptor literal to the captured defineProperty, and the relay that uses them
                expect(text, name).not.toMatch(/\b(defineOwn|keep|append|publish|readEvent|readOptions|send|log)\(/);
            }
        }
    });

    // The path is closed: a helper that computes what is counted (S83: a symbol's or a bigint's characters) is on the list,
    // so the scan above covers it. The last function, which spends the count and says when it is past, is exempt.
    it('every function of the bootstrap that a function computing the count calls is on the path too', () => {
        const capturePoint = bootstrap.indexOf('const CAPTURE_POINT = ');
        for (const row of CHANNEL_BUDGETS) {
            const functions = row.guestRealmPath?.functions ?? [];
            const computing = functions.slice(0, -1);
            for (const name of computing) {
                const calls = declarationOf(name).matchAll(/(?<![\w.])(\w+)\(/g);
                for (const call of calls) {
                    const callee = call[1]!;
                    const declaration = declarationOf(callee);
                    if (declaration === '' || bootstrap.indexOf(declaration) < capturePoint || callee === name) continue;
                    expect(functions, `${row.channel}: ${name} calls ${callee}`).toContain(callee);
                }
            }
        }
    });
});
