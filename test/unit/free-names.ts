import { SyntaxKind, tokenize, type Token } from '../../scripts/js-tokens';

/**
 * The scope-check scan (src/lib/realms.ts, BEFORE_SCOPE_CHECK): what a text names that is bound by none of its own
 * declarations, and every property it reads of its outermost function's parameters, as "line: what: snippet" strings.
 *
 * The scopes are read from the tokens (scripts/js-tokens.ts), for the forms the stringified code is written in: a
 * `const`, `let` or `var` of one name is bound in its innermost block (a `var` too, which binds wider: the scan is
 * stricter there, never looser), a `for (let …)` in the loop, a function's parameters and its own name in the function,
 * an arrow's parameters in its block, a `catch` binding in its block. A form it does not model (destructuring, a class,
 * an arrow whose body is an expression, a parameter that is not a plain name, a template substitution, `with`) is a
 * finding of its own: the scan fails closed, so a name it cannot place is never taken as bound.
 */
export function freeNames(text: string): string[] {
    const tokens = tokenize(text);
    const found: string[] = [];
    const at = (i: number, what: string) => {
        const line = text.slice(0, tokens[i]!.start).split('\n').length;
        const snippet = text.slice(tokens[Math.max(0, i - 3)]!.start, tokens[Math.min(tokens.length - 1, i + 3)]!.end).replace(/\s+/g, ' ');
        found.push(`${line}: ${what}: ${snippet}`);
    };
    const pairs = matchingBrackets(tokens);
    const bindings: Binding[] = [];
    const declared = new Set<number>();
    const bind = (index: number, from: number, to: number) => {
        bindings.push({ name: tokens[index]!.text, from, to });
        declared.add(index);
    };
    let outerParameters: Set<string> | null = null;
    for (let i = 0; i < tokens.length; i++) {
        const kind = tokens[i]!.kind;
        if (kind === SyntaxKind.TemplateHead) at(i, 'a template substitution (not modelled)');
        if (kind === SyntaxKind.ClassKeyword) at(i, 'a class (not modelled)');
        if (kind === SyntaxKind.WithKeyword) at(i, 'with');
        if (kind === SyntaxKind.FunctionKeyword) {
            const parameters = functionScope(tokens, pairs, i, bind, at);
            if (outerParameters === null) outerParameters = parameters;
        }
        if (kind === SyntaxKind.EqualsGreaterThanToken) arrowScope(tokens, pairs, i, bind, at);
        if (kind === SyntaxKind.CatchKeyword) catchScope(tokens, pairs, i, bind, at);
        if (kind === SyntaxKind.ConstKeyword || kind === SyntaxKind.LetKeyword || kind === SyntaxKind.VarKeyword) declarationScope(tokens, pairs, i, bind, at);
    }
    const parameters = outerParameters ?? new Set<string>();
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i]!;
        if (!isName(token) || declared.has(i) || isPropertyName(tokens, i)) continue;
        const next = tokens[i + 1]?.kind;
        const read = next === SyntaxKind.DotToken || next === SyntaxKind.QuestionDotToken || next === SyntaxKind.OpenBracketToken;
        if (read && parameters.has(token.text)) at(i, `a property of the parameter ${token.text}`);
        if (!isBound(bindings, token.text, i)) at(i, `the free name ${token.text}`);
    }
    return found;
}

interface Binding {
    readonly name: string;
    /** The token range it is bound in, both ends included. */
    readonly from: number;
    readonly to: number;
}

type Bind = (index: number, from: number, to: number) => void;
type Report = (index: number, what: string) => void;

// The words that never name a binding: the reserved words and the literals. Every other word is a name, whatever kind
// TypeScript's scanner gives it (it reads `undefined`, `global` or `async` as keywords of its own).
const RESERVED = new Set([
    'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export',
    'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super',
    'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while', 'with', 'let',
]);

/** A token that names a binding: an identifier, or a word TypeScript reads as a keyword that JavaScript does not reserve. */
function isName(token: Token): boolean {
    if (token.kind === SyntaxKind.Identifier) return true;
    return /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(token.text) && !RESERVED.has(token.text);
}

const OPENERS = new Set([SyntaxKind.OpenParenToken, SyntaxKind.OpenBracketToken, SyntaxKind.OpenBraceToken]);
const CLOSERS = new Set([SyntaxKind.CloseParenToken, SyntaxKind.CloseBracketToken, SyntaxKind.CloseBraceToken]);

/** Each bracket's partner, by token index, both ways. */
function matchingBrackets(tokens: Token[]): Map<number, number> {
    const pairs = new Map<number, number>();
    const open: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const kind = tokens[i]!.kind;
        if (OPENERS.has(kind)) open.push(i);
        if (!CLOSERS.has(kind)) continue;
        const opener = open.pop();
        if (opener === undefined) throw new Error(`an unmatched ${tokens[i]!.text} at token ${i}`);
        pairs.set(opener, i);
        pairs.set(i, opener);
    }
    if (open.length > 0) throw new Error(`${open.length} unclosed brackets`);
    return pairs;
}

/** The innermost bracket open at `index`: its token index, or -1. */
function enclosing(tokens: Token[], pairs: Map<number, number>, index: number): number {
    for (let i = index - 1; i >= 0; i--) {
        if (!OPENERS.has(tokens[i]!.kind)) continue;
        if (pairs.get(i)! > index) return i;
    }
    return -1;
}

