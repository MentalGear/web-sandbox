import { test, expect } from './fixture';
import { reasonText } from '@src/lib/reasons';
import { MAX_TOTAL_BYTES } from '@src/lib/files';
import { waitInView, inView } from './strict-view';

/**
 * Design 03, "A thinner host" (step 3.7): a sealed build's passes over guest text run in its view and its worker, never in
 * the host page. On every engine:
 *
 * 1. The host page's realm decodes no text of the app's: start(), the build and the view's start of an app whose entry
 *    and stylesheets carry a token call the host page's `TextDecoder` and `atob` on none of it, while the view applies
 *    the stylesheet with its registered image (the view's slot) and without its network URL (the view's cut), and the
 *    element warns of what the view cut, of a reference to a file of the wrong type and of a cycle, once each, in the
 *    texts strict mode's host page says.
 * 2. The quota counts the bytes given: an app whose stylesheet fits MAX_TOTAL_BYTES as given, and whose references to its
 *    image would pass it as the view rewrites them, is taken by start(); its build ends, before the worker starts, with
 *    the reason `viewFilesTooLarge` (the network modes' store refuses the same app at start() with FILES_QUOTA_EXCEEDED).
 * 3. An entry that holds an import expression is refused in the worker's prelude, before it runs: the build ends with
 *    `entryImport`, never `ready`.
 */

const TOKEN = 'TK7f3a9c';

test.describe("sealed mode: the host page reads no text of the guest's (design 03, \"A thinner host\")", () => {
    test('1. the host realm decodes none of the entry or the stylesheets; the view makes the files: its slot, its cut, and the warnings once each', async ({ sandbox, page, browserName }) => {
        const warnings: string[] = [];
        page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
        const files = {
            'main.js': `/* ${TOKEN} */ sandboxView.render('<link rel="stylesheet" href="a.css"><p id="p">p</p><p id="done">done</p>');`,
            'a.css': `/* ${TOKEN} */ @import url(c1.css); #p { background-image: url(i.png); border-image: url(https://n.example/${TOKEN}.png) } q { background: url(f.txt) }`,
            'c1.css': '@import url(c2.css); s { color: red }',
            'c2.css': '@import url(c1.css);',
            'i.png': { base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/2l2HGQAAAABJRU5ErkJggg==' },
            'f.txt': 'x',
        };
        expect(await sandbox.registerFiles(files)).toBe('ok');
        const outcome = await page.evaluate(async (token) => {
            const seen: string[] = [];
            const decode = TextDecoder.prototype.decode;
            const atobOf = window.atob;
            TextDecoder.prototype.decode = function (this: TextDecoder, ...args: any[]) {
                const text = Reflect.apply(decode, this, args) as string;
                if (text.includes(token)) seen.push('TextDecoder');
                return text;
            };
            window.atob = (data: string) => {
                const text = atobOf(data);
                if (text.includes(token)) seen.push('atob');
                return text;
            };
            try {
                const settled = await startFresh({ mode: 'sealed', entry: 'main.js' });
                return { settled, seen };
            } finally {
                TextDecoder.prototype.decode = decode;
                window.atob = atobOf;
            }
        }, TOKEN);
        expect(outcome).toEqual({ settled: 'ready', seen: [] });
        // the stylesheet is a load of the view's, which ends after the render that holds its <link> (Firefox applies it
        // a task or more later): the styles are read once a.css has applied, whatever its URLs became
        await waitInView(page, browserName, "!!document.getElementById('done') && getComputedStyle(document.getElementById('p')).backgroundImage !== 'none'", 8000);
        // the registered image by the view's own URL (its slot), and the network URL cut
        const styles = await inView<{ slot: boolean; cut: boolean }>(page, browserName, `(() => {
            const style = getComputedStyle(document.getElementById('p'));
            return { slot: style.backgroundImage.startsWith('url("blob:'), cut: !style.borderImageSource.includes('n.example') };
        })()`);
        expect(styles).toEqual({ slot: true, cut: true });
        await page.waitForTimeout(300);
        const said = (text: string) => warnings.filter(warning => warning.includes(text));
        expect(said('registered stylesheet "a.css" names 2 URLs that are no registered file ("https://n.example/'), 'the cut: the network URL and the file of the wrong type').toHaveLength(1);
        expect(said('names "f.txt" as an image (url()), but its type is text/plain'), 'the type').toHaveLength(1);
        expect(said('the stylesheets "c1.css", "c2.css" reference each other in a cycle'), 'the cycle').toHaveLength(1);
    });

    test('2. the quota counts the bytes given: start() takes an app whose rewritten stylesheet would pass the cap, and the view ends its build with its reason', async ({ sandbox, page }) => {
        test.setTimeout(120000);
        const outcome = await page.evaluate(async (cap) => {
            const sheet = 'a{b:url(i.png)}'.repeat(Math.floor((cap - 1024) / 15)); // 15 bytes each; rewritten, each slot is 48
            const files = { 'main.js': "sandboxView.render('<p id=\"ran\">ran</p>');", 'a.css': sheet, 'i.png': 'x' };
            let refused: string | null = null;
            const settled = await Promise.resolve().then(() => startFresh({ mode: 'sealed', entry: 'main.js' }, { files })).catch((error: any) => { refused = String(error?.code ?? error); return null; });
            return { settled, refused, bytes: sheet.length };
        }, MAX_TOTAL_BYTES);
        expect(outcome.bytes).toBeLessThan(MAX_TOTAL_BYTES);
        expect(outcome, 'start() takes it: it fits as given').toEqual({ settled: 'terminated', refused: null, bytes: outcome.bytes });
        expect((await sandbox.terminations()).at(-1)?.reason).toBe(reasonText('viewFilesTooLarge'));
    });

    test('3. an entry that calls import() is refused in the worker before it runs: the build ends with its reason, never ready', async ({ sandbox, page }) => {
        expect(await sandbox.registerFiles({ 'main.js': "sandboxView.render('<p id=\"ran\">ran</p>'); import('./x.js');" })).toBe('ok');
        expect(await page.evaluate(() => startFresh({ mode: 'sealed', entry: 'main.js' }))).toBe('terminated');
        expect((await sandbox.terminations()).at(-1)?.reason).toBe(reasonText('entryImport'));
        expect(await sandbox.state()).toBe('terminated');
    });
});
