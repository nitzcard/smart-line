#!/usr/bin/env bash
# Sets up our SIRI server on the Oracle machine (Ubuntu): nginx asks the Ministry, a Cloudflare Tunnel links it to
# the Worker. Runs without the Ministry's user code too; run it again when the code comes. Steps: README.md.
set -euo pipefail
cd "$(dirname "$0")"
HOST=${SIRI_HOST:-siri.nitzkav.dpdns.org}
TUNNEL=smart-line-siri

# Typed at the prompt only, so it never lands in a shell history. None: the one from before, if any, stays.
KEY=
if [[ -t 0 ]]; then
  read -rsp "The Ministry's user code (Enter: none yet, or no change): " KEY; echo
fi
[[ $KEY =~ ^[A-Za-z0-9_-]*$ ]] || { echo "That doesn't look like a user code (letters, digits, - and _)."; exit 1; }

echo "== Installing nginx and cloudflared"
sudo mkdir -p /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-public-v2.gpg | sudo tee /usr/share/keyrings/cloudflare-public-v2.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-public-v2.gpg] https://pkg.cloudflare.com/cloudflared any main' |
  sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
sudo apt-get update -q
sudo env DEBIAN_FRONTEND=noninteractive apt-get install -yq nginx cloudflared

echo "== Setting up nginx"
# Both stay in files only root reads; run again, the secret stays the same: the Worker has it already.
sudo install -d -m 700 /etc/smart-line
[[ -z $KEY ]] || sudo tee /etc/smart-line/siri.key >/dev/null <<<"$KEY"
sudo test -s /etc/smart-line/siri.secret || openssl rand -hex 32 | sudo tee /etc/smart-line/siri.secret >/dev/null
KEY=$(sudo cat /etc/smart-line/siri.key 2>/dev/null || true)
SECRET=$(sudo cat /etc/smart-line/siri.secret)
CONF=$(<nginx.conf)
CONF=${CONF//__KEY__/$KEY}
CONF=${CONF//__SECRET__/$SECRET}
sudo install -m 600 /dev/null /etc/nginx/conf.d/siri.conf
sudo tee /etc/nginx/conf.d/siri.conf >/dev/null <<<"$CONF"
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl enable nginx
sudo systemctl restart nginx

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

echo "== Checking the link (a new address can take a minute)"
# Without the secret our nginx says 403: hearing that from outside means the whole way here works.
for _ in {1..20}; do
  LINK=$(curl -s -m 10 -w '%{http_code}' "https://$HOST/stop/21472" || true)
  [[ $LINK == *nginx*403 ]] && break
  sleep 5
done
[[ $LINK == *nginx*403 ]] || { echo "https://$HOST answers ${LINK: -3}, not our 403: see systemctl status cloudflared."; exit 1; }
echo "It works."

if [[ -z $KEY ]]; then
  echo "Done, but for the user code: run this again when the Ministry sends it."
  exit
fi
echo "== Asking the Ministry about stop 21472"
ANSWER=$(curl -s -m 10 -w '\n%{http_code}' -H "X-Siri-Secret: $SECRET" http://127.0.0.1:8080/stop/21472 || true)
if [[ $ANSWER != *StopMonitoringDelivery*200 || $ANSWER == *ErrorCondition* ]]; then
  echo "The Ministry didn't give arrivals. Its answer:"
  echo "${ANSWER:0:600}"
  sudo tail -n 3 /var/log/nginx/error.log | sed "s/$KEY/<key>/g"
  exit 1
fi
echo "It answers. Done."
