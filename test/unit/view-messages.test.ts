import '@src/network'; // the network build: strict mode's view is each test's control (ADR-009)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gatesOf, type GateMode } from '@src/lib/startup-gates';
import { BUILD_FINDINGS, findingsOf } from '@src/lib/build-findings';
import { POLICY_FINDINGS } from '@src/lib/policy-check';
import { sealedDocumentDigest } from '@src/lib/document-digest';
import { reasonText } from '@src/lib/reasons';
import { startWith } from './start-app';

/**
 * What the element reads of its view's messages (host.ts; startup-verdicts.ts; design 03, "The start-up order"), on the
 * element itself, not only on the pure functions: the served view's announcement by sealed mode's rules (its version, its
 * gates, its policy check), and its later VIEW_FINDINGS and VIEW_POLICY, each ending the build with the reason of its
 * first finding. Strict mode's view states no version, runs no policy check and makes no file of its own: its build reads
 * none of these, which is each test's control. test/e2e/startup-gates.spec.ts, startup-order.spec.ts, files.spec.ts and
 * policy-check.spec.ts run the same in the browsers.
 */

async function started(mode: 'sealed' | 'strict'): Promise<any> {
    const { defineWebSandbox } = await import('@src/host');
    defineWebSandbox({ documentUrl: '/sealed-document.html' });
    const el = document.createElement('web-sandbox') as any;
    document.body.appendChild(el);
    startWith(el, { mode, entry: 'main.js' }, { files: { 'main.js': 'void 0' } });
    expect(el.state, mode).toBe('loading');
    return el;
}

/** A message on the element's current view port, as the view posts it. */
function fromView(el: any, data: unknown) {
    const { port1 } = new MessageChannel();
    el._viewPort = port1;
    el._onViewMessage(port1, data);
    port1.close();
}

/** Every verdict of `mode`'s view gates, held. */
const held = (mode: GateMode) => Object.fromEntries(gatesOf('view', mode).map(name => [name, true]));
const noPolicyFound = () => Object.fromEntries(Object.keys(POLICY_FINDINGS).map(name => [name, true]));

/** The reasons the element's `terminated` events gave, in order. */
function endsOf(el: any): string[] {
    const reasons: string[] = [];
    el.addEventListener('terminated', (event: CustomEvent) => reasons.push(event.detail.reason));
    return reasons;
}

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

describe("the element reads a served view's announcement by sealed mode's rules: the version whole, then sealed mode's gates, then the policy check", () => {
    it("sealed mode: the digest, every sealed gate held and no policy found is no finding; another version, a sealed-only gate failed, or a policy found each is its reason", async () => {
        const el = await started('sealed');
        const version = sealedDocumentDigest();
        const verdicts = held('sealed');
        const policy = noPolicyFound();
        expect(el._announcementFinding({ version, verdicts, policy })).toBeNull();
        expect(el._announcementFinding({ version: `${version}x`, verdicts, policy })).toBe(reasonText('documentVersion'));
        expect(el._announcementFinding({ verdicts, policy }), 'no version stated').toBe(reasonText('documentVersion'));
        // a gate sealed mode runs and strict mode does not: read by sealed mode's list
        const sealedOnly = gatesOf('view', 'sealed').filter(name => !gatesOf('view', 'strict').includes(name));
        expect(sealedOnly.length).toBeGreaterThan(0);
        for (const name of sealedOnly) {
            const reason = el._announcementFinding({ version, verdicts: { ...verdicts, [name]: false }, policy });
            expect(reason, name).not.toBeNull();
            expect(reason, name).toMatch(/^a start-up gate failed: /);
        }
        expect(el._announcementFinding({ version, verdicts, policy: { ...policy, csp: false } })).toBe(reasonText('viewCsp'));
    });

    it("strict mode (the control): its view states no version and is read by strict mode's gates alone, with no policy check", async () => {
        const el = await started('strict');
        expect(el._announcementFinding({ verdicts: held('strict') })).toBeNull();
        expect(el._announcementFinding({ version: 'another', verdicts: held('strict'), policy: { csp: false } })).toBeNull();
    });
});

describe("the element reads the served view's VIEW_FINDINGS: the first finding that is not true ends the build with its reason", () => {
    for (const name of findingsOf('view')) {
        it(`sealed mode: ${name} false ends the build; all true does not; strict mode's build (the control) reads none`, async () => {
            const all = Object.fromEntries(findingsOf('view').map(other => [other, true]));
            const clean = await started('sealed');
            fromView(clean, { type: 'VIEW_FINDINGS', findings: all });
            expect(clean.state).toBe('loading');

            const found = await started('sealed');
            const reasons = endsOf(found);
            fromView(found, { type: 'VIEW_FINDINGS', findings: { ...all, [name]: false } });
            await vi.waitFor(() => expect(found.state).toBe('terminated'));
            expect(reasons).toEqual([reasonText(BUILD_FINDINGS[name].reason)]);

            const strict = await started('strict');
            fromView(strict, { type: 'VIEW_FINDINGS', findings: { ...all, [name]: false } });
            expect(strict.state).toBe('loading');
        });
    }
});

describe("the element reads the served view's VIEW_POLICY, whatever its state: a policy found ends the build with the reason of its kind", () => {
    for (const [name, row] of Object.entries(POLICY_FINDINGS)) {
        it(`sealed mode: ${name} false ends the build with ${row.reason}; none found does not; strict mode's build (the control) reads none`, async () => {
            const clean = await started('sealed');
            fromView(clean, { type: 'VIEW_POLICY', policy: noPolicyFound() });
            expect(clean.state).toBe('loading');

            const found = await started('sealed');
            const reasons = endsOf(found);
            fromView(found, { type: 'VIEW_POLICY', policy: { ...noPolicyFound(), [name]: false } });
            await vi.waitFor(() => expect(found.state).toBe('terminated'));
            expect(reasons).toEqual([reasonText(row.reason)]);

            const strict = await started('strict');
            fromView(strict, { type: 'VIEW_POLICY', policy: { ...noPolicyFound(), [name]: false } });
            expect(strict.state).toBe('loading');
        });
    }
});
