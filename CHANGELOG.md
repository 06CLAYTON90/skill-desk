# Changelog

## 0.2.1

- Mixed-up skill and sub-agent settings now get the right suggestion: `tools` in a skill suggests `allowed-tools`, and `allowed-tools` in a sub-agent suggests `tools`. Before, `tools` in a skill suggested `hooks`.

## 0.2.0
- Pro lint report now lists overlapping skills: pairs whose descriptions compete for the same request, with a score and the words they share. Runs on your computer; nothing is sent.
- Clearer message when a description contains an unquoted colon.

## 0.1.1
- Clearer Marketplace name, description and search words. No change to features or data handling.

## 0.1.0
- First release: sidebar, inline linting, templates; Pro disable/enable, duplicate and lint report.
