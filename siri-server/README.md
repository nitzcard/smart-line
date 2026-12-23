# Our SIRI server

The Ministry of Transport gives live arrivals (SIRI-SM 2.8) only to one registered IP address, and a Cloudflare Worker has none. So a small Oracle machine (Ubuntu, fixed IP) asks for it:

```
app → Worker (/api/curlbus/<stop>) → Cloudflare Tunnel → nginx on this machine → moran.mot.gov.il
                    └─ server fails or isn't set up: curlbus.app, then Stride's estimates
```

- `nginx.conf`: the whole server. It adds the Ministry's key, keeps each stop's answer 5 s, and answers only requests that carry our secret. It knows nothing of the data's format: that is `worker/siri.ts`, which deploys with every push.
- `install.sh`: sets it all up. The key stays on this machine only.

## Install (once the Ministry sends the user code)

1. On your Mac, connect to the server:
   `ssh -i <the server key file> ubuntu@<server IP>` (the key file needs `chmod 600` once)
2. On the server: `git clone --depth 1 https://github.com/nitzcard/smart-line && smart-line/siri-server/install.sh`
3. Paste the user code when it asks. It checks that the Ministry answers, then prints a Cloudflare link: open it, sign in and pick `nitzkav.dpdns.org`.
4. Back on your Mac, in the smart-line folder: `npx wrangler secret put SIRI_SECRET`, and paste the secret the script printed. This turns it on; no deploy needed.

New key: run step 2's `install.sh` again. Another address than `siri.nitzkav.dpdns.org`: `SIRI_HOST=… install.sh`, and the same in `SIRI_URL` (`wrangler.jsonc`).

## Turn off, or look for a problem

- Off (back to curlbus and Stride): `npx wrangler secret delete SIRI_SECRET`
- Is it used? The Worker's logs say `[siri] <stop> <reason>` each time our server fails.
- On the server: `systemctl status nginx cloudflared`, `sudo tail /var/log/nginx/error.log` (it holds the key: don't share it).
