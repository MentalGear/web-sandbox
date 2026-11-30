import { describe, it, expect } from 'vitest';
import { browserVersionMismatch, expectedBrowserVersions } from '../e2e/browser-version';

describe('browser version check', () => {
    it('passes the exact expected version', () => {
        expect(browserVersionMismatch('chromium', 'chromium', '159.0.8154.6', '159.0.8154.6')).toBeNull();
    });

    it('fails another build, naming the project, the version found and the version expected', () => {
        const message = browserVersionMismatch('chromium', 'chromium', '158.0.8127.36', '159.0.8154.6');
        expect(message).toContain('chromium');
        expect(message).toContain('158.0.8127.36');
        expect(message).toContain('159.0.8154.6');
    });

    it('fails a prefix or an extension of the expected version', () => {
        expect(browserVersionMismatch('webkit', 'webkit', '27', '27.2')).not.toBeNull();
        expect(browserVersionMismatch('webkit', 'webkit', '27.2.1', '27.2')).not.toBeNull();
        expect(browserVersionMismatch('chromium', 'chromium', '159.0.8154.60', '159.0.8154.6')).not.toBeNull();
    });

    it('reads a version for every engine from playwright-core', () => {
        const versions = expectedBrowserVersions();
        for (const engine of ['chromium', 'firefox', 'webkit'] as const) expect(versions[engine]).toMatch(/^\d+\.\d+/);
    });
});
