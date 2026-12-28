# Security policy

## Report a problem

Use **Security**, then **Report a vulnerability**, in this repository. Turn on private vulnerability reporting under **Settings**, **Code security** first. Do not open a public issue for a vulnerability, and do not put real tokens or passwords in a report.

The latest version on `main` is the only supported version.

## What Kozo protects against

| Threat | Control | Where |
| --- | --- | --- |
| Pasted data leaving the browser | No network calls. `connect-src 'none'` and `form-action 'none'` in the CSP. System fonts only | `index.html` |
| Secrets in URLs or referrers | The address holds only a tool name. Referrer policy is `no-referrer` | `js/app.js` |
| Secrets saved by accident | Tokens, passwords and hashes never enter automatic history. Saving, exporting or importing them asks first | `js/storage.js` |
| Shoulder surfing | Tokens and passwords are masked until you press the eye button | `jwt.js`, `crypto.js` |
| Secrets left on the clipboard | Wiped after 30 or 60 seconds. Every copy gets a generation number, and a wipe with an old number does nothing. If you left the page and the browser will not say what the clipboard holds, Kozo asks before clearing. **Wipe inputs** clears it at once | `js/toast.js` |
| Script and style injection | User text enters the page only as text nodes, and `innerHTML` is not used. The CSP allows no inline scripts or styles, and the code sets none | `js/motion.js` |
| Hostile workspace files | Limits on size (1 MB), depth (8) and entries (500). Types and keys are checked. `__proto__`, `prototype` and `constructor` are removed | `js/storage.js` |
| Regex that freezes the page | Runs in a worker that is stopped after 1 second. Before each run, the pattern is checked for ambiguous repeats, large counted repeats and chained wildcards, and a warning names the part at fault. Patterns are capped at 2,000 characters and text at 200,000 | `regex.js` |
| Clickjacking | The app does not start inside a frame | `js/app.js` |

## Known limits

- **Regex warnings are advice, not proof.** They recognize ambiguous nested repeats, overlapping alternatives, large counted repeats such as `(a?){28}a{28}`, and chained wildcards such as `.*a.*b.*c`. Other slow patterns exist, and a flagged one may run fine on your text. The 1-second stop is the real protection. It covers this page only, so test a pattern again before using it on a server.
- **Same-origin storage.** `localStorage` belongs to the whole origin. Every project under one `<user>.github.io` address shares it, so a cross-site scripting (XSS) bug in any of them could read or change Kozo's history and notes. Kozo's CSP protects only Kozo's own page. Kozo checks stored data again each time it loads, so altered entries cannot run code, but it cannot keep them private. To isolate it, serve Kozo from its own domain or subdomain, and do not save secrets.
- **Framing.** A `<meta>` policy cannot carry `frame-ancestors`, and GitHub Pages cannot send custom headers, so `app.js` refuses to start inside a frame. That check is JavaScript, not browser enforcement. For enforcement, use a custom domain behind a reverse proxy such as Cloudflare, and have it send this response header: `Content-Security-Policy: frame-ancestors 'none'`. It applies together with the `<meta>` policy.
- **Secret detection.** Detection and redaction are best effort only. They match common formats and will miss others.
- **Unencrypted storage.** History and notes are plain text in `localStorage`. Anyone using the same browser profile can read them, and so can browser extensions with access to the page. Do not store real tokens or passwords.
- **Clipboard clearing is not guaranteed.** The browser can refuse it, closing the tab cancels it, and clipboard managers may keep their own copy.
- JavaScript cannot erase memory on demand. Clearing removes values from the page, and the browser frees them later.

## Keep the repository safe

- Protect `main`: require a pull request and block force pushes (**Settings**, **Rules**).
- Turn on secret scanning and push protection (**Settings**, **Code security**).
- Never commit `.env` files, keys, or an exported workspace that includes secrets. Add those names to a `.gitignore`.
- There are no links to other sites. If you add one, give it `rel="noopener noreferrer"`.
- There are no runtime dependencies and no build step. If you add either, commit the lockfile, pin exact versions, and pin GitHub Actions to a commit hash.
- Review any change to the CSP, `js/storage.js` or `js/motion.js` with extra care.
