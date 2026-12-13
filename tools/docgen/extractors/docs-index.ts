/**
 * docs/README.md's indexes of the ADRs and of the research folders, read from each file's own header: an ADR's title and
 * its status line (status, date, the ADRs that amend it), a research README's title and the first sentence of its
 * summary. A new ADR or research folder shows up in the index by existing; none is listed by hand.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Extractor } from './markdown';

const DOCS = path.resolve(import.meta.dirname, '../../../docs');

/** The longest summary an index line carries; a longer sentence is cut at a word and ends with an ellipsis. */
const SUMMARY_MAX_LENGTH = 200;

const ADR_FILE = /^ADR-(\d+)-.*\.md$/;
const RESEARCH_DIR = /^(\d+)_/;
const ADR_TITLE = /^#\s+ADR-\d+:\s*(.+)$/;
const RESEARCH_TITLE = /^#\s+(?:Research\s+)?\d+[.:]\s*(.+)$/;
const STATUS_LINE = /^\*\*Status\*\*:\s*(\S+)(?:\s*·\s*\*\*Date\*\*:\s*(\S+))?(.*)$/;
const ADR_LINK = /\[(ADR-\d+)\]\(([^)]+)\)/g;
/** A paragraph that is not prose: a dated note, a quote, a table, a list, a heading, a fence or markup. */
const NOT_PROSE = /^(\*Dated|>|\||-\s|\d+\.\s|#|```|<)/;
const SUMMARY_HEADING = /^##\s+Summary\s*$/;

const lines = (file: string): string[] => readFileSync(file, 'utf8').split('\n');

/** The paragraphs of `text` (runs of non-blank lines), each as its lines. */
function paragraphs(text: readonly string[]): string[][] {
    const found: string[][] = [];
    let current: string[] = [];
    for (const line of text) {
        if (line.trim() !== '') {
            current.push(line);
            continue;
        }
        if (current.length > 0) found.push(current);
        current = [];
    }
    if (current.length > 0) found.push(current);
    return found;
}

/**
 * `text` as plain words: a leading `**Question (…).**` label dropped, bold marks removed and each Markdown link reduced to
 * its words (the index lives one folder away from the file it reads).
 */
const plain = (text: string): string => text
    .replace(/^\*\*Question[^*]*\*\*\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

/** `text` without a code span left open at its end, so that a cut never ends inside one. */
function withoutOpenSpan(text: string): string {
    const backticks = text.split('`').length - 1;
    return backticks % 2 === 0 ? text : text.slice(0, text.lastIndexOf('`'));
}

/** The first sentence of `text`, cut at a word outside a code span when it is longer than SUMMARY_MAX_LENGTH. */
function firstSentence(text: string): string {
    const sentence = text.match(/^(.*?[.?!])(?:\s|$)/)?.[1] ?? text;
    if (sentence.length <= SUMMARY_MAX_LENGTH) return sentence;
    const cut = withoutOpenSpan(sentence.slice(0, SUMMARY_MAX_LENGTH));
    return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

/** The lines after the heading at `index`, from the first one. */
const after = (text: readonly string[], index: number): string[] => text.slice(index + 1);

/** The summary paragraph of a research README: the one under `## Summary`, else its first paragraph of prose. */
function summaryParagraph(text: readonly string[]): string[] | undefined {
    const heading = text.findIndex(line => SUMMARY_HEADING.test(line));
    const scope = heading < 0 ? after(text, 0) : after(text, heading);
    for (const paragraph of paragraphs(scope)) {
        if (!NOT_PROSE.test(paragraph[0]!)) return paragraph;
    }
    return undefined;
}

interface Adr {
    readonly file: string;
    readonly title: string;
    readonly status: string;
    readonly date: string | undefined;
    readonly amendedBy: readonly { id: string; file: string }[];
}

/** The ADRs that the status line names as amending this one. */
function amendments(rest: string, own: string): { id: string; file: string }[] {
    const found: { id: string; file: string }[] = [];
    for (const match of rest.matchAll(ADR_LINK)) {
        if (match[2]!.startsWith(own)) continue;
        if (found.some(known => known.id === match[1])) continue;
        found.push({ id: match[1]!, file: match[2]! });
    }
    return found;
}

/** An ADR's status paragraph as one line: from its `**Status**` line to the first blank line. */
function statusText(text: readonly string[]): string | undefined {
    const start = text.findIndex(line => line.startsWith('**Status**'));
    if (start < 0) return undefined;
    const body: string[] = [];
    for (const line of after(text, start - 1)) {
        if (line.trim() === '') break;
        body.push(line.trim());
    }
    return body.join(' ');
}

function readAdr(file: string): Adr {
    const text = lines(path.join(DOCS, file));
    const title = text[0]?.match(ADR_TITLE)?.[1];
    if (title === undefined) throw new Error(`docgen: ${file} has no "# ADR-nnn: title" line`);
    const status = statusText(text)?.match(STATUS_LINE);
    if (!status) throw new Error(`docgen: ${file} has no "**Status**: … · **Date**: …" line`);
    return { file, title, status: status[1]!, date: status[2], amendedBy: amendments(status[3]!, file) };
}

/** The ADR files of docs/, in the order of their numbers. */
function adrFiles(): string[] {
    const names: string[] = [];
    for (const name of readdirSync(DOCS)) {
        if (ADR_FILE.test(name)) names.push(name);
    }
    return names.sort();
}

/** The ADR's status as a phrase: `Accepted, 2026-08-29, amended by [ADR-010](…)`. */
function statusPhrase(adr: Adr): string {
    const parts = [adr.status];
    if (adr.date) parts.push(adr.date);
    if (adr.amendedBy.length === 0) return parts.join(', ');
    const links: string[] = [];
    for (const amendment of adr.amendedBy) links.push(`[${amendment.id}](${amendment.file})`);
    parts.push(`amended by ${links.join(', ')}`);
    return parts.join(', ');
}

function adrItem(file: string): string {
    const adr = readAdr(file);
    const number = file.match(ADR_FILE)![1]!;
    return `- [**ADR-${number}: ${adr.title}**](${file}) — ${statusPhrase(adr)}.`;
}

interface Research {
    readonly number: string;
    readonly folder: string;
    readonly title: string;
    readonly summary: string;
}

function readResearch(folder: string): Research {
    const text = lines(path.join(DOCS, 'research', folder, 'README.md'));
    const title = text[0]?.match(RESEARCH_TITLE)?.[1];
    if (title === undefined) throw new Error(`docgen: research/${folder}/README.md has no "# Research nn: title" line`);
    const paragraph = summaryParagraph(text);
    if (!paragraph) throw new Error(`docgen: research/${folder}/README.md has no summary paragraph`);
    const summary = firstSentence(plain(paragraph.join(' ')));
    return { number: folder.match(RESEARCH_DIR)![1]!, folder, title, summary };
}

/** The research folders that have a README, in the order of their numbers. */
function researchFolders(): string[] {
    const folders: string[] = [];
    for (const entry of readdirSync(path.join(DOCS, 'research'), { withFileTypes: true })) {
        if (entry.isDirectory() && RESEARCH_DIR.test(entry.name)) folders.push(entry.name);
    }
    return folders.sort();
}

function researchItem(folder: string): string {
    const research = readResearch(folder);
    return `- [**Research ${research.number}: ${research.title}**](research/${folder}/README.md) — ${research.summary}`;
}

function listOf(names: readonly string[], item: (name: string) => string): string {
    const entries: string[] = [];
    for (const name of names) entries.push(item(name));
    return entries.join('\n');
}

export const docsIndex: Extractor = {
    items: () => [],
    regions: {
        'adr-index': () => listOf(adrFiles(), adrItem),
        'research-index': () => listOf(researchFolders(), researchItem),
    },
};
