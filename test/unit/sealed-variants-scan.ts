/**
 * The scan of test/unit/sealed-variants.test.ts (T11): where the e2e sources skip a test for its mode being sealed, or its
 * build the default one, and whether SandboxDriver.run() refuses sealed mode instead of skipping it.
 */

/** A call that skips or marks a test at run time: `test.skip(`, `test.fixme(`, `test.info().skip(`, `testInfo.skip(`. */
const SKIP_CALL = /\b(?:test(?:\.info\(\))?|testInfo)\.(?:skip|fixme)\(/g;

/** What names sealed mode or the default build (which has sealed mode alone) in a skip's arguments. */
const NAMES_SEALED = /['"`]sealed['"`]|['"`]default['"`]|SEALED_HAS_NO_EXECUTE|buildOfPage\(/;

/** The arguments of the call whose `(` is at `open`: up to its matching `)`, outside string literals. */
function argumentsAt(source: string, open: number): string {
    let depth = 0;
    let quote: string | null = null;
    for (let i = open; i < source.length; i++) {
        const char = source[i]!;
        if (quote !== null) {
            if (char === '\\') i++;
            else if (char === quote) quote = null;
            continue;
        }
        if (char === "'" || char === '"' || char === '`') quote = char;
        else if (char === '(') depth++;
        else if (char === ')' && --depth === 0) return source.slice(open + 1, i);
    }
    return source.slice(open + 1);
}

/** Each skip of `source` whose arguments name sealed mode or the default build, as `line: the call's arguments`. */
export function sealedSkips(source: string): string[] {
    const found: string[] = [];
    for (const match of source.matchAll(SKIP_CALL)) {
        const open = match.index + match[0].length - 1;
        const args = argumentsAt(source, open);
        if (!NAMES_SEALED.test(args)) continue;
        const line = source.slice(0, match.index).split('\n').length;
        found.push(`${line}: ${args.replace(/\s+/g, ' ').trim()}`);
    }
    return found;
}

/** The body of the driver's `async run(code: string)` in the fixture's source, or null when there is none. */
export function runBody(fixture: string): string | null {
    const start = fixture.indexOf('    async run(code: string) {');
    if (start < 0) return null;
    const end = fixture.indexOf('\n    }\n', start);
    return end < 0 ? null : fixture.slice(start, end);
}
