import { deflateSync } from 'node:zlib';
import { test, expect, type SandboxDriver } from './fixture';
import { waitInView } from './strict-view';
import { HOST_PRINT_FACTS } from '@src/lib/engine-ledger';
import { covering } from './realistic-host';

/**
 * Class A, the row `hostPresentation` (INHERITED_CONTEXT, SEALED_REACH), its residual `hostPrint` (BD15:EGRESS-2):
 * documented, not handled (OR-2026-12-18-host-print). Printing the host page lays every frame of it out again for print,
 * the view included: its `print` media matches, and Chromium loads its lazy images. The guest reads both back as layout,
 * through a scroller of its own (100 px high, scrolled to 20000 at the start) holding 25 px, a 30000 px spacer and a
 * lazy image (10 px) at its end: a `@media print` rule of its own that empties the spacer clamps the scroll, which raises
 * a second scroll event, and the loaded image makes the extent 30035. This spec records each engine's cells, which are
 * HOST_PRINT_FACTS (the ledger row `host-print`): the print media on every engine, as Playwright emulates it for the
 * host page; a print itself on Chromium, the one engine Playwright prints on (`page.pdf()`).
 */

/** A solid RGBA PNG of `size` x `size` px, as base64. */
function png(size: number): string {
    const table = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (bytes: Buffer) => {
        let c = 0xffffffff;
        for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
        const length = Buffer.alloc(4);
        length.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE(crc(body));
        return Buffer.concat([length, body, sum]);
    };
    const header = Buffer.alloc(13);
    header.writeUInt32BE(size, 0);
    header.writeUInt32BE(size, 4);
    header[8] = 8;
    header[9] = 6;
    const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 4, 0xff)]);
    const pixels = Buffer.concat(Array.from({ length: size }, () => row));
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}

// the extents the guest hears: before the image loads, after, and while its print rule has emptied the spacer
const EXTENT = { start: 30025, imageLoaded: 30035, printRule: 100 } as const;
const START_TOP = 20000;

/**
 * Mounts a sealed guest whose scroller `#sc` holds 25 px, the spacer and a lazy image, with or without a `@media print`
 * rule of the guest's that empties the spacer; the guest scrolls it to START_TOP once and keeps every scroll event it
 * hears (`top`, `height`), and `probe` scrolls it again, to read its extent at will.
 */
async function mountPrintReadback(sandbox: SandboxDriver, browserName: string, printRule: boolean) {
    const rule = printRule ? '@media print{#spacer{height:0}}' : '';
    const markup = `<style>html,body{margin:0} #spacer{height:30000px} ${rule}</style><div id="sc" style="height:100px;width:200px;overflow:auto"><p style="margin:0;height:25px">r</p><div id="spacer"></div><img loading="lazy" src="pic.png" alt="" style="display:block;width:10px;height:auto"></div><p id="ready" style="margin:0">r</p>`;
    expect(await sandbox.registerFiles({
        'pic.png': { base64: png(10), type: 'image/png' },
        'main.js': `
            const heard = [];
            sandboxView.on('scroll', 'sc', (d) => { heard.push([d.scroll.top, d.scroll.height]); });
            bridge.expose('heard', () => heard);
            bridge.expose('probe', () => { sandboxView.set('sc', { scroll: { top: ${START_TOP + 1} } }); return true; });
            sandboxView.render(${JSON.stringify(markup)});
            setTimeout(() => sandboxView.set('sc', { scroll: { top: ${START_TOP} } }), 300);
        `,
    })).toBe('ok');
    expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
    await waitInView(sandbox.page, browserName, `!!document.getElementById('ready')`);
    await expect.poll(async () => ((await sandbox.call('heard')) as unknown[]).length, { message: 'the guest heard its scroller scroll' }).toBe(1);
}

/** The scroll events the guest heard, after the view has had time to raise any. */
async function heardAfter(sandbox: SandboxDriver): Promise<[number, number][]> {
    await sandbox.page.waitForTimeout(1500);
    return (await sandbox.call('heard')) as [number, number][];
}

/** The extent the guest reads at its next scroll of its own. */
async function probed(sandbox: SandboxDriver): Promise<number> {
    expect(await sandbox.call('probe')).toBe(true);
    await sandbox.page.waitForTimeout(500);
    const heard = (await sandbox.call('heard')) as [number, number][];
    return heard.at(-1)![1];
}

test.describe("hostPresentation: the host page's print reaches the view, which the guest reads back (the residual hostPrint)", () => {
    test('no print (the control): one scroll event, and the lazy image does not load', async ({ sandbox, page, browserName }) => {
        await mountPrintReadback(sandbox, browserName, true);
        await page.waitForTimeout(800);
        expect(await heardAfter(sandbox)).toEqual([[START_TOP, EXTENT.start]]);
        expect(await probed(sandbox), covering('hostPresentation', 'the extent with no print')).toBe(EXTENT.start);
    });

    test("the host page's print media matches in the view: the guest's @media print rule raises a second scroll event, on every engine", async ({ sandbox, page, browserName }) => {
        await mountPrintReadback(sandbox, browserName, true);
        await page.emulateMedia({ media: 'print' });
        await page.waitForTimeout(800);
        await page.emulateMedia({ media: 'screen' });
        // ledger: host-print
        const facts = HOST_PRINT_FACTS[browserName as keyof typeof HOST_PRINT_FACTS];
        const second = facts.printMediaInView ? [[0, EXTENT.printRule]] : [];
        expect(await heardAfter(sandbox), covering('hostPresentation', "the guest's print rule applied while the host page's media is print")).toEqual([[START_TOP, EXTENT.start], ...second]);
    });

    for (const printRule of [false, true]) {
        test(`page.pdf() (Chromium) ${printRule ? 'with' : 'without'} a print rule of the guest's: the lazy image loads${printRule ? ', and a second scroll event carries it' : ', which the next readback hears'}`, async ({ sandbox, page, browserName }) => {
            // ledger: host-print
            test.skip(!HOST_PRINT_FACTS[browserName as keyof typeof HOST_PRINT_FACTS].printsInPlaywright, 'Playwright prints a page (page.pdf()) on Chromium only');
            await mountPrintReadback(sandbox, browserName, printRule);
            await page.pdf();
            const second = printRule ? [[START_TOP, EXTENT.imageLoaded]] : [];
            expect(await heardAfter(sandbox), covering('hostPresentation', 'what the guest hears of the print')).toEqual([[START_TOP, EXTENT.start], ...second]);
            expect(await probed(sandbox), covering('hostPresentation', 'the extent with the lazy image loaded by the print')).toBe(EXTENT.imageLoaded);
        });
    }
});
