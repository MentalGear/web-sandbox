import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
    ADMITTED_LOADS, admittedLoads, CANARY_DOMAIN, CANARY_SCHEMES, canaryUrl, POLICY_ATTRIBUTE, POLICY_CANARIES, POLICY_CANARY_VALUES, POLICY_DIRECTIVES,
    POLICY_FINDINGS, policyCheckOptions, REFUSED_LOADS, refusedLoads, type PolicyCanaryRow,
} from '@src/lib/policy-check';
import { sealedDocument, sealedDocumentPolicy } from '@src/lib/sealed-document';
import { inSandboxView, VIEW_OPTIONS } from '@src/lib/in-sandbox-view';
import { policyFinding } from '@src/lib/startup-verdicts';
import { reasonText, TERMINATION_REASONS } from '@src/lib/reasons';

/**
 * The policy check's registry (policy-check.ts; design 03, "What the policy check provokes"; design 05, row 3.6; I18):
 * POLICY_CANARIES is derived from POLICY_DIRECTIVES, a row per directive of the file's `<meta>`, and the view's canaries
 * and the host's reading are derived from it. test/e2e/policy-check.spec.ts runs the check in the browsers, under each
 * kind of header on the file.
 */

const ROWS = Object.entries(POLICY_CANARIES) as [string, PolicyCanaryRow][];

/** The directive names of a policy text, in order. */
const directivesOf = (policy: string) => policy.split(';').map(part => part.trim().split(/\s+/)[0]!).filter(Boolean);

