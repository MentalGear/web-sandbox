/** docs/API.md's lists of the pseudo-classes and pseudo-elements a guest's CSS may name, from the view's allowlists. */
import { VIEW_FIELD_CONTENT_STYLES, VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS } from '../../../src/lib/in-sandbox-view';
import { signatureOf } from '../engine';
import { codeList, type Extractor } from './markdown';

const classes = () => VIEW_SELECTOR_PSEUDO_CLASSES.map(name => `:${name}`);
const elements = () => VIEW_SELECTOR_PSEUDO_ELEMENTS.map(name => `::${name}`);

export const styleAdmission: Extractor = {
    items: () => [
        // the names a selector of the guest's CSS may carry, and the two the grant `allowFieldContentStyles` adds
        { id: 'style-admission', signature: signatureOf([VIEW_SELECTOR_PSEUDO_CLASSES, VIEW_SELECTOR_PSEUDO_ELEMENTS, VIEW_FIELD_CONTENT_STYLES]), render: () => '' },
    ],
    regions: {
        'style-admission': () => [
            `- **Pseudo-classes** (a functional one by its name alone: \`:not\`, \`:nth-child\`): ${codeList(classes())}.`,
            `- **Pseudo-elements**: ${codeList(elements())}.`,
        ].join('\n'),
    },
};
