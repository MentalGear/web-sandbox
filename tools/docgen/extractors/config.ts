/**
 * docs/API.md's Configuration: per build (the default build's options, then the options only the network build
 * accepts, NETWORK_OPTIONS), a table that links each option to its subsection, and one subsection per option, a heading
 * (`Option \`name\``, anchor `#option-name`) with the type, default and modes as a list and the prose beneath. The option, its default and its modes come from CONFIG_SCHEMA; the type and the
 * prose from config-docs.ts, which cannot name an option the schema lacks or leave one out. The capability lists are
 * src/csp-directives.ts's, `html`'s bound is VIEW_RENDER_MAX_LENGTH's value, `links`' MAX_LINKS' and `watchdogTimeout`'s
 * minimum WATCHDOG_MIN_TIMEOUT_MS'.
 */
import { SAFE_CAPABILITIES, UNSAFE_CAPABILITIES } from '../../../src/csp-directives';
import { NETWORK_OPTIONS, CONFIG_SCHEMA, SANDBOX_MODES, type OptionName, type OptionRule } from '../../../src/lib/config-schema';
import { VIEW_RENDER_MAX_LENGTH } from '../../../src/lib/in-sandbox-view';
import { MAX_LINKS } from '../../../src/lib/links';
import { WATCHDOG_MIN_TIMEOUT_MS } from '../../../src/lib/watchdog';
import { signatureOf, type Item } from '../engine';
import { OPTION_WORDS } from './config-docs';
import { codeList, code, row, table, type Extractor } from './markdown';

const rules = CONFIG_SCHEMA as Record<OptionName, OptionRule>;
const documented = () => Object.keys(OPTION_WORDS) as (keyof typeof OPTION_WORDS)[];

/** The Modes cell: `all`, or the modes that read the option, in the order of SANDBOX_MODES. */
function modesCell(name: keyof typeof OPTION_WORDS): string {
    const words = OPTION_WORDS[name];
    const modes = rules[name].modes ?? [];
    const listed = modes.length === SANDBOX_MODES.length ? 'all' : SANDBOX_MODES.filter(mode => modes.includes(mode)).join(', ');
    return words.modes ?? `${listed}${words.modesNote ?? ''}`;
}

const expand = (text: string) => text
    .replace('{safeCapabilities}', codeList(SAFE_CAPABILITIES))
    .replace('{unsafeCapabilities}', codeList(UNSAFE_CAPABILITIES))
    .replace('{VIEW_RENDER_MAX_LENGTH}', String(VIEW_RENDER_MAX_LENGTH))
    .replace('{MAX_LINKS}', String(MAX_LINKS))
    .replace('{WATCHDOG_MIN_TIMEOUT_MS}', String(WATCHDOG_MIN_TIMEOUT_MS));

/** The anchor of an option's subsection: the slug of its heading. */
export const optionAnchor = (name: string): string => `option-${name.toLowerCase()}`;

const optionHeading = (name: string): string => `Option ${code(name)}`;

const isNetworkOption = (name: string): boolean => (NETWORK_OPTIONS as readonly string[]).includes(name);

/** A one-line row of a group's table, the option linking to its subsection. */
const summaryRow = (name: keyof typeof OPTION_WORDS): string =>
    row([`[${code(name)}](#${optionAnchor(name)})`, OPTION_WORDS[name].type, rules[name].documented ?? '', modesCell(name)]);

/** The subsection of one option: its heading, the short fields as a list, then what it does. */
function section(name: keyof typeof OPTION_WORDS): string {
    const fields = [
        `- **Type:** ${OPTION_WORDS[name].type}`,
        `- **Default:** ${rules[name].documented ?? ''}`,
        `- **Modes:** ${modesCell(name)}`,
    ];
    return [`#### ${optionHeading(name)}`, fields.join('\n'), expand(OPTION_WORDS[name].what)].join('\n\n');
}

/** One build's part: its heading, its table and the option subsections. */
function group(heading: string, intro: string, names: readonly (keyof typeof OPTION_WORDS)[]): string {
    const summary = table(['Option', 'Type', 'Default', 'Modes'], names.map(summaryRow));
    return [`### ${heading}`, intro, summary, ...names.map(section)].join('\n\n');
}

const configuration = (): string => {
    const names = documented();
    const defaultBuild = names.filter(name => !isNetworkOption(name));
    const networkBuild = names.filter(isNetworkOption);
    return [
        group('Options of both builds', 'The default build (sealed mode alone) and the build with the network modes accept these.', defaultBuild),
        group('Options only the build with the network modes accepts', 'The default build refuses a config that names one of these ([Builds](#builds)).', networkBuild),
    ].join('\n\n');
};

const items = (): Item[] => [
    ...documented().map(name => ({
        id: `option:${name}`,
        signature: signatureOf({ default: rules[name].documented, modes: rules[name].modes }),
        render: () => section(name),
    })),
    { id: 'options', signature: signatureOf(documented().map(name => [name, rules[name].documented, rules[name].modes])), render: () => '' },
    { id: 'capabilities', signature: signatureOf({ safe: SAFE_CAPABILITIES, unsafe: UNSAFE_CAPABILITIES }), render: () => '' },
];

export const config: Extractor = {
    items,
    regions: { configuration },
};
