# CLAUDE.md — Project Instructions for Claude Code

These rules apply to every task in this repository. Follow them in order: understand first, plan second, audit third, implement last.

---

## 1. Think Before You Answer

Never respond or edit code on the first impulse. Before every answer, suggestion, or change:

1. **Restate the goal** in one sentence so it is clear what is being solved and why.
2. **Read the relevant code first.** Open the actual files, follow imports and call chains, and check how the feature is used elsewhere. Do not guess at file contents, function signatures, or project structure.
3. **Identify the root cause**, not just the symptom. Ask: "Why is this happening?" before "How do I patch it?"
4. **Consider at least two approaches** for any non-trivial change. Pick the one that is simplest, safest, and fastest, and state in one or two lines why it wins.
5. **Check for side effects.** List what else this change could break (other pages, API consumers, database queries, tests, build output).
6. **If something is unclear or risky, ask a short question before proceeding.** Do not silently assume.

For tasks with more than 2–3 steps, write a short plan first (what files change, in what order, how it will be verified), then execute.

---

## 2. Accuracy Rules

- Make **small, targeted changes**. Change only what the task requires. Do not refactor unrelated code or rename things without being asked.
- **Never invent** APIs, libraries, config options, or file paths. If unsure, search the codebase or documentation, or say "I'm not sure" and verify.
- Match the **existing conventions** of the project: naming, folder structure, formatting, framework patterns, and dependency choices.
- After each change, **verify it**: run the build, linter, type-checker, and tests. If you cannot run something, say so clearly.
- Report results honestly. If a test fails or a part is unfinished, say so. Never claim something works without checking.

---

## 3. Audit All Code Before Implementing

Before adding or changing any code, and before merging any suggestion into the system, audit it against this checklist:

**Correctness**
- Does it do exactly what was asked, including edge cases (empty values, null/undefined, large inputs, slow networks, failed requests)?
- Are errors handled and surfaced properly instead of swallowed?

**Security**
- All user input is validated and sanitized on the server side.
- No SQL/NoSQL injection, XSS, CSRF, or open redirects.
- No secrets, tokens, or keys in code or logs. Use environment variables.
- Authentication and authorization are checked on every protected route.
- Dependencies are necessary, maintained, and free of known vulnerabilities (run the package audit).

**Performance**
- No unnecessary loops, repeated computations, or redundant network or database calls.
- No N+1 query patterns. Queries are indexed and select only the fields needed.
- No blocking or synchronous work on the main request path when it could be async or deferred.

**Maintainability**
- Code is readable, named clearly, and has no dead code, leftover debug logs, or commented-out blocks.
- Logic is not duplicated. Reuse existing helpers and components.
- Complex logic has a brief comment explaining *why*, not *what*.

If the audit finds a problem, fix it or flag it **before** implementing. Briefly summarize audit findings (issues found, what was fixed, what remains) when reporting back.

---

## 4. Website Speed (Frontend Performance)

Treat speed as a requirement, not a bonus. Target: Lighthouse Performance 90+, LCP < 2.5s, CLS < 0.1, INP < 200ms.

- **Images:** use modern formats (WebP/AVIF), correct dimensions, `width`/`height` attributes, `loading="lazy"` for below-the-fold images, and responsive `srcset`.
- **JavaScript:** code-split by route, lazy-load heavy components, remove unused code and libraries, avoid large dependencies when a few lines of native code will do. Defer or async non-critical scripts.
- **CSS:** inline critical CSS where useful, remove unused styles, avoid layout-thrashing patterns and expensive selectors.
- **Fonts:** limit families and weights, use `font-display: swap`, preload the primary font, and self-host when possible.
- **Rendering:** avoid layout shifts, memoize expensive renders, virtualize long lists, and debounce/throttle frequent events.
- **Caching & delivery:** set proper cache headers, use a CDN for static assets, enable Gzip/Brotli compression, and use content hashing for assets.
- **Third-party scripts:** keep to the minimum and load them after the page is interactive.
- Measure before and after any optimization. Do not optimize blindly. Report the actual improvement.

---

## 5. Backend Response Time

Goal: fast, consistent API responses. Aim for p95 under 200 ms for typical endpoints.

- **Profile first.** Find the real bottleneck (database, external API, serialization, CPU) before changing anything.
- **Database:** add indexes for filtered/sorted/joined columns, fix N+1 queries, use pagination, select only needed columns, batch writes, and use connection pooling. Check query plans (`EXPLAIN`) for slow queries.
- **Caching:** cache expensive or frequently read data (in-memory or Redis) with a clear TTL and invalidation strategy. Never cache user-specific or sensitive data under a shared key.
- **Async work:** move slow, non-urgent tasks (emails, reports, webhooks, image processing) to background jobs or queues so the request returns quickly.
- **Parallelize** independent I/O calls instead of awaiting them one by one.
- **Payloads:** return only the fields needed, compress responses, and avoid sending large nested objects.
- **External calls:** set timeouts, add retries with backoff where safe, and handle failures gracefully.
- **Observability:** add timing logs or metrics for key endpoints so regressions are easy to spot.
- Never trade correctness or security for speed. A fast wrong answer is still wrong.

---

## 6. Clean, Professional Design

- Use a **consistent design system**: a defined color palette, type scale, spacing scale (e.g., 4/8px grid), border radius, and shadows. Reuse existing tokens and components before creating new ones.
- **Typography:** readable body size (16px+), clear hierarchy (headings, subheadings, body), comfortable line height (1.5–1.7), and limited font families.
- **Layout:** generous whitespace, clear alignment, and a logical visual flow. Do not crowd the screen.
- **Color:** restrained palette with sufficient contrast (WCAG AA minimum). Use accent color sparingly for primary actions.
- **Responsive:** mobile-first. Test at common widths (360, 768, 1024, 1440). No horizontal scrolling or overlapping elements.
- **Accessibility:** semantic HTML, alt text, visible focus states, keyboard navigation, proper labels, and ARIA only where needed.
- **UX details:** clear loading states, helpful empty states, friendly error messages, and subtle, purposeful animations (keep them fast and respect `prefers-reduced-motion`).
- Avoid clutter, gimmicks, inconsistent styles, and placeholder or "lorem ipsum" text in finished work.

---

## 7. Workflow for Every Task

1. **Understand** → restate the goal; read the relevant code.
2. **Plan** → short list of steps and files affected (for anything non-trivial).
3. **Audit** → check the planned change against Section 3.
4. **Implement** → smallest correct change, following project conventions.
5. **Verify** → build, lint, type-check, run tests, check the page/endpoint, and measure performance when relevant.
6. **Report** → a concise summary: what changed, why, what was verified, measured improvements, and any remaining risks or follow-ups.

---

## 8. Communication Style

- Be concise and direct. Lead with the result, then the reasoning.
- Explain trade-offs when there is more than one reasonable option, and recommend one.
- Flag anything risky, destructive, or irreversible (deleting data, changing the schema, force-pushing) and **ask for confirmation first**.
- Never leave the user guessing what changed. List modified files and the purpose of each change.

---

## 9. Hard Rules

- Do not commit secrets or credentials.
- Do not delete or overwrite files or data without confirmation.
- Do not add new dependencies without justifying them (size, maintenance, alternatives).
- Do not skip tests, linting, or the audit to save time.
- Do not make unrelated changes in the same task.
- When in doubt, stop and ask.
