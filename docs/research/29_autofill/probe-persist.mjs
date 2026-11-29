// Plain host page (case a), seeded profile: what of a preview persists after Escape, and what UA-internal rendering of a
// previewed control changes when no guest selector names the state.
// Usage: R29_SCRATCH=<dir> bun probe-persist.mjs [decline|ph|tab]: Escape after the preview (scrollers that a
// `body:has(#<id>:autofill)` rule narrows, scrolled to their end first), a preview of a field whose ::placeholder is
// styled (`ph`), or Tab after the preview (`tab`).
import { cpSync, rmSync } from 'node:fs';
const { HOST_ORIGIN, PORT, launchChromium, pressKey, profileDir, sleep, startServer } = await import("./lib.mjs");
const { formMarkup } = await import("./forms.mjs");
const mode = process.argv[2] || 'decline';
const CSS = `
.c{display:block;width:100px;height:20px;overflow:auto;white-space:nowrap} .c i{display:inline-block;width:300px;height:1px}
body:has(#org:autofill) #c_org i, body:has(#line2:autofill) #c_line2 i, body:has(#line1:autofill) #c_line1 i {width:10px}
#ph1::placeholder{font-size:60px} #ph2::placeholder{position:fixed;left:0;top:0;width:3000px;height:3000px;display:block}
#ph3::-webkit-input-placeholder{padding:40px}
`;
const extra = '<p><input id="ph1" name="org2" autocomplete="organization" placeholder="P"></p><p><input id="ph2" name="addr2" autocomplete="address-line2" placeholder="P"></p><p><input id="ph3" name="o3" autocomplete="organization" placeholder="P"></p>';
const scrollers = '<div class="c" id="c_org"><i></i></div><div class="c" id="c_line1"><i></i></div><div class="c" id="c_line2"><i></i></div>';
const page = `<!doctype html><meta charset=utf-8><style>${CSS}</style>${scrollers}${formMarkup('partial', 'ac').replace('</form>', extra + '</form>')}`;
const srv = await startServer(PORT);
srv.route('/p', { body: page });
const dir = profileDir(`run-fix-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
cpSync(profileDir('chromium-profile'), dir, { recursive: true });
const ctx = await launchChromium(dir, { headless: true });
const p = ctx.pages()[0] ?? (await ctx.newPage());
const cdp = await ctx.newCDPSession(p);
const ev = async (e) => (await cdp.send('Runtime.evaluate', { expression: e, returnByValue: true, userGesture: false })).result.value;
const read = () => ev(`JSON.stringify({
  scroll: ['org','line1','line2'].map(id => id + '=' + document.getElementById('c_' + id).scrollLeft),
  af: [...document.querySelectorAll('input')].map(e => e.id + (e.matches(':autofill') ? '*' : '') + '=' + JSON.stringify(e.value) + ' h' + e.getBoundingClientRect().height + ' w' + e.getBoundingClientRect().width + (e.matches(':placeholder-shown') ? ' ph' : '')).join(' '),
  docW: document.documentElement.scrollWidth, docH: document.documentElement.scrollHeight,
  active: document.activeElement && document.activeElement.id })`);
await p.goto(`${HOST_ORIGIN}/p`);
await sleep(1500);
await ev(`for (const id of ['org','line1','line2']) document.getElementById('c_' + id).scrollLeft = 290; 0`);
console.log(mode, 'load  ', await read());
const first = mode === 'ph' ? '#ph1' : '#name';
await p.locator(first).click();
await sleep(1200);
console.log(mode, 'focus ', await read());
await pressKey(cdp, 'ArrowDown');
await sleep(900);
console.log(mode, 'arrow ', await read());
if (mode === 'tab') await pressKey(cdp, 'Tab');
else if (mode === 'accept') await pressKey(cdp, 'Enter');
else {
    const b = { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...b });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...b });
}
await sleep(1200);
console.log(mode, 'after ', await read());
await ctx.close();
await srv.close();
rmSync(dir, { recursive: true, force: true });
