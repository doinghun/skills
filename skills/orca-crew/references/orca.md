# Orca commands

The roles, the brief, the six stages in "Run the crew", the screenshot procedure, and the PR rules in `SKILL.md` apply. This file gives the Orca commands for them. `<orca>` is the executable resolved in `SKILL.md`; type it in place. `<skill-dir>` is the directory that contains `SKILL.md`. Paths are relative to the target workspace root.

The `orchestration` guide you loaded with `<orca> skills get orchestration` is the contract. If its flags or rules differ from this file, follow the guide.

## Map from the Conductor crew

| Step                       | Orca command                                                               |
| -------------------------- | -------------------------------------------------------------------------- |
| Own workspace              | `worktree current --json`                                                  |
| Agents on this host        | `agent installed --json`                                                   |
| Model catalog              | `codex debug models` (GPT) + Claude Code family aliases                    |
| Start a role               | `orchestration worker-start --spec-file ...`                               |
| Follow-up to the same role | `orchestration send --to dispatch:<id> --type dispatch --body-file ...`    |
| Wait for a role            | end your turn; Orca wakes you                                              |
| Read a role's output       | `orchestration worker-read --dispatch <id>`, then the handoff file         |
| Answer a role's question   | `orchestration reply --id <message_id> --body-file ...`                    |
| Stop a role                | `orchestration worker-stop --dispatch <id>`                                |
| Resume                     | `orchestration run-current`, `run-use --id`, `worker-list --run <id>`, `inbox`  |
| New isolated workspace     | `worker-start --worktree new-child --name <name>`                          |
| Dev server port            | `ports --json`                                                             |

## Preflight

1. `<orca> status --json`: the runtime must be reachable. On `runtime_unavailable`, wait a few seconds and retry; never run `<orca> open` to retry.
2. `<orca> agent installed --json` must list `claude` and `codex`. A missing agent is a blocker.
3. `<orca> worktree current --json`: save the workspace `id`, `path`, and branch in `state.json`.
4. `<orca> orchestration run-current --json`: if this session already coordinates a Run for this task, reuse it (see Resume). Otherwise the first `worker-start --spec-file` creates and binds a Run; save its ID from the receipt.

Put `--environment local` on every `worker-start`, `task-list`, and `worker-list` so they reach this machine's Orca whatever `ORCA_ENVIRONMENT` selects. Use a paired server (`--on <server>`) only when the user names one, after reading `references/placement-and-remote.md` from the orchestration guide.

## Resolve models

```bash
codex debug models | node <skill-dir>/scripts/resolve-models.mjs
```

Save the output in `state.json`. A non-zero exit is a blocker to report, not a reason to pick another model. If `codex debug models` is unavailable in the installed Codex, report it; do not guess a GPT ID.

Claude roles resolve to `fable`, `opus[1m]`, and `sonnet`. Orca passes these to `claude --model` unchanged and Claude Code maps them to the newest model of the family. If `worker-start` refuses one before starting anything, report the refusal; the only allowed fallback is `opus[1m]` to `opus` when the refusal says the 1M variant is not offered, recorded as a deviation.

## Readiness

Orca runs the repository's setup hooks when it creates a workspace; an existing workspace does not rerun them. Before planning, do read-only checks only:

- Dependencies and generated outputs are present and fresh for the task.
- Env files exist. Do not print them. They must point at local data; never fetch or reuse production credentials.
- Local services the task needs are reachable. Derive endpoints from the development configuration; find a running dev server's port with `<orca> ports --json`, not `lsof`.
- All workspaces on the machine share local services such as the database. Only one role runs a dev server in a workspace at a time, and a role must not reset or migrate shared local data unless the task requires it.

Report a missing prerequisite. Do not install, migrate, or invent a bootstrap silently. Record the evidence in `state.json` or the planning handoff.

## Start a role

1. Write the complete prompt to `.context/crew/<role>-prompt.md` (see "Prompts and handoffs" in `SKILL.md`).
2. Start the worker in the shared workspace with the resolved values:

