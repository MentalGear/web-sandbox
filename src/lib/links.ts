/**
 * `links`, the embedder's list of URLs a click opens (design 02, "links: the user's click on a listed link opens it";
 * I6): the list's rules, read once by start() before anything is stored, and the host page's one way to turn the view's
 * request, an index, into a URL of that list.
 *
 * The guest never names a URL. The view marks an HTML `a` whose `href` is a listed URL character for character
 * (in-sandbox-view.ts, the renderer), the user's trusted click on a marked link is the request, and the view sends the
 * link's index in the list (VIEW_LINK). The host page checks that the index is an integer within this element's list
 * and opens its own copy of that URL (`listedLink`), so nothing of the guest's is part of the URL it opens.
 *
 * Host-side only, never stringified into a realm. The config schema turns a broken rule into start()'s refusal.
 */
import { createRateLimiter } from './rate-limit';

/** The most URLs `links` may list (design 02): an index of the list carries at most log₂(32) = 5 bits a user action. */
export const MAX_LINKS = 32;

/** The most characters of one URL of `links`, checked before it is parsed. */
export const MAX_LINK_LENGTH = 2048;

/** What every entry of `links` must be, said by the refusal of an entry; it quotes no value of the list. */
const ENTRY_MUST = 'each entry must be an https: URL, without a user name or a password, equal to its own serialisation new URL(entry).href: see docs/API.md#links';

/**
 * The rules of `links`, in the order start() applies them, each with the words its refusal says (the reason
 * `linksRefused`, reasons.ts): the list's own, then each entry's, then the list's again over its entries. A list that
 * breaks one is refused whole, and nothing of it is stored.
 */
export const LINK_RULES = {
    list: 'it is not a list',
    count: `it lists more than ${MAX_LINKS} URLs`,
    string: `an entry is not a string (${ENTRY_MUST})`,
    length: `an entry is longer than ${MAX_LINK_LENGTH} characters (${ENTRY_MUST})`,
    parses: `an entry does not parse as a URL (${ENTRY_MUST})`,
    https: `an entry's scheme is not https: (${ENTRY_MUST})`,
    credentials: `an entry has a user name or a password (${ENTRY_MUST})`,
    serialised: `an entry is not equal to its own serialisation (${ENTRY_MUST})`,
    distinct: 'two entries are equal',
} as const;
export type LinkRule = keyof typeof LINK_RULES;

/** No list: the default. */
export const NO_LINKS: readonly string[] = Object.freeze([]);

/** What reading `links` gives: the list, or the first rule it breaks. */
export type LinksRead = { readonly links: readonly string[] } | { readonly refused: LinkRule };

const parsed = (text: string): URL | null => {
    try {
        return new URL(text);
    } catch {
        return null;
    }
};

/** The rule one entry breaks, or null when it is a URL the list may hold. */
function entryRefusal(entry: unknown): LinkRule | null {
    if (typeof entry !== 'string') return 'string';
    if (entry.length > MAX_LINK_LENGTH) return 'length';
    const url = parsed(entry);
    if (url === null) return 'parses';
    if (url.protocol !== 'https:') return 'https';
    if (url.username !== '' || url.password !== '') return 'credentials';
    if (url.href !== entry) return 'serialised';
    return null;
}

/**
 * `links` as start() reads it (its copy, a structured clone): a frozen list of the URLs, in the embedder's order, or the
 * first rule of LINK_RULES it breaks. Left out, no list: no link opens. Every entry is checked before the list is
 * returned, so nothing of a list that fails is kept.
 */
export function readLinks(given: unknown): LinksRead {
    if (given === undefined) return { links: NO_LINKS };
    if (!Array.isArray(given)) return { refused: 'list' };
    if (given.length > MAX_LINKS) return { refused: 'count' };
    const links: string[] = [];
    for (let i = 0; i < given.length; i++) {
        const rule = entryRefusal(given[i]);
        if (rule !== null) return { refused: rule };
        links.push(given[i] as string);
    }
    if (new Set(links).size !== links.length) return { refused: 'distinct' };
    return { links: Object.freeze(links) };
}

/**
 * The URL the view's request names (VIEW_LINK's `index`), from this element's list: the list's own string when the
 * index is an integer within it, else null, and nothing opens. The index is the only thing of the view's it reads.
 */
export function listedLink(links: readonly string[], index: unknown): string | null {
    if (typeof index !== 'number' || !Number.isInteger(index)) return null;
    if (index < 0 || index >= links.length) return null;
    return links[index]!;
}

/**
 * The most tabs one element opens for its listed links in any one-second window, whatever the browser counts as a user
 * activation. A request past it opens nothing and is not queued.
 *
 * @remarks
 * The host page's own bound on `links`, beside the view's one request a user action: an engine may allow a tab for each
 * auto-repeated keydown of a held key (Firefox does, about 30 a second; docs/archive/reviews/DESIGN-REVIEW-3.md, finding 1). Two, so that
 * what a user does on purpose still opens: a double click on a link (two clicks), or two links clicked one after the
 * other. Counted per element, for its life.
 */
export const LINK_TABS_PER_SECOND = 2;

/**
 * `admit()` says whether the element may open one more tab now: at most LINK_TABS_PER_SECOND in any one-second window,
 * a sliding window (rate-limit.ts). One per element, for its life: a reset or a new environment opens no new window.
 */
export function createLinkTabLimiter(now: () => number = () => performance.now()) {
    const limiter = createRateLimiter(LINK_TABS_PER_SECOND);
    return {
        admit: (): boolean => limiter.admit(now()),
    };
}

/**
 * The longest the host page waits for the user's activation to reach it before it asks for a listed link's tab (ms).
 *
 * @remarks
 * The click is in the view, a frame of another process on Chromium, and the browser tells the host page of the
 * activation on a channel of its own: the view's request can arrive first, and a tab asked for then is blocked as one
 * with no click (measured: `window.open` called, no tab, in 4 of 200 clicks on a loaded machine; research 30 read the
 * page's activation as inactive at 2% of its requests). Where the page can read its activation and reads none, the
 * request waits for it, at most this long, well inside every engine's window after a click; then it asks whatever the
 * page reads, and the browser's blocker decides, as for a request that waited for nothing.
 */
export const LINK_ACTIVATION_WAIT_MS = 500;

/** How often the wait reads the page's activation again (ms). */
export const LINK_ACTIVATION_POLL_MS = 10;

/** The page's own view of its user activation (`navigator.userActivation`), where the engine has it. */
export interface ActivationView {
    readonly isActive: boolean;
}

/**
 * Runs `open` once: at once where the page reads its activation as active, or cannot read it; else when it reads it
 * active, or after LINK_ACTIVATION_WAIT_MS, whichever is first (LINK_ACTIVATION_WAIT_MS says why).
 */
export function openWhenActivated(activation: ActivationView | undefined, open: () => void, now: () => number = () => performance.now()): void {
    if (activation === undefined || activation.isActive) {
        open();
        return;
    }
    const deadline = now() + LINK_ACTIVATION_WAIT_MS;
    const read = () => {
        if (activation.isActive || now() >= deadline) {
            open();
            return;
        }
        setTimeout(read, LINK_ACTIVATION_POLL_MS);
    };
    setTimeout(read, LINK_ACTIVATION_POLL_MS);
}

/** The features of the host page's `window.open` for a listed link: a new tab with no opener and no referrer. */
export const LINK_WINDOW_FEATURES = 'noopener,noreferrer';
