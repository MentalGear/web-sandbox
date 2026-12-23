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
 *
 * Which readback is "before" and which "after" is causal order, never the test's clock: the host page's thread can stall
 * for seconds under load (on WebKit, 0.4 to 3 s, the guest's lines then arriving in one batch), so a
 * window of time can hold no readback, or one made before the act. Here the host page's own script sees the act (a
 * capture listener of its window) and tells the guest (`call('act')`); the guest tags each render with whether it was
 * sent after that, and each readback with its render. A render tagged "after" was sent after the act by construction.
 * The guest asks for one readback at a time, the next one `PACE_MS` after the last came back, and renders again after
 * `READS_PER_RENDER` of them, so a stall stretches the spacing of the readbacks and never packs them: the last readback
 * of a render was taken at least `(READS_PER_RENDER - 1) * PACE_MS` after that render, whatever the host page's load.
 * After `RENDERS_AFTER` renders sent after the moment it renders no more, so the video the test reads in the view at the
 * end is the one of the last readback it compares, not a new one made in between.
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

/** How many readbacks the guest takes of each render, and the time it waits after one comes back before it asks for the next. */
const READS_PER_RENDER = 7;
const PACE_MS = 150;
/** How many renders the guest sends after the moment; it keeps the last one's video, which the test then reads in the view. */
const RENDERS_AFTER = 2;

/**
 * The host page's own script, run at its load (an init script): it relays every log line of the guest's to the console
 * with the page's activation, starts the sandbox once the harness is ready, with no act of the user's, and tells the
 * guest of the moment its readbacks divide at: the user's click or key on the page, which a capture listener of its
 * window sees, or, with `selfMark` (the control, where no act comes), the end of the guest's first render.
 */
function mountOnLoad({ files, config, selfMark, last }: { files: Record<string, unknown>; config: Record<string, unknown>; selfMark: boolean; last: number }) {
    if (window !== window.top || !location.protocol.startsWith('http')) return;
    const w = window as any;
    // the moment, once seen, is told to the sandbox whose guest logs, at its next line, until a call of it has succeeded
    let state: 'unseen' | 'seen' | 'telling' | 'told' = 'unseen';
    const tell = (sandbox: any) => {
        if (state !== 'seen') return;
        state = 'telling';
        sandbox.call('act').then(() => { state = 'told'; }, (error: unknown) => {
            state = 'seen';
            console.log(`act not told: ${String(error)}`);
        });
    };
    addEventListener('sandbox-log', (event: Event) => {
        const args: unknown[] = (event as CustomEvent).detail?.args ?? [];
        console.log(`readback ${args.map(String).join(' ')} active=${(navigator as any).userActivation?.hasBeenActive}`);
        if (selfMark && state === 'unseen' && args[3] === last) state = 'seen';
        tell(event.target);
    }, true);
    for (const type of ['pointerdown', 'keydown']) addEventListener(type, (event: Event) => { if (event.isTrusted && state === 'unseen') state = 'seen'; }, true);
    const timer = setInterval(() => {
        if (w.harnessReady !== true) return;
        clearInterval(timer);
        w.sandboxCollectFiles(w.sandboxFileEntries(files));
        void w.startFresh(config);
    }, 20);
}

// the extent the guest's scroller has while its video plays, and while it does not
const HEARD = { playing: 400, paused: 300 } as const;

/**
 * One readback the host page logged: the extent the guest heard, whether the render it measured was sent after the
 * moment the host page told it of, that render's number, the readback's place in it, and whether the page had the user's
 * activation when the line reached it.
 */
interface Readback { heard: number; after: boolean; render: number; read: number; active: boolean }

/**
 * Opens the harness with a sealed sandbox of `allowAutoplay: true` that the page mounts at load: the guest renders a
 * looping `<video autoplay>` of a tone (`muted` or not), reads its layout back `READS_PER_RENDER` times, one at a time,
 * then renders it again, and logs each readback with its render.
 */
async function openMounted(page: Page, muted: boolean, selfMark: boolean): Promise<Readback[]> {
    const video = `<video id="v" autoplay loop ${muted ? 'muted ' : ''}src="tone.wav" style="width:20px;height:20px"></video>`;
    const css = `#in{height:${HEARD.paused}px} #slot:has(#v:playing) ~ #sc #in{height:${HEARD.playing}px}`;
    const markup = `<style>html,body{margin:0}${css}</style><div id="slot"></div><div id="sc" style="height:100px;width:50px;overflow:auto"><div id="in"></div></div><p id="ready" style="margin:0;width:20px">r</p>`;
    const files = {
        'tone.wav': { base64: tone(2), type: 'audio/wav' },
        'main.js': `
            let told = 0, render = 0, renderAfter = 0, rendersAfter = 0, read = 0, top = 1;
            bridge.expose('act', () => { told = 1; return true; });
            const again = () => { render++; renderAfter = told; rendersAfter += told; read = 0; sandboxView.render(${JSON.stringify(video)}, 'slot'); };
            const ask = () => { top = top === 1 ? 2 : 1; sandboxView.set('sc', { scroll: { top } }); };
            sandboxView.on('scroll', 'sc', (d) => {
                console.log(d.scroll.height, renderAfter, render, read);
                read++;
                if (read === ${READS_PER_RENDER} && rendersAfter < ${RENDERS_AFTER}) again();
                setTimeout(ask, ${PACE_MS});
            });
            sandboxView.render(${JSON.stringify(markup)});
            again();
            ask();
        `,
    };
    const readbacks: Readback[] = [];
    page.on('console', message => {
        // a failed call is retried at the guest's next line; each one is kept with the test's report, to explain a wait that ran out
        if (message.text().startsWith('act not told')) test.info().annotations.push({ type: 'host page', description: message.text() });
        const found = /^readback (\d+) ([01]) (\d+) (\d+) active=(true|false)$/.exec(message.text());
        if (found === null) return;
        readbacks.push({ heard: Number(found[1]), after: found[2] === '1', render: Number(found[3]), read: Number(found[4]), active: found[5] === 'true' });
    });
    const config = mounted({ mode: 'sealed', entry: 'main.js', allowAutoplay: true });
    await page.addInitScript(mountOnLoad, { files, config, selfMark, last: READS_PER_RENDER - 1 });
    await page.goto(HARNESS);
    return readbacks;
}

