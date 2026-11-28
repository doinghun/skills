---
name: orca-crew
description: 'Coordinate an Orca coding crew of supervised workers: Fable plans, Opus implements, GPT (Codex) reviews, and Sonnet captures before/after screenshots when the change is visible. Use when asked to run orca-crew or delegate a task through this crew workflow inside Orca.'
---

# Orca Crew

Run the requested task through separate Orca worker agents with shared files and explicit handoffs. The coordinator (this session) owns progress, verification, and PR preparation. Creating or editing this skill alone does not launch the crew.

In this file, `<skill-dir>` is the directory that contains this `SKILL.md`. The install path differs per tool and config directory, so never assume `~/.claude/skills`.

## Orca

The crew runs on Orca's orchestration commands (`orca orchestration worker-start`, `send`, `worker-read`, `worker-stop`). Before anything else:

1. Resolve the Orca executable: `ORCA_CLI_COMMAND` if set, otherwise `orca` (on Linux outside Orca's terminals, `orca-ide`; never bare `orca` there). If it cannot run, report the error and stop.
2. Load the version-matched guide once: `<orca> skills get orchestration` (and `<orca> skills get orca-cli` for worktrees and terminals). Where it differs from this skill, the guide wins.
3. Read [the Orca command reference](references/orca.md). It gives the commands for model resolution, readiness, starting roles, waking, and recovery. Everything in this file still applies.

If Orca's orchestration commands are not available, stop and say so. Do not replace the roles with internal subagents: they do not expose the requested providers.

## Roles

| Role        | Orca agent     | Model family                    | Effort  | Responsibility                                                          |
| ----------- | -------------- | ------------------------------- | ------- | ----------------------------------------------------------------------- |
| Coordinator | (this session) | (as started)                    | —       | Dispatch stages, verify handoffs, own the PR.                           |
| Planner     | `claude`       | Newest Fable                    | `xhigh` | Read the code and write an executable plan; no implementation.          |
| Implementer | `claude`       | Newest Opus (1M variant)        | `high`  | Implement, test, and resolve review findings.                           |
| Reviewer    | `codex`        | Newest GPT, top tier            | `xhigh` | Independently review the actual diff and verify fixes; no source edits. |
| Screenshots | `claude`       | Newest Sonnet                   | `low`   | Capture and inspect real before/after PNGs; no feature edits.           |

Do not hardcode model IDs or efforts. Resolve them with `<skill-dir>/scripts/resolve-models.mjs` as the reference says, and save the result in `state.json`. The script prints `{ "<role>": { "agent", "model", "effort" } }`. Claude roles get Claude Code's family aliases (`fable`, `opus[1m]`, `sonnet`), which always point at the newest model of the family. The reviewer gets the newest top-tier GPT from the Codex catalog; the script exits non-zero if none has the effort. It is the single source for these values; change a role's family or effort there. If it prints a warning about an unknown GPT tier, tell the user: that model was skipped.

Use the resolved values for every worker in the run, including retries. Follow explicit user overrides. If a family or requested model is unavailable (`<orca> agent installed --json` has no `claude` or `codex`, or a start refuses the model), report the blocker. Do not substitute another provider or model. Always pass `--model` and `--effort`. Use `max` or `ultra` only when the user requests them.

A role worker does its assigned work and reports back with `worker_done`. It must not start other workers or launch another crew.

## Workspace and context

- Use the current workspace (`--worktree current`) unless the user requests a new one. Never copy the feature diff into the coordinating workspace just to take screenshots.
- Read the repository's `AGENTS.md` or `CLAUDE.md` and applicable instructions. Keep production credentials and services untouched. Do not rename the branch unless asked.
- Record the target workspace (`<orca> worktree current --json`: its `id` and `path`), branch, and base commit before edits. The target is usually `origin/main`; record `git merge-base HEAD origin/main` as the screenshot baseline. Respect another base if the user asks for it.
- Store working handoffs and PNGs in the target workspace's `.context/crew/`. Confirm that directory is ignored with `git check-ignore`; if necessary, add `/.context/` to `.git/info/exclude`. These are working artifacts, not committed files.
- Put the task, acceptance criteria, scope exclusions, user decisions, base commit, and role boundaries in `.context/crew/brief.md`. Include the exact plan path in every later prompt. A new worker does not inherit chat history.
- Keep resumable state in `.context/crew/state.json`: task identity, workspace selector and path, branch, base commit, current stage, the Run ID, each role's Task ID and Dispatch ID, prompt paths, pending request IDs, and verified handoff paths. Update it at dispatch and completion. Record only coordination metadata, never credentials or raw transcripts. When you resume, reconcile it with `worker-list` and the files before you dispatch work. An old handoff or review verdict does not prove completion of the current task.
- Do not read old agent transcripts (`orca search`, `agent read` of sessions this run did not start) to recover context: they can contain pasted credentials or raw CI logs. Work from the repository and the current brief, and verify any historical claim against the code.

## Run the crew

Start one role per stage and **end your turn** after each start. Orca wakes you when the worker reports, asks, or stops. Never poll.

1. **Plan.** After the readiness checks in the reference, give the planner the brief and ask for `.context/crew/plan.md`: verified file paths, proposed behavior, existing helpers to reuse, meaningful tests and exact check commands, open decisions with recommended defaults, and a screenshot decision. The screenshot decision is either a capture plan (screens, states, and capture method for this platform) or "no visible change" with the reason. Follow defaults for routine choices; surface a decision only if it blocks the authorized work. The planner does not implement or publish.
2. **Capture before.** Skip this stage if the plan says "no visible change". Otherwise give the screenshot role the plan, baseline commit, screens, and states, and follow [the screenshot procedure](references/screenshots.md). Get and visually check the baseline PNGs before the UI changes.
3. **Implement.** Give the implementer the brief and plan. It owns feature edits and tests, follows the repository's testing rules, and reports exact commands, results, and deviations. Only one role writes source files at a time. It must not push, create a PR, merge, or upload screenshots.
4. **Capture after and review.** When the implementation is stable and screenshots are in scope, send the screenshot worker the matching after states and have it remove any temporary harness. Then give the reviewer the brief, plan, baseline, current diff, checks, and screenshot paths (if any). The reviewer checks the actual files and behavior, not the implementer's report: correctness, auth and tenant boundaries where relevant, regressions, test quality, scope, and whether the screenshots show the claimed result. Ask for findings with file/line, severity, and evidence, and a ready/not-ready verdict, written to `.context/crew/review.md`. GitHub review comments need an explicit request.
5. **Fix and re-review.** Send findings to the same implementer worker (`send --to dispatch:<id>`). Rerun affected checks, refresh screenshots when rendered behavior changes, and send the new diff to the same reviewer worker. A previous verdict does not cover later source changes. If the same blocker stays without progress, report it and the input you need. Do not keep starting workers.
6. **Prepare the PR.** The reviewer must have checked the final source, and the relevant checks must pass (or the pre-existing failures must be identified). If screenshots are in scope, the coordinator inspects the pair and uploads it with the `github-screenshot-upload` skill, and the PR has the screenshot table from [the screenshot procedure](references/screenshots.md) right after the Summary section. If the plan says "no visible change", state that in the PR body instead. If a capture or upload that is in scope fails, finish all other work and report that PR publication is blocked. Do not silently omit screenshots or invent visual evidence.

Create or update the PR when the user's task authorizes it; otherwise prepare the complete body locally. Do not ask for permission again when already authorized. Keep commits focused, exclude `.context` and all capture harness files, and use the target base (usually `gh pr create --base main`). Write the PR text to `.context/crew/pr-body.md` and pass `--body-file`. Never merge without explicit user confirmation. When the PR exists, link it to the workspace (`<orca> worktree set --worktree current --pr <number> --json`).

## Prompts and handoffs

Write complete prompts to `.context/crew/<role>-prompt.md` and pass them with `--spec-file` or `--body-file`, never inline: this keeps quoting and newlines intact. Each prompt states the role, task, target workspace path, handoff paths, allowed edits, validation, and required output, and ends with: report with `worker_done` naming the handoff file; ask the coordinator with `orca orchestration ask` instead of guessing on a blocking decision; do not start other workers. Tell roles to keep credentials and raw environment or CI logs out of replies and handoffs. Only the coordinator dispatches later stages.

Never rerun a `worker-start` or `send` on your own. If one fails, do only what the CLI prints, keep the prompt file unchanged, and reuse any request ID it names (`--retry-request <id>`). If another task already uses `.context/crew/`, use a separate task directory and update all prompt paths. If the user stops the crew, stop only the workers this run started (`worker-stop`), and confirm they stopped before another role writes source files.

Keep the workspace card current at each stage: `<orca> worktree set --worktree current --comment "crew: <stage>" --json`. A failed comment update is not an error.

## Final reply

Finish with a self-contained reply: outcome, PR or workspace link, actual role/model choices (the alias and, when a worker reported it, the concrete model) and deviations, exact verification commands and results, screenshot images or links (or "no visible change"), and any unresolved blocker. Do not leave the user with only "the implementer is working."