```text
<orca> orchestration worker-start --environment local \
  --spec-file .context/crew/planner-prompt.md --task-title "Crew planner" \
  --worktree current --agent <planner.agent> --model <planner.model> --effort <planner.effort> \
  --json
```

Use task titles `Crew planner`, `Crew screenshots`, `Crew implementer`, and `Crew reviewer`. Add `--keep-open` for the screenshots, implementer, and reviewer roles: they get follow-ups later, and the user can watch and talk to them.

3. Save the receipt's Run ID, Task ID, Dispatch ID, and any request ID in `state.json`. If the receipt has `next`, follow it.
4. **End your turn.** Start one role per stage, not all four at once.

If `worker-start` fails, do not rerun it. Read `failedStage`, load `<orca> skills get orchestration --reference references/recovery-and-cleanup.md`, and follow it. A lost reply is retried with the exact same command plus `--retry-request <id>`, never as a fresh start.

## Follow-ups to the same role

Review findings to the implementer, after-captures to the screenshot role, and the new diff to the reviewer all go to the existing worker:

```text
<orca> orchestration send --to dispatch:<dispatch_id> --type dispatch \
  --subject "Crew: fix review findings" --body-file .context/crew/implementer-fix-1.md --json
```

Write a new body file for each new instruction. A working worker gets it when its current turn ends; a finished or closed one gets it as a follow-up Task and reports with `worker_done` again. Save the receipt in `state.json`, then end your turn.

## When Orca wakes you

- **`worker_done`:** run `<orca> orchestration worker-read --dispatch <id> --json` for the summary, then read the handoff file the role wrote (`plan.md`, `review.md`, screenshot paths) and check the acceptance criteria. The report is a pointer: a done Task or an existing file does not prove the latest instruction was carried out. Verify the content against the current instruction. A reported failure stays a failure; never mark it completed.
- **`question`:** answer with `<orca> orchestration reply --id <message_id> --body-file <file> --json` when the answer follows from the brief, the plan defaults, or the user's instructions. Otherwise ask the user and relay their answer. Do not decide for the user.
- **`escalation` with `stopReason`:** follow the orchestration guide. For `lost`, inspect `worker-show` first; `unverifiable` liveness does not authorize retrying. For `exited`, retry on the same Task with `--retry-of` or report it.
- **A permission prompt** the worker cannot pass: tell the user and name the worker. Do not answer it for them.

## Resume, cancel, cleanup

- **Resume.** Read `state.json`, then `<orca> orchestration run-use --id <run_id>` if this session is not bound to it, and `<orca> orchestration worker-list --environment local --run <run_id> --json` for each worker's state and `next`. `<orca> orchestration inbox --terminal run:<run_id> --limit 50` shows mail already handled. Continue with the recorded workers when the task, branch, and handoffs still match. Do not replay completed stages.
- **Cancel.** If the user stops the crew, run `<orca> orchestration worker-stop --dispatch <id> --json` for this run's unsettled workers only. Claim a stop only on a confirmed stopped result; on `stop_unknown`, check `worker-show` and report it. Confirm the implementer is stopped before another role writes source files.
- **Other agents.** Do not message, stop, or read agents this run did not start.
- **Cleanup.** Kept-open workers stay open for the user as the record of the run. Do not release them or run `orchestration reset` unless the user asks.

## New workspace

Use the current workspace unless the user asks for a new one or the work needs its own checkout and branch. Then start the planner with `--worktree new-child --name <short-name>` instead of `current` (it nests under this workspace and runs repo setup). Its receipt names the new workspace: save its selector and path, write later prompts and handoffs under `<path>/.context/crew/`, and start the later roles with `--worktree <that selector>`. The new checkout has no `.context/crew/` yet, so put the brief and readiness checks inline in the planner's spec file.

## State file additions

In `.context/crew/state.json`, in addition to the fields in `SKILL.md`: `transport: "orca"`, the Orca executable, the Run ID, and for each role its Task ID, Dispatch ID, pending request ID, and prompt path.
