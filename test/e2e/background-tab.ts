import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Page } from '@playwright/test';

/**
 * A page that can be put in the background, as a tab the user left: `document.visibilityState` becomes `hidden`, and the
 * engine treats the page as it treats a background tab (design 03, "What the policy check provokes", part 4c of
 * test/e2e/policy-check.spec.ts).
 *
 * - **Chromium**: a page Playwright drives is never hidden: its focus emulation counts as a capturer of the page, which
 *   keeps it visible, and each page is a window of its own. So the page is a tab of Chrome itself (the full build Playwright
 *   installs, in its new headless mode, which has real tabs), driven over the DevTools protocol with no Playwright attached,
 *   and hidden by opening and activating a second tab in its window.
 * - **Firefox, WebKit**: the page is Playwright's, hidden by bringing a second page of its context to the front where
 *   the engine treats that as switching tabs; `hide()` answers the visibility the page then has, and a spec skips where
 *   it stays `visible`.
 */
export interface BackgroundTab {
    /** Evaluates `expression` in the page, awaiting a promise, and answers its value as JSON gives it. */
    evaluate<T>(expression: string): Promise<T>;
    /** Puts the page in the background; answers its `document.visibilityState` then. */
    hide(): Promise<string>;
    close(): Promise<void>;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Waits until `ready` answers true, `tries` times at most, 100 ms apart. */
async function until(ready: () => Promise<boolean>, tries = 100): Promise<void> {
    for (let i = 0; i < tries; i++) {
        if (await ready()) return;
        await sleep(100);
    }
    throw new Error('[e2e] background-tab: the page did not get there in time');
}

const SHUTDOWN_MS = 5000;

/** Resolves true once `chrome` has exited, false after `ms`. */
function exitedWithin(chrome: ChildProcess, ms: number): Promise<boolean> {
    if (chrome.exitCode !== null || chrome.signalCode !== null) return Promise.resolve(true);
    return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), ms);
        chrome.once('exit', () => {
            clearTimeout(timer);
            resolve(true);
        });
    });
}

/** Sends `Browser.close` over the browser's own DevTools endpoint, which ends Chrome with all of its processes. */
async function closeOverDevTools(endpoint: string): Promise<void> {
    const { webSocketDebuggerUrl } = await (await fetch(`${endpoint}/json/version`)).json() as { webSocketDebuggerUrl: string };
    const socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    socket.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
}

/** Kills the process group Chrome leads (it is spawned detached); a group with no process left is the goal, not an error. */
function killGroup(chrome: ChildProcess): void {
    try {
        process.kill(-chrome.pid!, 'SIGKILL');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
}

/**
 * Ends Chrome and every process of it, so that nothing writes to its profile afterwards: `Browser.close`, and where that
 * fails or takes longer than `SHUTDOWN_MS`, a kill of the whole process group Chrome leads. The group is killed after
 * the main process's exit as well, for any child that outlived it.
 */
async function shutDown(chrome: ChildProcess, endpoint: string): Promise<void> {
    await closeOverDevTools(endpoint).catch(() => undefined);
    if (!(await exitedWithin(chrome, SHUTDOWN_MS))) {
        killGroup(chrome);
        await exitedWithin(chrome, SHUTDOWN_MS);
    }
    killGroup(chrome);
}

/** A tab of Chrome itself (above), at `url`, once `ready` (an expression) is true there. */
export async function chromeTab(url: string, ready: string): Promise<BackgroundTab> {
    const profile = mkdtempSync(path.join(tmpdir(), 'background-tab-'));
    const chrome = spawn(chromium.executablePath(), ['--headless=new', '--remote-debugging-port=0', '--no-sandbox', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', detached: true });
    let port = '';
    await until(async () => {
        try {
            port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!;
        } catch {
            return false;
        }
        return port !== '';
    });
    const endpoint = `http://127.0.0.1:${port}`;
    const targets = await (await fetch(`${endpoint}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(targets.find(target => target.type === 'page')!.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.onopen = resolve;
        socket.onerror = reject;
    });
    let id = 0;
    const pending = new Map<number, (message: any) => void>();
    socket.onmessage = (event) => {
        const message = JSON.parse(String(event.data));
        const answer = pending.get(message.id);
        if (!answer) return;
        pending.delete(message.id);
        answer(message);
    };
    const send = (method: string, params: object = {}): Promise<any> => new Promise((resolve) => {
        pending.set(++id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async <T>(expression: string): Promise<T> => {
        const { result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error(`[e2e] background-tab: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
        return result.result.value as T;
    };
    await send('Page.navigate', { url });
    await until(async () => (await evaluate<boolean>(`(${ready}) === true`).catch(() => false)) === true);
    return {
        evaluate,
        hide: async () => {
            const other = await (await fetch(`${endpoint}/json/new?about:blank`, { method: 'PUT' })).json() as { id: string };
            await fetch(`${endpoint}/json/activate/${other.id}`);
            await until(async () => (await evaluate<string>('document.visibilityState')) === 'hidden', 30).catch(() => undefined);
            return evaluate<string>('document.visibilityState');
        },
        close: async () => {
            socket.close();
            await shutDown(chrome, endpoint);
            rmSync(profile, { recursive: true, force: true });
        },
    };
}

/** Playwright's page at `url` (Firefox, WebKit), hidden by a second page of its context brought to the front. */
export async function playwrightTab(page: Page, url: string, ready: string): Promise<BackgroundTab> {
    await page.goto(url);
    await page.waitForFunction(ready);
    let other: Page | null = null;
    return {
        evaluate: <T>(expression: string) => page.evaluate<T>(expression),
        hide: async () => {
            other = await page.context().newPage();
            await other.bringToFront();
            await page.waitForFunction(() => document.visibilityState === 'hidden', undefined, { timeout: 3000 }).catch(() => undefined);
            return page.evaluate(() => document.visibilityState);
        },
        close: async () => {
            await other?.close();
        },
    };
}
