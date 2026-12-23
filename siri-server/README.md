# Our SIRI server

The Ministry of Transport gives live arrivals (SIRI-SM 2.8) only to one registered IP address, and a Cloudflare Worker has none. So a small Oracle machine (Ubuntu, fixed IP) asks for it:

```
app → Worker (/api/live/<stop>) → Cloudflare Tunnel → nginx on this machine → moran.mot.gov.il
                 └─ server fails or has no key: the app shows the timetable
```

- `nginx.conf`: the whole server. It adds the Ministry's key, keeps each stop's answer 5 s, and answers only requests that carry our secret. It knows nothing of the data's format: that is `worker/siri.ts`, which deploys with every push.
- `install.sh`: sets it all up. The key stays on this machine only.

## Why nginx, not Node.js

There is no logic here to write: pass a request on, add the key, keep the answer 5 s, check a secret. nginx does all of it with settings alone. A Node.js program would be ours to keep running, restart and update, on a machine with 1 GB of memory. The part that needs code, reading the Ministry's answer, is TypeScript in the Worker (`worker/siri.ts`): it has tests, and a fix deploys with a push, without touching this machine.

## Install (the Ministry's user code can come later)

From your Mac; `oracle` is the server in `~/.ssh/config`.

1. `ssh -t oracle "git clone --depth 1 https://github.com/nitzcard/smart-line; smart-line/siri-server/install.sh"`. It asks for the user code: Enter if there is none yet. Then it prints a Cloudflare link: open it, sign in and pick `nitzkav.dpdns.org`.
2. In the smart-line folder: `ssh oracle "sudo cat /etc/smart-line/siri.secret" | npx wrangler secret put SIRI_SECRET`. Without the user code the server says 503 at once, and the app shows the timetable.

When the user code comes (or a new one): `ssh -t oracle "git -C smart-line pull; smart-line/siri-server/install.sh"` and paste it. It checks that the Ministry answers, and live times come on by themselves.

Another address than `siri.nitzkav.dpdns.org`: `SIRI_HOST=… install.sh`, and the same in `SIRI_URL` (`wrangler.jsonc`).

## Turn off, or look for a problem

- Off (timetable only): `npx wrangler secret delete SIRI_SECRET`
- Is it used? The Worker's logs say `[siri] <stop> <reason>` each time our server fails.
- On the server: `systemctl status nginx cloudflared`, `sudo tail /var/log/nginx/error.log` (it holds the key: don't share it).
