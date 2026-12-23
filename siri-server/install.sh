#!/usr/bin/env bash
# Sets up our SIRI server on the Oracle machine (Ubuntu): nginx asks the Ministry, a Cloudflare Tunnel links it to
# the Worker. Safe to run again, with a new key too. Steps: README.md.
set -euo pipefail
cd "$(dirname "$0")"
HOST=${SIRI_HOST:-siri.nitzkav.dpdns.org}
TUNNEL=smart-line-siri

read -rsp "The Ministry's user code: " KEY </dev/tty; echo
[[ $KEY =~ ^[A-Za-z0-9_-]+$ ]] || { echo "That doesn't look like a user code (letters, digits, - and _)."; exit 1; }

echo "== Installing nginx and cloudflared"
sudo mkdir -p /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg | sudo tee /usr/share/keyrings/cloudflare-public-v2.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' |
  sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
sudo apt-get update -q
sudo apt-get install -yq nginx cloudflared

echo "== Setting up nginx"
# Run again, it keeps its secret: the Worker has it already.
SECRET=$(sudo grep -oP 'siri_secret != "\K[0-9a-f]{64}' /etc/nginx/conf.d/siri.conf 2>/dev/null || openssl rand -hex 32)
CONF=$(<nginx.conf)
CONF=${CONF//__KEY__/$KEY}
CONF=${CONF//__SECRET__/$SECRET}
sudo install -m 600 /dev/null /etc/nginx/conf.d/siri.conf
sudo tee /etc/nginx/conf.d/siri.conf >/dev/null <<<"$CONF"
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable nginx
sudo systemctl restart nginx

echo "== Asking the Ministry about stop 21472"
ANSWER=$(curl -s -m 10 -w '\n%{http_code}' -H "X-Siri-Secret: $SECRET" http://127.0.0.1:8080/stop/21472 || true)
if [[ $ANSWER != *StopMonitoringDelivery*200 || $ANSWER == *ErrorCondition* ]]; then
  echo "The Ministry didn't give arrivals. Its answer:"
  echo "${ANSWER:0:600}"
  sudo tail -n 3 /var/log/nginx/error.log | sed "s/$KEY/<key>/g"
  exit 1
fi
echo "It answers."

echo "== Linking to Cloudflare"
if [[ ! -f /etc/cloudflared/config.yml ]]; then
  # Prints a link: open it, sign in to Cloudflare and pick the site.
  [[ -f ~/.cloudflared/cert.pem ]] || cloudflared tunnel login
  ls ~/.cloudflared/*.json >/dev/null 2>&1 || cloudflared tunnel create "$TUNNEL"
  cloudflared tunnel route dns --overwrite-dns "$TUNNEL" "$HOST"
  CREDS=$(ls ~/.cloudflared/*.json)
  sudo mkdir -p /etc/cloudflared
  sudo install -m 600 "$CREDS" /etc/cloudflared/tunnel.json
  sudo tee /etc/cloudflared/config.yml >/dev/null <<YML
tunnel: $(basename "$CREDS" .json)
credentials-file: /etc/cloudflared/tunnel.json
ingress:
  - hostname: $HOST
    service: http://127.0.0.1:8080
  - service: http_status:404
YML
  sudo cloudflared --config /etc/cloudflared/config.yml service install
  # The sign-in can change the whole site's DNS: this machine doesn't need it any more.
  rm -rf ~/.cloudflared
fi

cat <<END

Done. Last step, on your Mac, in the smart-line folder:
  npx wrangler secret put SIRI_SECRET
and paste this when it asks:
  $SECRET
END
