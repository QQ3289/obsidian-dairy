# AI Diary Mentor — Obsidian Plugin

## Project Overview

AI 日记导师 (AI Diary Mentor) — an Obsidian plugin that guides users through AI-assisted diary writing in 3 phases:
- **Phase A**: AI asks guiding questions
- **Phase B**: Deep-dive follow-up conversation
- **Phase C**: AI generates the final diary entry

Plugin ID: `ai-diary-mentor` | Min Obsidian: v1.7.2 | Target: desktop only

## Build Commands

```bash
npm install          # Install dependencies
npm run dev          # esbuild watch mode → main.js (development)
npm run build        # tsc type-check (--noEmit) + esbuild production build (minified)
```

**No test framework, linter, or formatter is configured.** Run `npm run build` to verify type-correctness before committing.

Output: `main.js` (CommonJS, ES2018 target). Externals: `obsidian`, `electron`, `@codemirror/*`, `@lezer/*`, node builtins.

## Architecture

| File | Role |
|------|------|
| `src/main.ts` | Plugin entry point, orchestrates workflow. Default export. |
| `src/types.ts` | All interfaces, types, constants, default settings |
| `src/aiService.ts` | AI API calls (OpenAI-compatible + Anthropic) |
| `src/sessionEngine.ts` | Session state machine (phases A → B → C) |
| `src/chatView.ts` | Obsidian `ItemView` for chat UI |
| `src/fileManager.ts` | File I/O for templates, mentors, styles |
| `src/templateParser.ts` | Parses template syntax into structured data |
| `src/templateValidator.ts` | Validates template syntax (10 rules) |
| `src/settingsTab.ts` | Obsidian `PluginSettingTab` |
| `src/modals.ts` | Obsidian `Modal` dialogs |

Entry: `src/main.ts` → bundled to `main.js`. One class per file. Types centralized in `types.ts`.

## TypeScript Configuration

Strict mode with these key flags:
- `strictNullChecks`, `noImplicitAny`, `noImplicitReturns`, `noImplicitThis`
- `noUncheckedIndexedAccess`, `useUnknownInCatchVariables`, `strictBindCallApply`
- Module: ESNext | Target: ES6 | moduleResolution: node
- `baseUrl: "src"` (but imports use relative paths like `./types`)

**Do NOT weaken these flags.** Do not use `as any`, `@ts-ignore`, or `@ts-expect-error`.

## Code Style Guidelines

### Imports
- Named imports from `obsidian` SDK: `import { Plugin, Notice, WorkspaceLeaf } from 'obsidian'`
- Use `import type` for cross-module plugin references: `import type AIDiaryMentorPlugin from './main'`
- Types can be imported alongside values from `./types`
- No barrel exports — use direct file imports, no `index.ts`

### Naming Conventions
| Kind | Convention | Examples |
|------|-----------|----------|
| Classes, interfaces, types | PascalCase | `SessionEngine`, `PluginSettings`, `SessionPhase` |
| Functions, variables, methods | camelCase | `loadSettings`, `currentPhase` |
| Constants | UPPER_SNAKE_CASE | `PLUGIN_ID`, `VIEW_TYPE_CHAT`, `TAG_PATTERN` |

### Formatting
- **Tabs** for indentation (not spaces)
- **Single quotes** for strings
- **Trailing commas** in multi-line argument lists
- Semicolons at end of statements

### Class Patterns
- `private` keyword for internal methods
- Constructor parameter shorthand: `constructor(private plugin: AIDiaryMentorPlugin)`
- `!` definite assignment for fields initialized in `onload()`: `settings!: PluginSettings`
- One class per file; default export only for main plugin class

### Null Handling
- Extensive null checks with optional chaining (`?.`) and nullish coalescing (`??`)
- Return `null` (not `undefined`) for "not found" semantics
- Leverage `noUncheckedIndexedAccess` — always handle potential `undefined` from indexing

### Async Patterns
- All file I/O and AI calls use `async/await`
- Explicitly annotate return types: `Promise<void>`, `Promise<string>`, etc.

### Comments
- Section dividers: `// ─── Section Name ───────────`
- JSDoc `/** */` for public methods
- Chinese comments for implementation details

## Error Handling

```typescript
// Standard pattern — use throughout
try {
    await someOperation();
} catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    new Notice(`操作失败: ${msg}`);  // User-facing errors via Notice
    console.error('Operation failed:', msg);  // Dev-facing via console
}

// For optional/fallback operations — empty catch is acceptable
try {
    await optionalCleanup();
} catch { /* best-effort */ }
```

- **User-facing errors**: `new Notice(message)` (Obsidian API)
- **Dev-facing errors**: `console.warn()` / `console.error()`
- **Catch clause typing**: Relies on `useUnknownInCatchVariables` — always narrow with `instanceof Error`

## UI Language

All user-facing strings are in **Simplified Chinese (简体中文)**. This includes:
- Notice messages, modal text, setting descriptions
- Phase prompts, error messages, button labels

When adding new UI text, write it in Chinese to match the existing codebase.

## Template System

The plugin uses a custom template syntax for diary structure. See `模板语法.md` for the full specification (418 lines). Key files:
- `src/templateParser.ts` — parser
- `src/templateValidator.ts` — validator (10 validation rules)

## Key Dependencies

- `obsidian` — Obsidian Plugin API (external, not bundled)
- No runtime npm dependencies — AI calls use native `fetch`/`requestUrl`

## Reference Docs

- `需求.md` — Product requirements (Chinese)
- `模板语法.md` — Template syntax specification (Chinese)
- `升级.md` — Upgrade/migration notes

---

<!-- gitnexus:start -->
# GitNexus MCP

This project is indexed by GitNexus as **obsidian-dairy** (266 symbols, 817 relationships, 22 execution flows).

## Always Start Here

1. **Read `gitnexus://repo/{name}/context`** — codebase overview + check index freshness
2. **Match your task to a skill below** and **read that skill file**
3. **Follow the skill's workflow and checklist**

> If step 1 warns the index is stale, run `npx gitnexus analyze` in the terminal first.

## Skills

| Task | Read this skill file |
|------|---------------------|
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