/** The text of `function <name>(…) { … }` in `source`, to its closing brace. */
function functionText(source: string, name: string): string {
    const start = source.indexOf(`function ${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    const open = source.indexOf('{', start);
    return source.slice(start, open) + blockText(source, open);
}

/** The text of the block whose `{` is at `open` in `source`, to its closing brace. */
function blockText(source: string, open: number): string {
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++;
        if (source[i] === '}') depth--;
        if (depth === 0) return source.slice(open, i + 1);
    }
    throw new Error('no end of the block');
}

/** The keys of the object literal `const <name> … = {` in `source`, at its top level. */
function literalKeys(source: string, name: string): string[] {
    const start = source.indexOf(`const ${name}`);
    expect(start, name).toBeGreaterThan(-1);
    const open = source.indexOf('{', source.indexOf('=', start));
    const keys: string[] = [];
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const char = source[i]!;
        if (char === '{' || char === '(' || char === '[') depth++;
        if (char === '}' || char === ')' || char === ']') depth--;
        if (depth === 0) break;
        if (depth !== 1) continue;
        const key = /^[\s,{]*([A-Za-z]\w*)\s*:/.exec(source.slice(i, i + 64));
        if (key && (char === '{' || char === ',')) keys.push(key[1]!);
    }
    return keys;
}

describe("POLICY_CANARIES against the <meta>'s text: every directive is classified", () => {
    it("the <meta>'s directives are exactly the registry's rows, in order: a directive added to the policy has its row, or this fails", () => {
        expect(directivesOf(sealedDocumentPolicy())).toEqual(Object.keys(POLICY_DIRECTIVES));
        expect(Object.keys(POLICY_CANARIES)).toEqual(Object.keys(POLICY_DIRECTIVES));
    });

    it('every row has an admitted canary, a refused one, or the reason it has none; a missing one is said', () => {
        for (const [directive, row] of ROWS) {
            if (row.admitted === null || row.refused === null) expect(row.why, directive).toBeTruthy();
            if (row.admitted === null && row.refused === null) expect(row.why!.length, directive).toBeGreaterThan(40);
        }
    });

    it("a directive whose `<meta>` source admits something has an admitted canary, and one whose source is 'none' none but the bootstrap", () => {
        for (const [directive, row] of ROWS) {
            const sources = POLICY_DIRECTIVES[directive as keyof typeof POLICY_DIRECTIVES].sources as readonly unknown[];
            if (sources.includes('blob:')) expect(row.admitted, directive).not.toBeNull();
            if (sources.length === 0) expect(row.admitted, directive).toBeNull();
        }
    });

    it("the directives with no refused canary, and why: research 31's three (manifest-src, form-action, default-src), script-src-attr, and object-src, whose load starts only while it is rendered", () => {
        expect(ROWS.filter(([, row]) => row.refused === null).map(([directive]) => directive)).toEqual(['default-src', 'script-src-attr', 'object-src', 'form-action', 'manifest-src']);
        expect(POLICY_CANARIES['object-src'].why).toMatch(/being rendered/);
        expect(POLICY_CANARIES['form-action'].why).toMatch(/Chromium/);
        expect(POLICY_CANARIES['worker-src'].refused).toBe('dataWorker');
    });

    it("what the check does not see is said for the five directives the renderer's rules close, for the attribute directives, and for WebKit's string-code header", () => {
        const unseen = ROWS.filter(([, row]) => row.unseen !== undefined).map(([directive]) => directive);
        expect(unseen.sort()).toEqual(['font-src', 'form-action', 'frame-src', 'media-src', 'object-src', 'script-src', 'script-src-attr', 'style-src']);
    });
});

describe('the refused canaries: fixed URLs on a reserved name, one host per load and scheme, in both schemes', () => {
    it('each network URL is under .invalid, in http: and https:, and names its load and scheme in its host', () => {
        const hosts = new Set<string>();
        for (const load of REFUSED_LOADS) {
            if (load === 'dataWorker') continue;
            for (const scheme of CANARY_SCHEMES) {
                const url = new URL(canaryUrl(load, scheme));
                expect(url.protocol).toBe(`${scheme}:`);
                expect(url.hostname.endsWith(`.${CANARY_DOMAIN}`)).toBe(true);
                expect(url.hostname).toBe(`${load}-${scheme}.${CANARY_DOMAIN}`);
                hosts.add(url.hostname);
            }
        }
        expect(hosts.size).toBe((REFUSED_LOADS.length - 1) * CANARY_SCHEMES.length);
        expect(CANARY_DOMAIN.endsWith('.invalid')).toBe(true);
    });

    it("the registry's loads are the lists, and the view is given them with their URLs and hosts, the data: worker with none", () => {
        expect(refusedLoads().sort()).toEqual([...REFUSED_LOADS].sort());
        expect(admittedLoads().sort()).toEqual([...ADMITTED_LOADS].sort());
        const options = policyCheckOptions();
        expect(VIEW_OPTIONS.policy).toEqual(options);
        for (const canary of options.refused) {
            expect(canary.urls.map(entry => entry.host), canary.load).toEqual(canary.load === 'dataWorker' ? [] : CANARY_SCHEMES.map(scheme => `${canary.load}-${scheme}.${CANARY_DOMAIN}`));
        }
        expect(options.values.dataWorker.startsWith('data:')).toBe(true);
    });
});

/** The CRC-32 of `bytes` (ISO 3309, as PNG's chunks carry it). */
function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
}

interface PngChunk { readonly type: string; readonly data: Uint8Array; readonly crcHolds: boolean }

/** The chunks of a PNG file, each with whether its CRC is right; fails where the bytes are not one. */
function pngChunks(bytes: Uint8Array): PngChunk[] {
    expect([...bytes.subarray(0, 8)], 'the PNG signature').toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks: PngChunk[] = [];
    let at = 8;
    while (at + 12 <= bytes.length) {
        const length = view.getUint32(at);
        const typed = bytes.subarray(at + 4, at + 8 + length);
        const type = String.fromCharCode(...typed.subarray(0, 4));
        const crcHolds = view.getUint32(at + 8 + length) === crc32(typed);
        chunks.push({ type, data: typed.subarray(4), crcHolds });
        at += 12 + length;
    }
    expect(at, 'the last chunk ends with the file').toBe(bytes.length);
    return chunks;
}

describe("what the view is given of the check is the registry's whole (policyCheckOptions): no canary of the table left out", () => {
    // VIEW_OPTIONS.policy is policyCheckOptions() itself: these hold the options to the registry, not to themselves.
    it("its admitted loads are every admitted canary of POLICY_CANARIES: a check that made none would miss a header stricter than the <meta> (`img-src http: https:`)", () => {
        const admitted = [...policyCheckOptions().admitted].sort();
        expect(admitted).toEqual([...ADMITTED_LOADS].sort());
        expect(admitted.length).toBeGreaterThan(0);
    });

    it("its refused loads are every refused canary of POLICY_CANARIES, each network load in http: and in https: (a header such as `font-src https: blob:` admits one of them), the data: worker in neither", () => {
        const refused = policyCheckOptions().refused;
        const loads = refused.map(canary => canary.load).sort();
        expect(loads).toEqual([...REFUSED_LOADS].sort());
        for (const canary of refused) {
            const protocols = canary.urls.map(entry => new URL(entry.url).protocol);
            expect(protocols, canary.load).toEqual(canary.load === 'dataWorker' ? [] : ['http:', 'https:']);
        }
    });

    it('its findings are POLICY_FINDINGS, each with its disposition, in the order the host reads them', () => {
        const expected = Object.entries(POLICY_FINDINGS).map(([name, row]) => [name, row.disposition]);
        expect(policyCheckOptions().findings).toEqual(expected);
        expect(expected.length).toBeGreaterThan(0);
    });
});

describe("the admitted canaries' values load under the <meta> (POLICY_CANARY_VALUES): one that could not load would raise no violation of a stricter header", () => {
    it('the image is a whole 1×1 PNG: its signature, IHDR, one IDAT that inflates to one scanline, IEND, every CRC right', () => {
        const bytes = Uint8Array.from(atob(POLICY_CANARY_VALUES.image), char => char.charCodeAt(0));
        const chunks = pngChunks(bytes);
        expect(chunks.map(chunk => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND']);
        for (const chunk of chunks) expect(chunk.crcHolds, chunk.type).toBe(true);
        const header = new DataView(chunks[0]!.data.buffer, chunks[0]!.data.byteOffset, 13);
        expect([header.getUint32(0), header.getUint32(4), header.getUint8(8), header.getUint8(9)], 'width, height, bit depth, colour type RGBA').toEqual([1, 1, 8, 6]);
        // one scanline: its filter byte and one RGBA pixel
        expect(inflateSync(chunks[1]!.data).length).toBe(1 + 4);
    });

    it("the stylesheet is one rule for the canary's own id, the track a WebVTT file, the font a WOFF2 signature, the workers a script and a data: URL of one", () => {
        expect(POLICY_CANARY_VALUES.style).toMatch(/^#web-sandbox-canary\{[^{}]+\}$/);
        expect(POLICY_CANARY_VALUES.track.startsWith('WEBVTT')).toBe(true);
        expect(POLICY_CANARY_VALUES.font).toBe('wOF2');
        expect(() => new Function(POLICY_CANARY_VALUES.worker)).not.toThrow();
        expect(POLICY_CANARY_VALUES.dataWorker.startsWith('data:text/javascript,')).toBe(true);
    });
});

describe("the view's canaries are the registry's: one table each, keyed by its loads", () => {
    it('the admitted and the refused tables of the check (inSandboxView, runPolicyCheck) have exactly the lists', () => {
        const source = inSandboxView.toString();
        expect(literalKeys(source, 'admittedCanaries').sort()).toEqual([...ADMITTED_LOADS].sort());
        expect(literalKeys(source, 'refusedCanaries').sort()).toEqual([...REFUSED_LOADS].sort());
    });

    it("the check makes no element whose load the embedder's page governs: no object or embed, and no media element with a resource of its own (ADMITTED_LOADS)", () => {
        const check = functionText(inSandboxView.toString(), 'runPolicyCheck');
        for (const name of ['object', 'embed', 'video', 'source']) expect(check, name).not.toMatch(new RegExp(`['"]${name}['"]`));
        // no media element's own `preload` attribute (a preload link's `rel` is a value, not that key)
        expect(check).not.toMatch(/\bpreload\s*:|new Audio\b/);
        // its one media element is the parent of a <track>, made with no source of its own and a CORS fetch's crossorigin
        expect(check.match(/['"]audio['"]/g)).toHaveLength(1);
        expect(check).toMatch(/element\(['"]audio['"], \{ crossorigin: ['"]anonymous['"] \}, body\)/);
        expect(POLICY_CANARIES['media-src']).toMatchObject({ admitted: 'track', refused: 'track' });
    });

    it("media-src's canaries are preload links of a track, and a <track> is made only in the admitted preload's error: none where the engine fetches the preload (ADMITTED_LOADS)", () => {
        const check = functionText(inSandboxView.toString(), 'runPolicyCheck');
        expect(check).toMatch(/element\(['"]link['"], \{ rel: ['"]preload['"], as: ['"]track['"], href: url \}/);
        const handler = /on\(link, \[['"]error['"]\], \(\) => \{/.exec(check);
        expect(handler, "the admitted preload's error handler").not.toBeNull();
        const open = handler!.index + handler![0].length - 1;
        const end = open + blockText(check, open).length;
        const calls = [...check.matchAll(/\btextTrack\(/g)].map(match => match.index!);
        const inside = calls.filter(at => at > open && at < end);
        // the admitted canary's <track> and the refused ones', each made only once the admitted preload failed
        expect(inside).toHaveLength(2);
        expect(calls.length - inside.length, 'textTrack( outside that handler').toBe(0);
    });

    it("the file states the <meta>'s text on its view's root element, the same text as F's policy", () => {
        const file = sealedDocument();
        const srcdoc = /srcdoc="([^"]*)"/.exec(file)![1]!.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
        const stated = new RegExp(`${POLICY_ATTRIBUTE}="([^"]*)"`).exec(srcdoc)![1];
        expect(stated).toBe(sealedDocumentPolicy());
    });
});

describe('the host reads the findings by its own registry (startup-verdicts.ts, policyFinding)', () => {
    it('each finding has its own reason, decided by the element, by the kind of header', () => {
        const rows = Object.values(POLICY_FINDINGS);
        expect(new Set(rows.map(row => row.reason)).size).toBe(rows.length);
        expect(rows.map(row => row.disposition)).toEqual(['enforce', 'report']);
        for (const row of rows) expect(TERMINATION_REASONS[row.reason].decidedBy).toBe('host');
        expect(TERMINATION_REASONS.viewCspReportOnly.text).toMatch(/Report-Only/);
    });

    it('all true: no finding; a missing, false or non-boolean one: the first such, in the registry\'s order; a verdict on the prototype is not read', () => {
        expect(policyFinding({ csp: true, cspReportOnly: true })).toBeNull();
        expect(policyFinding({ csp: true, cspReportOnly: false })).toBe(reasonText('viewCspReportOnly'));
        expect(policyFinding({ csp: 'true', cspReportOnly: false })).toBe(reasonText('viewCsp'));
        expect(policyFinding(null)).toBe(reasonText('viewCsp'));
        expect(policyFinding(Object.create({ csp: true, cspReportOnly: true }))).toBe(reasonText('viewCsp'));
    });
});
