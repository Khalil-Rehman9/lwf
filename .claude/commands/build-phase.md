---
description: Build one phase of the LWF Alex project (usage: /build-phase 1)
---
Build Phase $ARGUMENTS.
1. Read `.claude/SPEC.md` section 11 and `.claude/PROJECT_PLAN.md` for that phase.
2. List the tasks, then do them in plan order. Delegate to the agents in `.claude/agents/` where the plan names them.
3. Write tests as you go (unit for gates, import, booking; integration for webhooks with signed fixtures).
4. Finish by running typecheck, lint, tests, and walk the phase acceptance checklist. Report what passes and what is open.
