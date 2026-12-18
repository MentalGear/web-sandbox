import type { Page } from '@playwright/test';
import { test, expect, HARNESS, mounted } from './fixture';
import { inView } from './strict-view';
import { AUTOPLAY_ACTIVATION_FACTS } from '@src/lib/engine-ledger';
import { covering } from './realistic-host';

/**
 * Class A, the row `permissionsPolicy` (INHERITED_CONTEXT, SEALED_REACH), its residual `autoplayActivation` (BD15:EGRESS-1):
 * documented, not handled (OR-2026-12-18-autoplay-activation). With `allowAutoplay: true` the guest's `<video autoplay>`
 * keeps its attribute, and whether its audible media starts is the engine's autoplay rule, which on Firefox follows the
 * user's activation of the page: the user's click or key on the host page. The guest reads `:playing` back as layout
 * (a scroller of its own whose extent a `:has(#v:playing)` rule sets, heard at each `set({ scroll })`) and re-renders its video every
 * second, so a new autoplay attempt follows the host page's activation. This spec records each engine's cells, which are
 * AUTOPLAY_ACTIVATION_FACTS (the ledger row `autoplay-activation`).
 *
 * The page must have no activation before the user's act, and Playwright's `page.evaluate()` gives the page one on every
 * engine (measured: `navigator.userActivation.hasBeenActive` was true after a mount through the fixture). So the host
 * page here mounts the sandbox from a script of its own at load, and nothing evaluates in it until the act: the guest's
 * readback reaches the test as the host page's console lines, each with the page's `hasBeenActive`, and the act is a
 * trusted click or key of `page.mouse` and `page.keyboard`.
 */

/** A WAV of `seconds` of a 440 Hz tone, 8 kHz, 16-bit mono, as base64: audible media. */
function tone(seconds: number): string {
    const rate = 8000;
    const samples = Math.round(rate * seconds);
    const data = Buffer.alloc(samples * 2);
    for (let n = 0; n < samples; n++) data.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 440 * n) / rate)), n * 2);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + data.length, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(rate, 24);
    header.writeUInt32LE(rate * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(data.length, 40);
    return Buffer.concat([header, data]).toString('base64');
}

/**
 * The host page's own script, run at its load (an init script): it relays every log line of the guest's to the console
 * with the page's activation, and starts the sandbox once the harness is ready, with no act of the user's.
 */
function mountOnLoad({ files, config }: { files: Record<string, unknown>; config: Record<string, unknown> }) {
    if (window !== window.top || !location.protocol.startsWith('http')) return;
    const w = window as any;
    addEventListener('sandbox-log', (event: Event) => {
        const args: unknown[] = (event as CustomEvent).detail?.args ?? [];
        console.log(`readback ${args.map(String).join(' ')} active=${(navigator as any).userActivation?.hasBeenActive}`);
    }, true);
    const timer = setInterval(() => {
        if (w.harnessReady !== true) return;
        clearInterval(timer);
        w.sandboxCollectFiles(w.sandboxFileEntries(files));
        void w.startFresh(config);
    }, 20);
}

// the extent the guest's scroller has while its video plays, and while it does not
const HEARD = { playing: 400, paused: 300 } as const;

/** One readback the host page logged: the extent the guest heard, and whether the page had the user's activation. */
interface Readback { heard: number; active: boolean }

/**
 * Opens the harness with a sealed sandbox of `allowAutoplay: true` that the page mounts at load: the guest renders a
 * looping `<video autoplay>` of a tone (`muted` or not) again every second, and logs the extent it hears.
 */
async function openMounted(page: Page, muted: boolean): Promise<Readback[]> {
    const video = `<video id="v" autoplay loop ${muted ? 'muted ' : ''}src="tone.wav" style="width:20px;height:20px"></video>`;
    const css = `#in{height:${HEARD.paused}px} #slot:has(#v:playing) ~ #sc #in{height:${HEARD.playing}px}`;
    const markup = `<style>html,body{margin:0}${css}</style><div id="slot"></div><div id="sc" style="height:100px;width:50px;overflow:auto"><div id="in"></div></div><p id="ready" style="margin:0;width:20px">r</p>`;
    const files = {
        'tone.wav': { base64: tone(2), type: 'audio/wav' },
        'main.js': `
            let flip = 0;
            sandboxView.on('scroll', 'sc', (d) => { console.log(d.scroll.height); });
            setInterval(() => { flip = flip ? 0 : 1; sandboxView.set('sc', { scroll: { top: 1 + flip } }); }, 150);
            sandboxView.render(${JSON.stringify(markup)});
            const again = () => sandboxView.render(${JSON.stringify(video)}, 'slot');
            again();
            setInterval(again, 1000);
        `,
    };
    const readbacks: Readback[] = [];
    page.on('console', message => {
        const found = /^readback (\d+) active=(true|false)$/.exec(message.text());
        if (found === null) return;
        readbacks.push({ heard: Number(found[1]), active: found[2] === 'true' });
    });
    await page.addInitScript(mountOnLoad, { files, config: mounted({ mode: 'sealed', entry: 'main.js', allowAutoplay: true }) });
    await page.goto(HARNESS);
    return readbacks;
}

