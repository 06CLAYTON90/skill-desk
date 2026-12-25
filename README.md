# Skill Desk: Skills Manager & Linter for Claude Code

**See every Claude Code skill, sub-agent and slash command in one sidebar, and catch the frontmatter mistakes Claude Code silently ignores.**

Claude Code reads Markdown files in `.claude/skills`, `.claude/agents` and `.claude/commands`. When a field is misspelled (`disallowed-tools` instead of `disallowedTools`, `colour` instead of `color`), has the wrong type, or two files register the same `/command`, Claude Code usually carries on without telling you. Skill Desk shows those problems in the Problems panel as you type.

![Skill Desk listing skills, sub-agents and commands, with two misspelled fields underlined](docs/screenshot.png)

## Install

- **VS Code:** https://marketplace.visualstudio.com/items?itemName=darshilsomani.skill-desk
- **Cursor, Windsurf, VSCodium and other compatible editors:** https://open-vsx.org/extension/darshilsomani/skill-desk

## Free

- **Sidebar** listing project and personal (`~/.claude`) skills, sub-agents and commands, with the `/command` each one registers and a pass / warning / error badge.
- **Inline linting** in the editor and Problems panel:
  - YAML syntax errors, duplicate keys, missing closing `---`
  - unknown fields, with "did you mean…" suggestions
  - required fields for sub-agents (`name`, `description`)
  - wrong values for `model`, `permissionMode`, `color`, `effort`, `memory`, `isolation`, `maxTurns`, booleans
  - skill names Claude Code refuses (`<`, `>`, hidden or direction-changing characters, double spaces)
  - `description` + `when_to_use` longer than the 1,536-character listing cap
  - `name` / `paths` in command files (ignored there)
  - skills nothing can run (`user-invocable: false` and `disable-model-invocation: true`)
  - two skills or commands in the same scope registering the same `/name`
- **New Skill / Sub-agent / Command** from clean templates.

## Pro (one-time purchase)

- **Disable / enable** a skill, sub-agent or command without deleting it.
- **Duplicate** an entry under a new name (frontmatter `name` updated for you).
- **Lint report**: one Markdown report of every finding and name collision across all scopes, plus **overlapping skills**: pairs whose descriptions compete for the same request, with a score and the words they share.

Pro is unlocked with a license key bought through Polar, our payment provider. $7, one-time. Price, refund policy and terms: https://06clayton90.github.io/skill-desk/

## Privacy and data

Skill Desk reads only files under `.claude/skills`, `.claude/agents` and `.claude/commands` in your workspace and home folder. File contents never leave your computer. There is no telemetry and no analytics.

The only network request is the Pro licence check:

- **When:** when you enter a license key, and afterwards at most once every 7 days, only when you use a Pro feature. Free features never make a network request.
- **What is sent:** your license key and Skill Desk's store and product IDs (plus, as with any web request, your IP address). Nothing about your files, projects or editor.
- **To whom and where:** Polar (Polar Software Inc.), our payment provider and merchant of record, at `api.polar.sh` in the United States. Polar uses it only to answer "is this key valid?" and keeps it under its own privacy policy (https://polar.sh/legal/privacy).
- **Stored on your computer:** the key, in VS Code's encrypted secret storage, and the date and result of the last check. "Skill Desk: Remove Pro License Key" deletes both.
- **Anonymised:** no. The key is linked to your purchase at Polar.
- If you are offline, Pro keeps working for up to 30 days after the last successful check.

Full privacy policy: https://06clayton90.github.io/skill-desk/privacy.html

## Support

Bugs and questions: https://github.com/06CLAYTON90/skill-desk/issues. Refunds and anything private: the email address on https://06clayton90.github.io/skill-desk/. Never post your license key in an issue.

## Notes

Terms: https://06clayton90.github.io/skill-desk/terms.html. The source is public so you can check what the extension does; it is not open source (see LICENSE.md).

Field lists follow the Claude Code documentation as of December 2026. Skill Desk is an independent tool and is not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.
