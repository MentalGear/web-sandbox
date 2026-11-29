// Why Firefox offers no saved address in the control (research 29, "Measured in the served document"): in a copy of
// the seeded profile, with the prefs of firefox-prefs.mjs (and R29_FIREFOX_PREFS), it prints the effective value of each
// autofill pref (about:config), what about:preferences lists as saved addresses, and autofill-profiles.json as the
// browser leaves it once closed.
// Usage: R29_SCRATCH=<dir> [R29_FIREFOX_PREFS='{"pref":value}'] bun probe-firefox-addresses.mjs [profile-name]
import { cpSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { firefox } from 'playwright';
import { FIREFOX_PREFS } from './firefox-prefs.mjs';
import { emit, profileDir, sleep } from './lib.mjs';

const FILTERS = ['formautofill', 'browser.search.region', 'signon.autofillForms', 'browser.formfill.enable'];

const dir = profileDir(`ff-probe-${process.pid}`);
rmSync(dir, { recursive: true, force: true });
cpSync(profileDir(process.argv[2] ?? 'firefox-profile'), dir, { recursive: true });
const ctx = await firefox.launchPersistentContext(dir, { headless: true, firefoxUserPrefs: FIREFOX_PREFS });
emit('ffprobe.run', { version: ctx.browser()?.version(), firefoxPrefs: FIREFOX_PREFS, date: new Date().toISOString() });
const page = ctx.pages()[0] ?? (await ctx.newPage());

/** The rows about:config shows for a search, one `name value` line each. */
async function configRows(filter) {
    // about:config never fires `load` for Playwright here: wait for the commit, then for the search box
    await page.goto('about:config', { waitUntil: 'commit' });
    await page.locator('#about-config-search, #warningButton').first().waitFor({ timeout: 10000 });
    const accept = page.locator('#warningButton');
    if (await accept.count()) await accept.click();
    await page.locator('#about-config-search').fill(filter);
    await sleep(800);
    const text = await page.locator('#prefs').innerText();
    const lines = [];
    for (const line of text.split('\n')) {
        const trimmed = line.replace(/\s+/g, ' ').trim();
        if (trimmed) lines.push(trimmed);
    }
    return lines;
}

for (const filter of FILTERS) {
    const rows = await configRows(filter).catch((e) => ({ error: String(e).split('\n')[0] }));
    emit('ffprobe.prefs', { filter, rows });
}

// The privacy pane's autofill section: whether it shows the addresses' controls at all
await page.goto('about:preferences#privacy', { waitUntil: 'commit' });
await sleep(3000);
const addressesBox = page.locator('#addressAutofill, #savedAddresses, [data-subcategory="address-autofill"]');
emit('ffprobe.preferences', {
    addressControls: await addressesBox.count(),
    formAutofillText: (await page.locator('#formAutofillGroupBox, #formAutofillGroup, #passwordsGroup').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 300)),
});
await ctx.close();
const file = `${dir}/autofill-profiles.json`;
emit('ffprobe.profiles', existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { missing: true });
rmSync(dir, { recursive: true, force: true });