/** The plain names of a parameter list, or null when it holds anything else. */
function plainNames(tokens: Token[], from: number, to: number): number[] | null {
    const names: number[] = [];
    for (let i = from; i <= to; i++) {
        const kind = tokens[i]!.kind;
        if (kind === SyntaxKind.Identifier) names.push(i);
        else if (kind !== SyntaxKind.CommaToken) return null;
    }
    return names;
}

/** A function's own name and its parameters, bound in its parameter list and body; answers the parameters' names. */
function functionScope(tokens: Token[], pairs: Map<number, number>, keyword: number, bind: Bind, at: Report): Set<string> {
    const named = tokens[keyword + 1]?.kind === SyntaxKind.Identifier;
    const open = named ? keyword + 2 : keyword + 1;
    const close = pairs.get(open);
    if (tokens[open]?.kind !== SyntaxKind.OpenParenToken || close === undefined || tokens[close + 1]?.kind !== SyntaxKind.OpenBraceToken) {
        at(keyword, 'a function form (not modelled)');
        return new Set();
    }
    const end = pairs.get(close + 1)!;
    if (named) bind(keyword + 1, open, end);
    const names = plainNames(tokens, open + 1, close - 1);
    if (names === null) {
        at(open, 'a parameter that is not a plain name (not modelled)');
        return new Set();
    }
    const parameters = new Set<string>();
    for (const index of names) {
        bind(index, open, end);
        parameters.add(tokens[index]!.text);
    }
    return parameters;
}

/** An arrow's parameters, bound in its block. */
function arrowScope(tokens: Token[], pairs: Map<number, number>, arrow: number, bind: Bind, at: Report) {
    const body = arrow + 1;
    if (tokens[body]?.kind !== SyntaxKind.OpenBraceToken) {
        at(arrow, 'an arrow whose body is an expression (not modelled)');
        return;
    }
    const end = pairs.get(body)!;
    const last = arrow - 1;
    if (tokens[last]?.kind === SyntaxKind.Identifier) {
        bind(last, last, end);
        return;
    }
    const open = pairs.get(last);
    const names = tokens[last]?.kind === SyntaxKind.CloseParenToken && open !== undefined ? plainNames(tokens, open + 1, last - 1) : null;
    if (names === null) {
        at(arrow, 'a parameter that is not a plain name (not modelled)');
        return;
    }
    for (const index of names) bind(index, open!, end);
}

/** A catch clause's binding, bound in its block. */
function catchScope(tokens: Token[], pairs: Map<number, number>, keyword: number, bind: Bind, at: Report) {
    if (tokens[keyword + 1]?.kind === SyntaxKind.OpenBraceToken) return; // no binding
    const named = tokens[keyword + 1]?.kind === SyntaxKind.OpenParenToken && tokens[keyword + 2]?.kind === SyntaxKind.Identifier
        && tokens[keyword + 3]?.kind === SyntaxKind.CloseParenToken && tokens[keyword + 4]?.kind === SyntaxKind.OpenBraceToken;
    if (!named) {
        at(keyword, 'a catch binding that is not a plain name (not modelled)');
        return;
    }
    bind(keyword + 2, keyword + 4, pairs.get(keyword + 4)!);
}

/** A `const`, `let` or `var` of one plain name, bound in its innermost block, or in its loop for a `for (…)` head's. */
function declarationScope(tokens: Token[], pairs: Map<number, number>, keyword: number, bind: Bind, at: Report) {
    const name = keyword + 1;
    if (tokens[name]?.kind !== SyntaxKind.Identifier) {
        at(keyword, 'a destructuring declaration (not modelled)');
        return;
    }
    const opener = enclosing(tokens, pairs, keyword);
    if (opener === -1) {
        bind(name, 0, tokens.length - 1);
        return;
    }
    if (tokens[opener]!.kind === SyntaxKind.OpenBraceToken) {
        bind(name, opener, pairs.get(opener)!);
        return;
    }
    const head = pairs.get(opener)!;
    const loop = tokens[opener]!.kind === SyntaxKind.OpenParenToken && tokens[opener - 1]?.kind === SyntaxKind.ForKeyword;
    if (!loop || tokens[head + 1]?.kind !== SyntaxKind.OpenBraceToken) {
        at(keyword, 'a declaration outside a block or a loop head with a block (not modelled)');
        return;
    }
    bind(name, opener, pairs.get(head + 1)!);
}

/** A name after `.` or `?.`, or an object literal's key (a name before `:` that starts an entry). */
function isPropertyName(tokens: Token[], index: number): boolean {
    const before = tokens[index - 1]?.kind;
    if (before === SyntaxKind.DotToken || before === SyntaxKind.QuestionDotToken) return true;
    const entry = before === SyntaxKind.OpenBraceToken || before === SyntaxKind.CommaToken;
    return entry && tokens[index + 1]?.kind === SyntaxKind.ColonToken;
}

function isBound(bindings: Binding[], name: string, index: number): boolean {
    for (const binding of bindings) {
        if (binding.name === name && binding.from <= index && index <= binding.to) return true;
    }
    return false;
}