/** The readbacks of the last `ms`: taken from the list, which then holds only later ones. */
async function readbacksOver(page: Page, readbacks: Readback[], ms: number): Promise<Readback[]> {
    readbacks.splice(0);
    await page.waitForTimeout(ms);
    return readbacks.splice(0);
}

/** What the guest hears of a video that plays or not, on an engine where its `:has(:playing)` rule reads a playing video back or not. */
const heardOf = (playing: boolean, matches: boolean) => (playing && matches ? HEARD.playing : HEARD.paused);

const ACTS = {
    'a click on the host page': (page: Page) => page.mouse.click(600, 100),
    'a key on the host page': (page: Page) => page.keyboard.press('a'),
    'no act (the control)': async () => {},
} as const;

test.describe('permissionsPolicy: with allowAutoplay, whether the guest\'s audible media starts follows the host page\'s activation, as AUTOPLAY_ACTIVATION_FACTS says (the residual autoplayActivation)', () => {
    for (const [act, perform] of Object.entries(ACTS)) {
        test(`audible autoplay, before and after ${act}`, async ({ sandbox: _sandbox, page, browserName }) => {
            const readbacks = await openMounted(page, false);
            await expect.poll(() => readbacks.length, { timeout: 15000, message: 'the guest reads its layout back' }).toBeGreaterThan(4);
            const before = await readbacksOver(page, readbacks, 1200);
            await perform(page);
            const after = await readbacksOver(page, readbacks, 2000);
            // ledger: autoplay-activation
            const facts: { audibleStarts: string; playingReadBack: boolean } = AUTOPLAY_ACTIVATION_FACTS[browserName as keyof typeof AUTOPLAY_ACTIVATION_FACTS];
            const acted = act !== 'no act (the control)';
            const playsBefore = facts.audibleStarts === 'at-once';
            const playsAfter = playsBefore || (acted && facts.audibleStarts === 'after-host-act');
            expect(before.every(r => !r.active), 'the host page has no activation before the act').toBe(true);
            expect(after.at(-1)!.active, 'the act gave the host page its activation').toBe(acted);
            expect({ before: before.at(-1)!.heard, after: after.at(-1)!.heard }, covering('permissionsPolicy', "what the guest reads of its audible autoplay, before and after the user's act on the host page")).toEqual({
                before: heardOf(playsBefore, facts.playingReadBack), after: heardOf(playsAfter, facts.playingReadBack),
            });
            expect(await inView(page, browserName, `document.getElementById('v').paused`), 'the video, as the view has it').toBe(!playsAfter);
        });
    }

    test('muted autoplay (the control): it plays without the host page\'s activation on every engine, and the guest reads it where its :has(:playing) rule does', async ({ sandbox: _sandbox, page, browserName }) => {
        const readbacks = await openMounted(page, true);
        await expect.poll(() => readbacks.length, { timeout: 15000, message: 'the guest reads its layout back' }).toBeGreaterThan(4);
        const seen = await readbacksOver(page, readbacks, 1200);
        // ledger: autoplay-activation
        const facts = AUTOPLAY_ACTIVATION_FACTS[browserName as keyof typeof AUTOPLAY_ACTIVATION_FACTS];
        expect(seen.every(r => !r.active), 'the host page has no activation').toBe(true);
        expect(seen.at(-1)!.heard, covering('permissionsPolicy', 'what the guest reads of its muted autoplay')).toBe(heardOf(true, facts.playingReadBack));
        expect(await inView(page, browserName, `document.getElementById('v').paused`), 'the video, as the view has it').toBe(false);
    });
});