/** The last readback of each whole render: taken at least `(READS_PER_RENDER - 1) * PACE_MS` after its render. */
function settled(readbacks: readonly Readback[]): Readback[] {
    const found: Readback[] = [];
    for (const readback of readbacks) if (readback.read === READS_PER_RENDER - 1) found.push(readback);
    return found;
}

/** The settled readback of the guest's `nth` render sent before (`after: false`) or after the moment, once it has come back. */
async function settledOf(readbacks: readonly Readback[], after: boolean, nth: number, message: string): Promise<Readback> {
    const pick = () => {
        const tagged = settled(readbacks).filter(r => r.after === after);
        return tagged.at(nth);
    };
    await expect.poll(() => pick() !== undefined, { timeout: 20000, message }).toBe(true);
    return pick()!;
}

/** What the guest hears of a video that plays or not, on an engine where its `:has(:playing)` rule reads a playing video back or not. */
const heardOf = (playing: boolean, matches: boolean) => (playing && matches ? HEARD.playing : HEARD.paused);

const CONTROL = 'no act (the control)';
const ACTS = {
    'a click on the host page': (page: Page) => page.mouse.click(600, 100),
    'a key on the host page': (page: Page) => page.keyboard.press('a'),
    [CONTROL]: async () => {},
} as const;

test.describe('permissionsPolicy: with allowAutoplay, whether the guest\'s audible media starts follows the host page\'s activation, as AUTOPLAY_ACTIVATION_FACTS says (the residual autoplayActivation)', () => {
    for (const [act, perform] of Object.entries(ACTS)) {
        test(`audible autoplay, before and after ${act}`, async ({ sandbox: _sandbox, page, browserName }) => {
            const acted = act !== CONTROL;
            const readbacks = await openMounted(page, false, !acted);
            // the first whole render, before the moment: the guest's autoplay without the user's act
            const before = await settledOf(readbacks, false, 0, 'the guest reads its first render back');
            const beforeTheAct = [...readbacks];
            await perform(page);
            // the last render sent after the moment (RENDERS_AFTER): its video was made after the act, and a render before it too
            const after = await settledOf(readbacks, true, RENDERS_AFTER - 1, 'the guest reads back its renders sent after the moment');
            // ledger: autoplay-activation
            const facts: { audibleStarts: string; playingReadBack: boolean } = AUTOPLAY_ACTIVATION_FACTS[browserName as keyof typeof AUTOPLAY_ACTIVATION_FACTS];
            const playsBefore = facts.audibleStarts === 'at-once';
            const playsAfter = playsBefore || (acted && facts.audibleStarts === 'after-host-act');
            expect(beforeTheAct.every(r => !r.active), 'the host page has no activation before the act').toBe(true);
            expect(after.active, 'the act gave the host page its activation').toBe(acted);
            expect({ before: before.heard, after: after.heard }, covering('permissionsPolicy', "what the guest reads of its audible autoplay, before and after the user's act on the host page")).toEqual({
                before: heardOf(playsBefore, facts.playingReadBack), after: heardOf(playsAfter, facts.playingReadBack),
            });
            expect(await inView(page, browserName, `document.getElementById('v').paused`), 'the video, as the view has it').toBe(!playsAfter);
        });
    }

    test('muted autoplay (the control): it plays without the host page\'s activation on every engine, and the guest reads it where its :has(:playing) rule does', async ({ sandbox: _sandbox, page, browserName }) => {
        const readbacks = await openMounted(page, true, true);
        // the last render the guest sends (RENDERS_AFTER after the moment the page marks itself), whose video it keeps
        const seen = await settledOf(readbacks, true, RENDERS_AFTER - 1, 'the guest reads back its renders');
        // ledger: autoplay-activation
        const facts = AUTOPLAY_ACTIVATION_FACTS[browserName as keyof typeof AUTOPLAY_ACTIVATION_FACTS];
        expect(readbacks.every(r => !r.active), 'the host page has no activation').toBe(true);
        expect(seen.heard, covering('permissionsPolicy', 'what the guest reads of its muted autoplay')).toBe(heardOf(true, facts.playingReadBack));
        expect(await inView(page, browserName, `document.getElementById('v').paused`), 'the video, as the view has it').toBe(false);
    });
});
