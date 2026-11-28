/** The prefs Playwright's Firefox turns off (its playwright.cfg), turned back on for research 29. */
const BASE_PREFS = {
    'signon.rememberSignons': true,
    'signon.autofillForms': true,
    'extensions.formautofill.addresses.supported': 'on',
    'extensions.formautofill.addresses.enabled': true,
    'extensions.formautofill.creditCards.supported': 'on',
    'extensions.formautofill.creditCards.enabled': true,
    'browser.formfill.enable': true,
};

/**
 * Further prefs for one run, as a JSON object in R29_FIREFOX_PREFS (`{"browser.search.region":"US"}`): how the address
 * control was tried with other settings without editing this file.
 */
const extraPrefs = () => {
    const given = process.env.R29_FIREFOX_PREFS;
    if (!given) return {};
    const parsed = JSON.parse(given);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('R29_FIREFOX_PREFS must be a JSON object');
    return parsed;
};

export const FIREFOX_PREFS = { ...BASE_PREFS, ...extraPrefs() };
