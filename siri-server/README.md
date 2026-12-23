# Our SIRI server

The Ministry of Transport gives live arrivals (SIRI-SM 2.8) only to one registered IP address, and a Cloudflare Worker has none. So a small Oracle machine (Ubuntu, fixed IP) asks for it:

```
app → Worker (/api/curlbus/<stop>) → Cloudflare Tunnel → nginx on this machine → moran.mot.gov.il
                    └─ server fails or isn't set up: curlbus.app, then Stride's estimates
```

- `nginx.conf`: the whole server. It adds the Ministry's key, keeps each stop's answer 5 s, and answers only requests that carry our secret. It knows nothing of the data's format: that is `worker/siri.ts`, which deploys with every push.
- `install.sh`: sets it all up. The key stays on this machine only.

## Install (the Ministry's user code can come later)

From your Mac; `oracle` is the server in `~/.ssh/config`.

1. `ssh -t oracle "git clone --depth 1 https://github.com/nitzcard/smart-line; smart-line/siri-server/install.sh"`. It asks for the user code: Enter if there is none yet. Then it prints a Cloudflare link: open it, sign in and pick `nitzkav.dpdns.org`.
2. In the smart-line folder: `ssh oracle "sudo cat /etc/smart-line/siri.secret" | npx wrangler secret put SIRI_SECRET`. The Worker now asks our server first. Without the user code the server says 503 at once, and the Worker goes on to curlbus as before.

When the user code comes (or a new one): `ssh -t oracle "git -C smart-line pull; smart-line/siri-server/install.sh"` and paste it. It checks that the Ministry answers, and live times switch over by themselves.

Another address than `siri.nitzkav.dpdns.org`: `SIRI_HOST=… install.sh`, and the same in `SIRI_URL` (`wrangler.jsonc`).

## Turn off, or look for a problem

- Off (back to curlbus and Stride): `npx wrangler secret delete SIRI_SECRET`
- Is it used? The Worker's logs say `[siri] <stop> <reason>` each time our server fails.
- On the server: `systemctl status nginx cloudflared`, `sudo tail /var/log/nginx/error.log` (it holds the key: don't share it).
