import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBody, sealedSkips } from './sealed-variants-scan';

/**
 * Backlog T11: a test that names sealed mode runs in sealed mode, or is not in the list. Sealed mode has no execute(), so
 * SandboxDriver.run() (and what goes through it) fails a sealed test, with what to do instead, and never skips it; a
 * sealed variant gives its guest's code before the mount (sandbox.guest(), inEntry()), and a test whose subject is
 * execute() is not generated for sealed mode. So no spec skips a test for its mode being sealed or its build the
 * default one, which has sealed mode alone: a skip of that kind fails here (./sealed-variants-scan.ts).
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');
const e2eFiles = (): string[] => (readdirSync(path.join(ROOT, 'test/e2e'), { recursive: true }) as string[])
    .filter(file => file.endsWith('.ts')).sort().map(file => `test/e2e/${file}`);

// The skips this scan exists to refuse, in the shapes they took, so that it is shown to catch them.
const OLD_SKIPS: Record<string, string> = {
    'the driver': `test.info().skip(buildOfPage(this.page) === 'default' || mode === 'sealed', SEALED_HAS_NO_EXECUTE);`,
    'a spec': `test.skip(mode === 'sealed', SEALED_HAS_NO_EXECUTE); // it calls execute() itself`,
    'a reason of its own': `test.skip(mode === 'sealed' && label.includes('compiled from a string'), 'sealed mode runs no string as code');`,
};

describe('sealed variants (T11)', () => {
    it('the scan finds each shape of a sealed skip, and passes a skip for an engine', () => {
        for (const [name, source] of Object.entries(OLD_SKIPS)) expect(sealedSkips(source), name).toHaveLength(1);
        expect(sealedSkips(`test.skip(browserName !== 'webkit', "the Reporting API delivers no report in this harness");`)).toEqual([]);
    });

    it('SandboxDriver.run() fails a test in sealed mode and on the default build, with what to do, and skips none', () => {
        const body = runBody(read('test/e2e/fixture.ts'));
        expect(body, 'the driver has its run()').not.toBeNull();
        expect(body).toContain('throw new Error(SEALED_RUN_REFUSED)');
        expect(sealedSkips(body!)).toEqual([]);
        expect(body).not.toMatch(/\.skip\(/);
    });

    it('no e2e source skips a test for its mode being sealed or its build the default one', () => {
        const files = e2eFiles();
        expect(files.length).toBeGreaterThan(50);
        const found: string[] = [];
        for (const file of files) for (const skip of sealedSkips(read(file))) found.push(`${file}:${skip}`);
        expect(found).toEqual([]);
    });

    it('nothing names the old reason: the sealed variant of a test runs, or is not generated', () => {
        const named = e2eFiles().filter(file => read(file).includes('SEALED_HAS_NO_EXECUTE'));
        expect(named).toEqual([]);
    });
});
