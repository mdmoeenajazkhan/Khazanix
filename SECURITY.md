# Security Policy

## Model
Khazanix is local-first: Phase 1 data lives only in on-device SQLite (web demo: browser localStorage). There is no server, account, or sync yet, so the main risks are device access, unencrypted JSON/CSV backups, and the public web-demo URL (anyone can open it; data is per-browser only). Private-entry hiding is view filtering on a shared device, not access control. See docs/SECURITY_AND_PRIVACY.md for the full threat model.

## Reporting
Please report vulnerabilities privately via GitHub: repo → Security → Report a vulnerability. Do not open a public issue with exploit details or real financial data. We aim to acknowledge within a week.

## Supported versions
Latest release only (currently v0.2.0 line).
