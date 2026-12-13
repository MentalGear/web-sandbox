import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { test, expect, ORIGIN, OFFSITE_ORIGIN } from './fixture';
import { SERVED_FILE_PATH } from './served-file-server';

/**
 * The response headers of sealed mode's served file that open a report channel and that neither the check of the file
 * (design 03, "The check of the file") nor the policy check sees: `Reporting-Endpoints`, `Report-To`, `NEL`,
 * `Cross-Origin-Embedder-Policy-Report-Only`, `Permissions-Policy` and its report-only twin, `Document-Policy-Report-Only`
 * and `Integrity-Policy-Report-Only` (INHERITED_CONTEXT.fileHeaders). Each is put on the file's response,
 * naming an endpoint of the test server's, and a guest then does every act the board found to raise a report whose body
 * carries a number it chooses: a deprecated call in its worker, whose report names the call's line and column, and two
 * deprecated CSS features through the CSSOM.
 *
 * The fact the safety rests on (ledger row `reporting-opaque-origin`): an opaque-origin document and its worker file no
 * report, so the endpoint has nothing to receive. It is asserted at the endpoint on every engine, and at the browser's
 * report queue on Chromium (DevTools protocol), where a top-level page under the same header, doing the same acts,
 * does queue reports, so an empty queue is not an unarmed probe.
 */

const ENDPOINT_NAME = 'default';
// The guest's acts: 16 call sites in its worker, the secret the host hands it picking the one that runs, so the line
// is a number the guest chooses; and the CSSOM deprecations, in the view.
const SECRET = 11;
const SITES = Array.from({ length: 16 }, (_, i) => `    case ${i}: return createImageBitmap(new ImageData(1, 1), { imageOrientation: 'none' });`).join('\n');
const ENTRY = `'use strict';
function site(n) {
  switch (n) {
${SITES}
  }
}
bridge.call('go').then(n => { site(n).then(() => console.log('site ran ' + n), e => console.log('site failed ' + e)); });
sandboxView.render('<video></video><input type="range" class="v"><style>video::-internal-media-controls-overlay-cast-button { display: none } input.v { appearance: slider-vertical }</style>');
`;

