# Kozo

A private workbench for IT, network, security and development tasks. It runs entirely in your browser: no backend, no tracking, no dependencies and no build step.

**[Open Kozo](https://ritsukasu.github.io/Kozo/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/subnet-dark.png">
  <img src="./docs/subnet-light.png" alt="The Subnet tool: 192.168.10.0/26 split into eight subnets, with the row that holds the address highlighted, a map of the network, and its address bits">
</picture>

## Tools

| Key | Tool | Use it to |
| --- | --- | --- |
| `1` | Subnet | Calculate and split IPv4 and IPv6 networks, and inspect address bits |
| `2` | Reference | Look up HTTP status codes, ports and commands |
| `3` | JWT | Read a token's claims and time left (signatures are not verified) |
| `4` | Hash and password | Hash text or files, and generate UUIDs and passwords |
| `5` | Regex | Test patterns against logs, with highlights and capture groups |
| `6` | Transform | Format, minify and sort JSON, convert Base64, and edit URL parameters |
| `7` | Cron | Read a schedule in plain English and see its next 7 days and 5 runs |
| `8` | History | Keep notes, pin saved work, and import or export it |

`Ctrl/Cmd+K` searches everything and recognizes pasted values. `Ctrl/Cmd+S` saves to history. `?` lists every shortcut.

## Screenshots

**Cron:** the schedule in plain English, every run in the next 7 days, and a live countdown.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/cron-dark.png">
  <img src="./docs/cron-light.png" alt="The Cron tool: a weekday schedule explained in words and drawn as a 7-day chart">
</picture>

**JWT:** claims in local time and UTC, with a bar that fills over the lifetime of the token.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/jwt-dark.png">
  <img src="./docs/jwt-light.png" alt="The JWT inspector: a sample token with its payload, header, lifetime bar and claims">
</picture>

**On a phone:** the same tools, with larger touch targets.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/phones-dark.png">
  <img src="./docs/phones-light.png" alt="Subnet, Cron and Regex on a phone">
</picture>

## Run and test locally

```sh
python -m http.server 8000   # then open http://localhost:8000
node --test                  # needs Node 22.7 or later
```

On macOS and Linux the first command may be `python3`. Opening `index.html` directly does not work, because browsers block JavaScript modules on `file://`.

## Deploy to GitHub Pages

1. Push these files to the `main` branch, with `index.html` at the top level.
2. Open **Settings → Pages → Deploy from a branch**, choose `main` and `/ (root)`, then **Save**.

Any repository name works, because every path is relative.

## Limitations & Known Issues

| Area | Limit |
| --- | --- |
| Shared storage | Every site under the same `<user>.github.io` shares one `localStorage`. Use a custom domain or subdomain to isolate Kozo |
| Unencrypted storage | Notes and history are plain text in one browser, with no sync. Do not store real tokens or passwords |
| Secrets | Secret detection and clipboard clearing are best effort |
| Framing | Blocked by JavaScript only. A `frame-ancestors` header needs a proxy such as Cloudflare |
| Regex | JavaScript syntax. Stops after 1 second or 2,000 matches. Slow-pattern warnings are advice, not proof |
| JWT | Signatures are not verified, and encrypted tokens (JWE) cannot be read |
| Cron | 5 standard fields. No seconds or Quartz syntax |
| Hashing | SHA-256, SHA-384 and SHA-512 only |
| Language | English only |
| Notifications | One can briefly cover a control in its corner, such as a row's copy button on smaller desktop windows or a preset on phones. Close it or scroll past |
| Browsers | Tested in Chromium. Not yet tested in Firefox or Safari |

## Security

Kozo sends nothing over the network, and a strict Content Security Policy enforces that. Tokens, passwords and hashes stay out of saved history unless you choose to keep them. History is stored unencrypted in your browser. See [SECURITY.md](./SECURITY.md) for every control and its limits.

## Built with

Plain HTML, CSS and JavaScript modules. The Inter and JetBrains Mono fonts and the Lucide icon shapes are included, so nothing loads from elsewhere (licenses in `fonts/LICENSES.txt`). Each tool is one file in `js/modules/`, and all colors, sizes and timings are in `css/tokens.css`.

## License

[MIT](./LICENSE)
