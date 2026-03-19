# Claude Code — Developer Guide

A reference guide for using Claude Code effectively in your development workflow.

---

## 1. Integrating Claude Code into Your Workflow

### Setup for Success

- Run `/init` in your project to generate `CLAUDE.md` — this is Claude's persistent context for your repo
- Keep `CLAUDE.md` concise: only include rules that would cause mistakes if removed
- Use `Shift+Tab` to cycle between permission modes:
  - **Default** — asks before file edits and commands
  - **Auto-accept edits** — edits files freely, still asks for commands
  - **Plan mode** — read-only analysis only, you approve before execution
- Allowlist safe commands (e.g. `npm test`, `git status`) so Claude doesn't interrupt you for them

### Core Mental Model

Claude operates in a loop: **gather context → take action → verify**. You're part of that loop. Interrupt with `Esc` anytime to redirect.

---

## 2. Debugging, Refactoring, and Optimization

### Debugging

Give Claude a symptom, a place to look, and something to verify against:

```
Users see timeout errors during checkout. Check src/payments/.
Write a failing test that reproduces it, fix it, then run the full test suite.
```

### Refactoring

Use **plan mode** (`Shift+Tab` twice) for anything spanning multiple files:
1. Claude analyzes read-only and produces a plan
2. You review and refine through conversation
3. Switch back to normal mode to implement

### Optimization

Always include measurable criteria:

```
The current function processes 10,000 items in 2 seconds.
Goal: under 500ms. Include a benchmark before and after.
```

---

## 3. System Design, Documentation, and Code Reviews

### Code Reviews — Writer/Reviewer Pattern

1. **Session 1:** Implement the feature
2. **Session 2 (fresh context):** Review Session 1's output for edge cases, security, consistency
3. **Session 1:** Address feedback

A fresh session won't be biased toward code it just wrote — this is genuinely useful.

### Documentation

Reference existing style explicitly:

```
Add JSDoc comments to all public functions in src/services/.
Follow the pattern already used in eventService.js.
```

### System Design

For architectural decisions, use plan mode and let Claude explore first:

```
In plan mode, design a scalable caching layer for our user service.
Consider consistency guarantees, cache invalidation, and scale to millions of users.
```

---

## 4. Writing Better Prompts

### Before vs. After

| Instead of... | Try... |
|---|---|
| "Fix the login bug" | "Login fails after session timeout. Check `src/auth/`. Write a failing test, fix it, run the suite." |
| "Add tests for auth" | "Write tests for `login.ts` covering the token-expired edge case. No mocks — use real fixtures." |
| "Add a calendar widget" | "Look at `HotDogWidget.php` as a pattern. Build a calendar widget that lets users pick month/year." |

### Key Rules

- **Reference files with `@`**: `@src/auth/session.js` pulls the file into context
- **Give verification criteria** — tests, screenshots, expected output
- **Scope investigations**: "Look in `src/auth/` for session handling" — not "investigate the entire auth system"
- **Delegate, don't dictate**: give context and direction, trust Claude to figure out the details

---

## 5. Common Beginner Mistakes

| Mistake | Fix |
|---|---|
| Correcting the same issue 3+ times | Run `/clear` and rewrite the prompt incorporating what you learned |
| Bloated `CLAUDE.md` | Ruthlessly prune — if removing a line wouldn't cause mistakes, delete it |
| Vague prompts | Be specific upfront; specific prompts succeed on the 1st attempt, vague ones on the 3rd |
| Trusting output without verification | Always provide something Claude can verify against (tests, lint, screenshots) |
| Not using `/clear` between unrelated tasks | Context pollution is the #1 performance killer |
| Using plan mode for small changes | Plan mode is overhead — use it when uncertainty is high or changes span many files |

---

## 6. Advanced Use Cases

### Non-interactive / CI Mode

```bash
# One-shot analysis
claude -p "Check changed files vs main for issues" --output-format json

# Pipe data to Claude
cat error.log | claude -p "Analyze this error"
```

### Parallel Work with Worktrees

Two isolated Claude sessions, two branches, no conflicts:

```bash
claude --worktree feature-oauth
claude --worktree bugfix-payment
```

### Subagents for Investigation

Keeps exploration out of your main context:

```
Use a subagent to investigate how session refresh works across the codebase.
Report back a summary.
```

### Hooks for Automatic Enforcement

Configure a `PostToolUse` hook in settings.json to automatically lint every JS file Claude edits:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Write.*\\.js$",
        "hooks": [{ "type": "command", "command": "npm run lint -- {{filePath}}" }]
      }
    ]
  }
}
```

### Recurring Tasks

```bash
/loop 5m "npm test"              # Run every 5 minutes
/loop "0 2 * * *" "npm run ci"  # Run daily at 2 AM
```

---

## 7. Beginner Step-by-Step Workflow

### Week 1 — Learn the Basics

1. `claude` → `/init` → review and trim `CLAUDE.md`
2. Practice the bug-fix loop: run tests → read error → fix → verify
3. Use plan mode for your first multi-file refactor
4. Run `/clear` between unrelated tasks

### Week 2 — Build Habits

- Always give Claude something to verify against
- Use `@filename` to reference specific files in prompts
- Use `Esc` to stop and redirect when Claude goes off-track
- Use `/compact` to summarize long sessions instead of starting over

### Ongoing

- Invest in your `CLAUDE.md` — it pays dividends across every session
- Use `/cost` to monitor token usage
- Use the Writer/Reviewer pattern for any important feature

---

## Quick Reference: Key Commands

| Command | Purpose |
|---|---|
| `/init` | Initialize `CLAUDE.md` from your codebase |
| `/clear` | Reset context between unrelated tasks |
| `/compact` | Summarize a long conversation to free context |
| `/cost` | Check token usage for the session |
| `/permissions` | Configure command allowlists |
| `Shift+Tab` | Cycle permission modes |
| `Esc` | Stop Claude mid-action |
| `Esc + Esc` | Open rewind menu |
| `@file.js` | Reference a file in your prompt |
| `claude --continue` | Resume most recent session |
| `claude --resume` | Pick from recent sessions |
| `claude -p "..."` | Non-interactive, one-shot mode |
| `claude --worktree name` | Work in an isolated git worktree |

---

## Key Takeaways

1. **Context is your constraint** — everything in best practices flows from managing your finite context window
2. **Verify your work** — tests, screenshots, or explicit criteria let Claude check itself
3. **Be specific upfront** — vague prompts require more corrections; specific prompts often work first try
4. **Explore before implementing** — use plan mode to separate research from coding
5. **Manage context aggressively** — `/clear` between tasks, subagents for investigation
6. **Invest in `CLAUDE.md` early** — it pays across every session
7. **Think of Claude as a colleague** — give context and direction, verify the output
