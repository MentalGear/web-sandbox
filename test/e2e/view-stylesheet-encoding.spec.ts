import { test, expect } from './fixture';
import { inView, waitInView } from './strict-view';
import { CHARSET_RULE, UTF8_CHARSETS } from '../../src/lib/files';

/**
 * The text the browser parses of a registered stylesheet is the text the view's cut judged for it, whatever encoding its
 * bytes or its `@charset` name (BD9:ISO-1). The cut reads a stylesheet as UTF-8, a leading BOM skipped (view-passes.ts,
 * viewFilesPlan), and the view makes its URL name its bytes after the cut, after a UTF-8 BOM (inSandboxFiles,
 * `utf8Stylesheets`), which decides the decoding over a `@charset` rule, a type's charset and the referrer's encoding (the
 * Encoding Standard's `decode`, which CSS Syntax decodes with): so no URL the cut read inside a string is live in the sheet
 * a `<link>` loads, uncut. A stylesheet that is not UTF-8 (a UTF-16 BOM, Latin-1 bytes), or whose `@charset` names another
 * encoding with no BOM before it, gets no URL, and its `<link>` is not kept.
 *
 * Each case links a registered stylesheet, and a `<style>` beside it holds the file's UTF-8 text after the cut of URLs
 * (CUT: the one network URL the body names outside a string becomes `""`; the cut keeps every string, which no browser
 * parses as a URL), with no decoding at all: the rules of the sheet the link loaded, at
 * every depth, are the rules of that `<style>`'s sheet. The body names the UTF-8 bytes of `中` and of U+0081 before a
 * backslash: in GBK, Big5 and Shift_JIS a lead byte takes the backslash, so the string the cut read ends early there, and
 * the rules after it (one loading a network URL the cut read as text in a string) are live; in any other encoding than
 * UTF-8 the strings' text differs, so the rules do too.
 */

const HIDDEN = '#o{height:38px}#p{width:77px}#q{background-image:url(https://n.example/hidden.png)}#r{width:66px}';
const CUT = ['url(https://n.example/cut.png)', 'url("")'] as const;
const BODY = `#k{color:rgb(4,5,6)}\na{--x:"中\\"}${HIDDEN}b{--y:\\""}\nc{--z:"\u0081\\"}#r{height:44px}d{--w:\\""}\ne{--v:"é表"}\nf{background-image:${CUT[0]}}\n`;

// One label of each encoding of the Encoding Standard (iso-2022-kr is one of the replacement encoding's), and labels that
// name one of them otherwise.
const LABELS = [
    'utf-8', 'ibm866', 'iso-8859-2', 'iso-8859-3', 'iso-8859-4', 'iso-8859-5', 'iso-8859-6', 'iso-8859-7', 'iso-8859-8', 'iso-8859-8-i',
    'iso-8859-10', 'iso-8859-13', 'iso-8859-14', 'iso-8859-15', 'iso-8859-16', 'koi8-r', 'koi8-u', 'macintosh', 'windows-874',
    'windows-1250', 'windows-1251', 'windows-1252', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'windows-1257',
    'windows-1258', 'x-mac-cyrillic', 'gbk', 'gb18030', 'big5', 'euc-jp', 'iso-2022-jp', 'shift_jis', 'euc-kr', 'iso-2022-kr',
    'utf-16be', 'utf-16le', 'x-user-defined',
    'utf-16', 'GBK', 'latin1', 'unicode-1-1-utf-8',
];

const utf8 = (text: string) => new TextEncoder().encode(text);
const BOM = [0xef, 0xbb, 0xbf];
const utf16 = (text: string, bigEndian: boolean) => {
    const out: number[] = [];
    for (let i = 0; i < text.length; i++) {
        const unit = text.charCodeAt(i);
        out.push(...(bigEndian ? [unit >> 8, unit & 0xff] : [unit & 0xff, unit >> 8]));
    }
    return out;
};
// `@charset "latin1";` and the body with each `é` as its Latin-1 byte, which is no UTF-8
const latin1 = (text: string) => Array.from(text, c => (c === 'é' ? 0xe9 : c.charCodeAt(0) < 0x80 ? c.charCodeAt(0) : 0x3f));

type Case = { name: string; bytes: number[] };
const CASES: Record<string, Case[]> = {
    'a UTF-8 BOM, then @charset': LABELS.map(label => ({ name: `BOM @charset "${label}"`, bytes: [...BOM, ...utf8(`@charset "${label}";\n${BODY}`)] })),
    '@charset with no BOM': LABELS.map(label => ({ name: `@charset "${label}"`, bytes: [...utf8(`@charset "${label}";\n${BODY}`)] })),
    'the bytes name their own encoding': [
        { name: 'no BOM, no @charset', bytes: [...utf8(BODY)] },
        { name: 'a BOM, no @charset', bytes: [...BOM, ...utf8(BODY)] },
        { name: 'two BOMs, then @charset "gbk"', bytes: [...BOM, ...BOM, ...utf8(`@charset "gbk";\n${BODY}`)] },
        { name: 'a UTF-16LE BOM, the text as UTF-16LE', bytes: [0xff, 0xfe, ...utf16(`@charset "utf-16le";\n${BODY}`, false)] },
        { name: 'a UTF-16BE BOM, the text as UTF-16BE', bytes: [0xfe, 0xff, ...utf16(`@charset "utf-16be";\n${BODY}`, true)] },
        { name: 'a UTF-16LE BOM, then the text as UTF-8', bytes: [0xff, 0xfe, ...utf8(BODY)] },
        { name: 'Latin-1 bytes, @charset "iso-8859-1"', bytes: latin1(`@charset "iso-8859-1";\n${BODY}`) },
        { name: 'a UTF-8 BOM, then Latin-1 bytes', bytes: [...BOM, ...latin1(BODY)] },
    ],
};

