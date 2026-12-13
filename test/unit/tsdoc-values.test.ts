import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CONFIG_SCHEMA } from '@src/lib/config-schema';
import { UNSAFE_CAPABILITIES } from '@src/csp-directives';
import { DEFAULT_METHODS } from '@src/lib/fetch-bridge';
import { LIMITS, type LimitName } from '@src/lib/limits';
import { flatten, oneLine, readApiModel, type ApiMember } from '../../tools/docgen/extractors/api-model';

/**
 * The values the public TSDoc writes are the code's (CONTRIBUTING.md, "Values first, types derived"). TSDoc is text, so it
 * cannot render a constant; the generated reference (docs/API.md) shows it as written. So every value it writes is read
 * here against the value it copies: an option's default against the config schema's, a constant cited with its value
 * against the limits registry, and every other number against the constants its member names.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// the build with the network modes: its model holds every export, the default build's among them (ADR-009)
const ITEMS = flatten(readApiModel(path.join(ROOT, 'etc/web-sandbox.network.api.json')));
const MIB = 1048576;

const textOf = (item: ApiMember): string => {
    const doc = item.doc;
    const parts = [doc.summary, doc.remarks, doc.returns, doc.defaultValue, ...Object.values(doc.params), ...doc.throws];
    return oneLine(parts.join(' '));
};
const value = (name: LimitName): number => LIMITS[name].value;

// The members whose TSDoc writes a number of its own (not a constant's name with its value), with the constants each
// number may be: its default, its bound, and what it is compared with.
const WRITTEN_NUMBERS: Readonly<Record<string, readonly number[]>> = {
    'CallLimits.maxPerSecond': [value('GUEST_CALLS_PER_SECOND')],
    'CallLimits.maxBytesPerSecond': [value('GUEST_CALL_BYTES_PER_SECOND')],
    'FetchBridgeConfig.maxBytes': [value('DEFAULT_MAX_BYTES'), value('MAX_MAX_BYTES'), value('RPC_MAX_BYTES'), value('RPC_MAX_BYTES') / 2],
    'FetchBridgeConfig.timeoutMs': [value('DEFAULT_FETCH_TIMEOUT_MS'), value('MAX_TIMEOUT_MS')],
    'FetchBridgeConfig.maxConcurrent': [value('DEFAULT_MAX_CONCURRENT'), value('MAX_MAX_CONCURRENT')],
    'SandboxConfigOptions.watchdogTimeout': [value('WATCHDOG_MIN_TIMEOUT_MS')],
};

// The defaults of the members that are no option of the config schema, from the constants that hold them.
const MEMBER_DEFAULTS: Readonly<Record<string, string>> = {
    'CallLimits.maxPerSecond': `\`${value('GUEST_CALLS_PER_SECOND')}\``,
    'CallLimits.maxBytesPerSecond': `\`${value('GUEST_CALL_BYTES_PER_SECOND')}\` (${value('GUEST_CALL_BYTES_PER_SECOND') / MIB} MiB)`,
    'FetchBridgeConfig.maxBytes': `\`${value('DEFAULT_MAX_BYTES')}\` (${value('DEFAULT_MAX_BYTES') / MIB} MiB)`,
    'FetchBridgeConfig.timeoutMs': `\`${value('DEFAULT_FETCH_TIMEOUT_MS')}\``,
    'FetchBridgeConfig.maxConcurrent': `\`${value('DEFAULT_MAX_CONCURRENT')}\``,
    'FetchBridgeConfig.methods': `\`[${DEFAULT_METHODS.map(method => `'${method}'`).join(', ')}]\``,
};

describe('the values the public TSDoc writes', () => {
    it("an option's @defaultValue is the config schema's default, as docs/API.md's Configuration table says it", () => {
        const options = ITEMS.filter(item => item.doc.defaultValue !== '' && item.name in CONFIG_SCHEMA);
        expect(options.length).toBeGreaterThan(15);
        for (const option of options) {
            const rule = CONFIG_SCHEMA[option.name as keyof typeof CONFIG_SCHEMA];
            expect('documented' in rule ? rule.documented : 'a removed option', option.path).toBe(oneLine(option.doc.defaultValue));
        }
    });

    it.each(Object.entries(MEMBER_DEFAULTS))("%s: its @defaultValue is the constant's", (member, expected) => {
        const item = ITEMS.find(entry => entry.path === member);
        expect(item, member).toBeDefined();
        expect(oneLine(item!.doc.defaultValue)).toBe(expected);
    });

    it('a limit cited with its value, `NAME` (value), has the value the registry has', () => {
        let cited = 0;
        for (const item of ITEMS) {
            for (const match of textOf(item).matchAll(/(?:`|\{@link )([A-Z][A-Z0-9_]+)(?:`|\}) \((\d+)( MiB| ms)?\)/g)) {
                const name = match[1]! as LimitName;
                if (!(name in LIMITS)) continue;
                cited++;
                const written = Number(match[2]) * (match[3] === ' MiB' ? MIB : 1);
                // a byte count is written in whole MiB, rounded down
                const expected = match[3] === ' MiB' ? Math.floor(value(name) / MIB) * MIB : value(name);
                expect(written, `${item.path}: ${match[0]}`).toBe(expected);
            }
        }
        expect(cited).toBeGreaterThan(3);
    });

    it('every other number of four or more digits is one of the constants its member names', () => {
        const unexplained: string[] = [];
        for (const item of ITEMS) {
            const text = textOf(item).replace(/\((\d+)( MiB| ms)?\)/g, '');
            for (const match of text.matchAll(/`(\d{4,})`/g)) {
                if (!(WRITTEN_NUMBERS[item.path] ?? []).includes(Number(match[1]))) unexplained.push(`${item.path}: ${match[1]}`);
            }
        }
        expect(unexplained).toEqual([]);
    });

    it('the unsafe capabilities the mode configs list are UNSAFE_CAPABILITIES', () => {
        for (const member of ['CooperativeSandboxConfig.unsafeCapabilities', 'WorkerSandboxConfig.unsafeCapabilities']) {
            const text = textOf(ITEMS.find(entry => entry.path === member)!);
            const listed = /UNSAFE_CAPABILITIES[`}]? \(([^)]*)\)/.exec(text)![1]!.split(/, /).map(name => name.replace(/-/g, ' '));
            const capabilities = UNSAFE_CAPABILITIES.map(capability => capability.replace(/^allow-/, '').replace(/-/g, ' '));
            expect([...listed].sort(), member).toEqual([...capabilities].sort());
        }
    });
});