/** The headers, each naming the endpoint (`default`, and `main` where a header names a group of its own). */
const HEADERS = (endpoint: string): Record<string, Record<string, string>> => ({
    'reporting-endpoints': { 'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}", main="${endpoint}"` },
    'report-to': { 'report-to': JSON.stringify({ group: ENDPOINT_NAME, max_age: 86400, endpoints: [{ url: endpoint }] }) },
    'nel': {
        'report-to': JSON.stringify({ group: ENDPOINT_NAME, max_age: 86400, endpoints: [{ url: endpoint }] }),
        'nel': JSON.stringify({ report_to: ENDPOINT_NAME, max_age: 86400, success_fraction: 1.0, failure_fraction: 1.0 }),
    },
    'cross-origin-embedder-policy-report-only': { 'reporting-endpoints': `main="${endpoint}"`, 'cross-origin-embedder-policy-report-only': 'require-corp; report-to="main"' },
    'permissions-policy': { 'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}"`, 'permissions-policy': 'autoplay=(), fullscreen=(), picture-in-picture=(), web-share=()' },
    'permissions-policy-report-only': { 'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}"`, 'permissions-policy-report-only': 'autoplay=(), fullscreen=(), picture-in-picture=(), web-share=(), focus-without-user-activation=()' },
    'document-policy-report-only': { 'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}"`, 'document-policy-report-only': 'force-load-at-top=?0' },
    'integrity-policy-report-only': { 'reporting-endpoints': `main="${endpoint}"`, 'integrity-policy-report-only': 'blocked-destinations=(script), endpoints=(main)' },
});
const EVERY_HEADER = (endpoint: string): Record<string, string> => Object.assign({}, ...Object.values(HEADERS(endpoint)), {
    'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}", main="${endpoint}"`,
});

/** What the DevTools protocol said the report queue held: each added report's type and the URL of the document it names. */
async function watchQueue(page: Page): Promise<{ added: { type: string; url: string }[]; arm: () => Promise<void> }> {
    const added: { type: string; url: string }[] = [];
    const sessions = new Set<unknown>();
    const attach = async (target: Page | import('@playwright/test').Frame) => {
        let cdp;
        try { cdp = await page.context().newCDPSession(target as Page); } catch { return; }
        if (sessions.has(cdp)) return;
        sessions.add(cdp);
        cdp.on('Network.reportingApiReportAdded' as never, ((event: { report: { type: string; initiatorUrl: string } }) => added.push({ type: event.report.type, url: event.report.initiatorUrl })) as never);
        await cdp.send('Network.enable' as never);
        await cdp.send('Network.enableReportingApi' as never, { enable: true } as never);
    };
    const arm = async () => {
        await attach(page);
        for (const frame of page.frames()) if (frame !== page.mainFrame()) await attach(frame);
    };
    return { added, arm };
}

async function reportsReceived(id: string): Promise<unknown[]> {
    return (await fetch(`${ORIGIN}${SERVED_FILE_PATH}/${id}/reports`)).json() as Promise<unknown[]>;
}

// ledger: reporting-opaque-origin
const QUEUES_REPORTS = (browserName: string) => browserName === 'chromium';

for (const [name, kind] of [...Object.keys(HEADERS('')).map(key => [key, key] as const), ['every header at once', 'every'] as const]) {
    test(`${name} on the served file: the guest's reports are not filed`, async ({ page, browserName }) => {
        test.setTimeout(90_000);
        const id = randomUUID();
        const endpoint = `${ORIGIN}${SERVED_FILE_PATH}/${id}/report`;
        const headers = kind === 'every' ? EVERY_HEADER(endpoint) : HEADERS(endpoint)[kind]!;
        const search = new URLSearchParams({ variant: 'library' });
        for (const [header, value] of Object.entries(headers)) search.append('h', `${header}:${value}`);
        const file = `${OFFSITE_ORIGIN}${SERVED_FILE_PATH}/${id}/file/sealed-document.html?${search}`;
        // ledger: reporting-opaque-origin
        const queue = QUEUES_REPORTS(browserName) ? await watchQueue(page) : null;
        await page.goto(`${ORIGIN}${SERVED_FILE_PATH}/${id}/page?${new URLSearchParams({ doc: file })}`);
        await page.waitForFunction(() => (window as any).harnessReady === true);
        const outcome = await page.evaluate(async ({ entry, secret }) => {
            const w = window as any;
            const el = document.createElement('web-sandbox') as any;
            el.style.cssText = 'display:block;width:400px;height:300px';
            w.guestLines = [] as string[];
            el.addEventListener('sandbox-log', (event: any) => w.guestLines.push(event.detail.args.map(String).join(' ')));
            const gate = new Promise<number>(resolve => { w.openGate = () => resolve(secret); });
            const ended = new Promise<string>(resolve => {
                el.addEventListener('ready', () => resolve('ready'), { once: true });
                el.addEventListener('terminated', (event: any) => resolve(`terminated ${event.detail.reason}`), { once: true });
            });
            el.start({ html: '<p>app</p>', entry: 'entry.js', files: { 'entry.js': entry } }, { methods: { go: () => gate } });
            document.body.append(el);
            return ended;
        }, { entry: ENTRY, secret: SECRET });
        expect(outcome).toBe('ready');
        // every frame exists now: the report queues of all of them are watched before the guest acts
        await queue?.arm();
        await page.evaluate(() => (window as any).openGate());
        await expect.poll(() => page.evaluate(() => (window as any).guestLines.some((line: string) => line.startsWith('site '))), { timeout: 15_000 }).toBe(true);
        await page.waitForTimeout(3000);
        expect(await reportsReceived(id)).toEqual([]);
        expect(queue?.added ?? []).toEqual([]);
    });
}

/** The control: a top-level page under the same header doing the same acts files reports where the engine files any. */
test('control: a top-level page under reporting-endpoints queues the same acts', async ({ page, browserName }) => {
    test.setTimeout(90_000);
    const id = randomUUID();
    const endpoint = `${ORIGIN}${SERVED_FILE_PATH}/${id}/report`;
    const html = `<!DOCTYPE html><style>video::-internal-media-controls-overlay-cast-button { display: none }</style><video></video>
<script>
const w = new Worker(URL.createObjectURL(new Blob(["createImageBitmap(new ImageData(1, 1), { imageOrientation: 'none' }).then(() => postMessage('ok'), () => postMessage('failed'))"], { type: 'text/javascript' })));
w.onmessage = e => { document.title = 'worker ' + e.data; };
</script>`;
    await page.route(`${ORIGIN}/__ctl/${id}`, route => route.fulfill({ status: 200, headers: { 'content-type': 'text/html', 'reporting-endpoints': `${ENDPOINT_NAME}="${endpoint}"` }, body: html }));
    // ledger: reporting-opaque-origin
    const queue = QUEUES_REPORTS(browserName) ? await watchQueue(page) : null;
    await queue?.arm();
    await page.goto(`${ORIGIN}/__ctl/${id}`);
    await expect.poll(() => page.title(), { timeout: 15_000 }).toMatch(/^worker /);
    await page.waitForTimeout(3000);
    // ledger: reporting-opaque-origin
    if (queue) expect(queue.added.length).toBeGreaterThan(0);
});
