/**
 * Research 34's table of the extension schemes: EXTENSION_SCHEMES (src/lib/document-url.ts), the schemes a host page of
 * an extension is refused the file beside it on, one row per scheme with the browsers that serve extension pages on it.
 */
import { EXTENSION_SCHEMES } from '../../../src/lib/document-url';
import { signatureOf } from '../engine';
import { code, row, table, type Extractor } from './markdown';

const extensionSchemes = () => {
    const rows: string[] = [];
    for (const [scheme, browsers] of Object.entries(EXTENSION_SCHEMES)) rows.push(row([code(scheme), browsers]));
    return table(['Scheme', 'Browsers'], rows);
};

export const documentUrl: Extractor = {
    items: () => [{ id: 'extension-schemes', signature: signatureOf(Object.entries(EXTENSION_SCHEMES)), render: extensionSchemes }],
    regions: { 'extension-schemes': extensionSchemes },
};
