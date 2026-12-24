# Working on web-sandbox

@agents.md
@CONTRIBUTING.md

## When stuck

When you hit a local minimum or get stuck (a failure that keeps coming back, a fix that only moves the symptom, a test
that passes or fails by timing), always deconstruct until you reach the root cause, then solve it by construction as
far up the ladder as it goes: make the wrong state impossible to build, then impossible to reach, before falling back to
a check, and to a documented limit only last. "Flake" is not a root cause.

## Checking for drift

Periodically make sure you are not drifting into a local minimum, and at the latest at every step boundary (a merged PR,
a CI failure, a finished review pass, a fix that needed a follow-up). The signs: a fix that moves a symptom, a follow-up
to a follow-up, a test changed to fit the code, the same class of problem coming back. When you see one, stop and apply
"When stuck" above.

## Host scroll and overlap findings

A new finding whose only effect is that the guest scrolls the host page, or that a tooltip or a native control of the
guest's draws over the host page, with no security implication besides, is documented, not fixed: a warning in
docs/API.md and the threat model's line (`OR-2026-12-12-scroll-overlap-default`, [docs/RULINGS.md](docs/RULINGS.md)). Do
not fix one on your own. Tell the owner each time, plainly, in this form:

> **Low, no data effect.** The guest can scroll your page when … (or: draws … over your page). I documented it as a
> warning in docs/API.md ("section"). Should it stay documented, or do you want it fixed?

## Before asking the owner for a decision

When something seems to need the owner's decision, first deconstruct it until you reach its root, then solve it by
construction (as above). Ask the owner only if a real decision is still needed after that: a choice the root and the
construction do not settle, such as a public name, a change to a documented promise, or reversing an earlier owner
decision. Whether to start a fix is always the owner's: the root and the construction become the options of
"Before starting a fix" below, not a licence to start.

## Before starting a fix

Ask the owner before starting any fix (`OR-2026-12-13-ask-before-fix`, [docs/RULINGS.md](docs/RULINGS.md)), whatever
found it and whatever its severity, a docs fix and a red CI included. Reproducing it, finding its root and drafting the
options come first and need no approval; a change to the repository does. Present, per finding:

- **Exploit steps**: what the guest (or the page, or the user) does, step by step, from the defaults or the opt-in it needs.
- **Impact and scope**: what leaks or is manipulated, the modes, builds and engines it reaches, whether at the defaults,
  what the user must do for it, and its rating. A leak also states its impact in absolute numbers
  (`OR-2026-12-18-impact-numbers`): its reach, the share of users exposed, as the chain of its conditions (platform,
  browser, setting, the user's act), each with its figure and source and an unmeasured one marked as an estimate; and its
  amount, what moves per act and whether it repeats.
- **The cost-to-fix trade-off**: each option (the fix by construction, a check, documenting it) with what it costs: what
  users or embedders lose, the code and tests it adds, its measured cost, and what stays a residual.
- **A recommendation**, then wait for the owner's answer.

Several findings go in one message; a fix the owner approved is not a licence for the next one.

## How to work

Delegate to sub-agents whose model matches the task: opus for security and correctness work (framed as defence),
sonnet for research, docs and mechanical changes. Each works in its own worktree, reset to the working branch first;
run agents in parallel only where they touch different files. Review every sub-agent's diff before merging, run the
gates on the merged result, and treat CI as the gate of the whole e2e suite.

Work in order of severity: security and data findings first. A remaining issue of lower severity (correctness with no
data effect, availability, compatibility, docs) goes to the backlog until the higher-severity ones are done, unless it
turns CI red, which no other work can pass. A doc that current work reads as its reference (the design docs, the ADRs,
docs/API.md, the registries' rows, reason texts, code comments, a pull request's description) is proposed to the owner (above) as soon as it is
found stale, ahead of lower-severity work: a review reads it as a claim. Docs that only add what is not yet written can
wait with the rest.
