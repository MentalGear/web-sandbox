import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    BACKLOG_STATUSES, backlogItemAnchor, backlogItemFile, backlogItemFiles, FINISHED_STATUSES, openBacklogItems, parseItemHeader, readBacklogItems,
} from '../../docs/backlog-items';
import { backlogIndex } from '../../tools/docgen/extractors/backlog-index';
import { ID_CITATION, idAnchor, resolveId } from '../../docs/ids';
import { comments, SyntaxKind, tokenize } from '../../scripts/js-tokens';

/**
 * The backlog is one file per item (docs/backlog/<ID>.md), and an item's status is its header's. The header is checked
 * here, the item's anchor, and that every backlog ID cited in the code or the docs names an item file.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

/** The texts of a file where an ID can be cited: a code file's comments and strings, all of a doc. */
function citingTexts(file: string): string[] {
    const text = read(file);
    if (!/\.(ts|mjs|js)$/.test(file)) return [text];
    const strings = tokenize(text).filter(token => token.kind === SyntaxKind.StringLiteral || token.kind === SyntaxKind.NoSubstitutionTemplateLiteral
        || token.kind === SyntaxKind.TemplateHead || token.kind === SyntaxKind.TemplateMiddle || token.kind === SyntaxKind.TemplateTail);
    return [...comments(text), ...strings].map(token => token.text);
}

const HEADER = (extra = '') => `---\nid: S7\ntitle: "A title"\nstatus: open\n${extra}---\n\n# <a id="s7"></a>S7 · A title\n`;

describe('the item header', () => {
    it('is parsed with its optional fields', () => {
        const item = parseItemHeader('docs/backlog/S7.md', HEADER('priority: P2\nsize: M\nkind: "low, docs"\ndate: "2026-10-19"\ndetail: "a `detail`"\n'));
        expect(item).toMatchObject({ id: 'S7', title: 'A title', status: 'open', priority: 'P2', size: 'M', kind: 'low, docs', date: '2026-10-19', detail: 'a `detail`' });
    });

    it.each([
        ['a file with no header', 'no header\n', /not "---"/],
        ['a header that is not closed', '---\nid: S7\n', /no closing/],
        ['a line that is not key: value', HEADER('priority P2\n'), /not "key: value"/],
        ['a key it does not know', HEADER('owner: me\n'), /unknown header key "owner"/],
        ['a key twice', HEADER('status: done\n'), /"status" is twice/],
        ['a status outside the closed set', HEADER().replace('status: open', 'status: finished'), /status "finished"/],
        ['an id that is not the file\'s name', HEADER().replace('id: S7', 'id: S8'), /not the file's name/],
        ['an id that is not an item ID', HEADER().replace('id: S7', 'id: X7'), /not an item ID/],
        ['a title with no text', HEADER().replace('"A title"', '""'), /no title/],
        ['a title that is not a JSON string', HEADER().replace('"A title"', 'A title'), /title is not a JSON string/],
        ['a priority outside P0 to P3', HEADER('priority: P4\n'), /priority "P4"/],
        ['a size outside S, M and L', HEADER('size: XL\n'), /size "XL"/],
        ['a date that is not a date', HEADER('date: "soon"\n'), /date "soon"/],
    ])('refuses %s', (_name, text, why) => {
        expect(() => parseItemHeader('docs/backlog/S7.md', text)).toThrow(why);
    });
});

describe('the backlog items', () => {
    const items = readBacklogItems();

    it('every item file has a valid header, and the heading and anchor its header names', () => {
        expect(items.length).toBeGreaterThan(140);
        for (const file of backlogItemFiles()) {
            const text = read(file);
            const item = parseItemHeader(file, text);
            const heading = `# <a id="${backlogItemAnchor(item.id)}"></a>${item.id} · ${item.title}`;
            expect(text.split('\n'), file).toContain(heading);
        }
    });

    it('uses every status of the closed set, and each item has one', () => {
        const used = new Set(items.map(item => item.status));
        expect([...used].sort()).toEqual([...BACKLOG_STATUSES].sort());
    });

    it('the open items are the ones whose status is not a finished one', () => {
        const open = new Set(openBacklogItems());
        for (const item of items) expect(open.has(item.id), item.id).toBe(!FINISHED_STATUSES.includes(item.status));
    });

    it('an ID resolves to its file, with the anchor of its heading', () => {
        for (const item of items) {
            const cited = /^[BCDH]/.test(item.id) ? `BL:${item.id}` : item.id;
            expect(resolveId(cited), cited).toEqual({ file: backlogItemFile(item.id), anchor: idAnchor(cited) });
            expect(idAnchor(cited), cited).toBe(backlogItemAnchor(item.id));
        }
    });

    it('docs/backlog/ holds the item files and the README, and nothing else', () => {
        const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'docs/backlog'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
        const expected = [...backlogItemFiles(), 'docs/backlog/README.md'].sort();
        expect(files.sort()).toEqual(expected);
    });

    it('every backlog ID cited in the code or the docs names an item file', () => {
        const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
            .split('\n').filter(file => /\.(ts|mjs|js|md)$/.test(file) && existsSync(path.join(ROOT, file)));
        const missing: string[] = [];
        let cited = 0;
        for (const file of files) {
            for (const text of citingTexts(file)) {
                for (const match of text.matchAll(ID_CITATION)) {
                    if (!/^(?:BL:[BCDH]\d+|[ST]\d+)$/.test(match[0])) continue;
                    cited++;
                    const target = resolveId(match[0]);
                    if (!target || !existsSync(path.join(ROOT, target.file))) missing.push(`${file}: ${match[0]}`);
                }
            }
        }
        expect(cited).toBeGreaterThan(200);
        expect(missing).toEqual([]);
    });
});

describe('the generated index', () => {
    it('lists every item once, linked to its file, in the table of its status', () => {
        const index = backlogIndex.regions['backlog-index']!();
        const sections = index.split('### ').slice(1);
        const rows = new Map<string, string>();
        for (const section of sections) {
            const heading = section.split('\n')[0]!;
            for (const match of section.matchAll(/^\| \[([A-Z]\d+)\]\(\1\.md\) \| (.*?) \|/gm)) {
                expect(rows.has(match[1]!), `${match[1]} twice`).toBe(false);
                rows.set(match[1]!, `${heading}: ${match[2]}`);
            }
        }
        const items = readBacklogItems();
        expect([...rows.keys()].sort()).toEqual(items.map(item => item.id).sort());
        for (const item of items) {
            const finished = FINISHED_STATUSES.includes(item.status);
            expect(rows.get(item.id)!.startsWith(finished ? 'Finished' : item.status === 'documented' ? 'Limits' : 'Open'), item.id).toBe(true);
        }
    });
});
