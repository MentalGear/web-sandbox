/**
 * The name of the library's Trusted Types policy, and the refusal of it, in both builds. The view parses the guest's
 * markup through a policy of this name (in-sandbox-view.ts), and a reason names it (reasons.ts); the element's own HTML
 * sinks, which create it in the host page, are the network modes' (html-sinks.ts): sealed mode's view is the served
 * file, which the element frames by its URL, so a sealed build writes no HTML sink of the host page's and creates no
 * policy there. Host-side only.
 */
export const TRUSTED_TYPES_POLICY = 'web-sandbox';

/** The host page's trusted-types directive refused the policy name. */
export class TrustedTypesRefusal extends Error {
    override name = 'TrustedTypesRefusal';
}
