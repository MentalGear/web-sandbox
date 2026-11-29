import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ORIGIN } from './fixture';

/**
 * The e2e server on `https:`: a TLS proxy in front of it, with a certificate made per run for `localhost` and
 * `127.0.0.1`, so a host page and the served file can be opened on `https:` (a spec that uses it sets
 * `ignoreHTTPSErrors`). `origin` is `https://localhost:P`, the host page's; `offsite` is `https://127.0.0.1:P`, another
 * site, as OFFSITE_ORIGIN is to ORIGIN. Every request is forwarded unchanged to the e2e server, with its Host header
 * naming that server's port.
 */
export interface SecureHost {
    readonly origin: string;
    readonly offsite: string;
    close(): Promise<void>;
}

export async function openSecureHost(): Promise<SecureHost> {
    const dir = mkdtempSync(path.join(tmpdir(), 'secure-host-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem')], { stdio: 'ignore' });
    const tls = { key: readFileSync(path.join(dir, 'key.pem')), cert: readFileSync(path.join(dir, 'cert.pem')) };
    rmSync(dir, { recursive: true, force: true });
    const upstreamPort = new URL(ORIGIN).port;
    const server = https.createServer(tls, (req, res) => {
        const host = String(req.headers.host ?? 'localhost').replace(/:\d+$/, `:${upstreamPort}`);
        const upstream = http.request({ host: '127.0.0.1', port: upstreamPort, path: req.url, method: req.method, headers: { ...req.headers, host } }, (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => {
            res.writeHead(502);
            res.end();
        });
        req.pipe(upstream);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    return {
        origin: `https://localhost:${port}`,
        offsite: `https://127.0.0.1:${port}`,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    };
}
