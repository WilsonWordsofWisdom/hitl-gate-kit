# Security policy

The HITL Gate Kit (HGK) is a security kit, so we take reports about it seriously. That covers the specification, the conformance suite, the reference SDK and the examples.

## Reporting a vulnerability

**Please don't open a public issue, discussion or pull request for a vulnerability.**

Report it privately through GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**, or go to <https://github.com/WilsonWordsofWisdom/hitl-gate-kit/security/advisories/new>.

Please include:

- what is affected (a requirement ID such as CORE-9, a conformance test, an SDK package, or a file);
- how a gate that follows the specification, or the suite itself, could be bypassed or misled;
- steps to reproduce, using test data only;
- any fix you suggest.

Never include real credentials, personal data or live production details in a report.

## What happens next

The kit is maintained by one person, and v0.1 support is best effort with no service level. Reports are acknowledged and assessed as soon as possible. Valid issues are fixed in a private advisory and published with credit to the reporter, unless they ask otherwise.

## Supported versions

| Version | Supported |
|---|---|
| `main` (pre-release) | Yes |

Released versions will be listed here from v0.1.

## Out of scope

- `examples/broken-service/` is **deliberately vulnerable**. It exists to prove the conformance suite catches faults. Its faults are not vulnerabilities; never deploy it.
- Weaknesses in a particular organisation's own implementation of HGK. Report those to that organisation. Weaknesses in the specification that allowed the problem are in scope.
