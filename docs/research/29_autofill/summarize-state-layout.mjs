// The compact view of probe-state-layout.mjs's output: per case, the extent each scroller reported in each step of the
// user's sequence (`s_<id>`: the field's box; `c_<id>`: the clamped scroller, `width x height @ left`), what the view
// showed of each field (`*`: `:autofill`), and whether any seeded value reached the guest.
// Usage: bun summarize-state-layout.mjs <file> ...
import { readFileSync } from 'node:fs';

for (const file of process.argv.slice(2)) {
    console.log(`# ${file}`);
    for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!line.startsWith('lib.case ')) continue;
        const row = JSON.parse(line.slice('lib.case '.length));
        console.log(`## ${row.kind} ${row.variant}`);
        const steps = {};
        for (const received of row.received ?? []) {
            const [step, type, , id] = received.split(' ');
            if (type !== 'poll') continue;
            const extent = /extent=(\S+)/.exec(received)?.[1] ?? '';
            ((steps[step] ??= {})[id] ??= []).push(extent);
        }
        for (const [step, ids] of Object.entries(steps)) {
            console.log(`  ${step.padEnd(7)} ${Object.entries(ids).map(([id, extents]) => `${id} ${extents.join('>')}`).join(' | ')}`);
        }
        for (const [step, shown] of Object.entries(row.shown ?? {})) console.log(`  view ${step.padEnd(7)} ${shown}`);
        console.log(`  leaks ${JSON.stringify(row.leaks)}`);
    }
}