const base64 = (bytes: number[]) => Buffer.from(bytes).toString('base64');

/**
 * The text the view's cut makes of the case's bytes, read as UTF-8 with one leading BOM taken off, or null where the
 * stylesheet gets no URL: bytes that are not UTF-8, or a `@charset` of another encoding with no BOM before it (files.ts,
 * CHARSET_RULE and UTF8_CHARSETS).
 */
function cutSource(bytes: number[]): string | null {
    let kept: string;
    try {
        kept = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(bytes));
    } catch {
        return null;
    }
    const charset = CHARSET_RULE.exec(kept);
    if (charset && !UTF8_CHARSETS.includes(charset[1]!.trim().toLowerCase())) return null;
    return new TextDecoder().decode(Uint8Array.from(bytes)).replace(CUT[0], CUT[1]);
}

// Each linked sheet's rules at every depth beside those of the <style> of the same text, in the view; a case whose
// <link> is not kept (no URL) is 'no URL'.
const COMPARED = (ids: readonly string[], readable: readonly string[]) => `(() => {
    const rulesOf = (sheet) => {
        const out = [];
        const walk = (list) => { for (const rule of list) { out.push(rule.cssText); if (rule.cssRules) walk(rule.cssRules); } };
        walk(sheet.cssRules);
        return out;
    };
    const readable = ${JSON.stringify(readable)};
    const adopted = document.adoptedStyleSheets;
    const out = {};
    for (const id of ${JSON.stringify(ids)}) {
        const link = document.getElementById(id);
        if (!link) { out[id] = 'no URL'; continue; }
        const linked = rulesOf(link.sheet);
        const cut = rulesOf(adopted[readable.indexOf(id)]);
        out[id] = JSON.stringify(linked) === JSON.stringify(cut) ? 'as cut' : { linked, cut };
    }
    return out;
})()`;

for (const [group, cases] of Object.entries(CASES)) {
    test(`${group}: a linked stylesheet's rules are the rules of its UTF-8 text after the cut, or it gets no URL`, async ({ sandbox, page, browserName }) => {
        const files: Record<string, { base64: string }> = {};
        const ids: string[] = [];
        const readable: string[] = [];
        const expected: Record<string, string> = {};
        let markup = '';
        let styles = '';
        for (let i = 0; i < cases.length; i++) {
            const { name, bytes } = cases[i]!;
            const id = `v${i}`;
            files[`${id}.css`] = { base64: base64(bytes) };
            ids.push(id);
            markup += `<link rel="stylesheet" id="${id}" href="${id}.css">`;
            const source = cutSource(bytes);
            expected[id] = source === null ? 'no URL' : 'as cut';
            if (source === null) continue;
            readable.push(id);
            styles += `<style>${source}</style>`;
            test.info().annotations.push({ type: 'case', description: `${id}: ${name}` });
        }
        const html = `${styles}${markup}<form><input id="o"><input id="p" placeholder="P"><input id="q"><input id="k"><input id="r"></form><p id="ready">ready</p>`;
        expect(await sandbox.registerFiles({ ...files, 'main.js': `sandboxView.render(${JSON.stringify(html)});` })).toBe('ok');
        expect(await sandbox.mount({ mode: 'sealed', entry: 'main.js' })).toBe('ready');
        await waitInView(page, browserName, `!!document.getElementById('ready')`);
        // every kept link's sheet has loaded (Firefox throws on the rules of a sheet that is loading)
        await waitInView(page, browserName, `Array.from(document.querySelectorAll('link[rel="stylesheet"]')).every(link => { try { return !!link.sheet && link.sheet.cssRules.length >= 0; } catch { return false; } })`, 10_000);
        const seen = await inView<Record<string, unknown>>(page, browserName, COMPARED(ids, readable));
        const named: Record<string, unknown> = {};
        const want: Record<string, string> = {};
        for (let i = 0; i < cases.length; i++) {
            named[cases[i]!.name] = (seen as Record<string, unknown>)[ids[i]!];
            want[cases[i]!.name] = expected[ids[i]!]!;
        }
        expect(named).toEqual(want);
        // and no rule the cut read inside a string applies to the fields, the one naming a network URL among them
        const seenStyles = await inView<string[]>(page, browserName, `(() => { const s = (id) => getComputedStyle(document.getElementById(id)); return [s('o').height, s('p').width, s('q').backgroundImage, s('r').width, s('r').height]; })()`);
        expect(seenStyles).not.toContain('38px');
        expect(seenStyles).not.toContain('77px');
        expect(seenStyles[2]).toBe('none');
        expect(seenStyles).not.toContain('66px');
        expect(seenStyles).not.toContain('44px');
    });
}
