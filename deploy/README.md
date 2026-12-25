# Running it on a Linux server

The files here are the ones behind ogtrade.win. Change the domain and the paths to yours.

1. Install Node 22 and Claude Code, and make a user `trader` whose home is `/var/lib/trader`.
2. Put the code in `/opt/trader`. The user `trader` needs to write to `/opt/trader/data` and nothing else there.
3. Sign in to Claude Code once as that user.
4. `perp-trader.service` runs the desk. Set its `PATH` line to the folder where `claude` is.
5. `ogtrade-web.service` runs the public, watch-only site on 127.0.0.1:4480. It only passes on what the page draws.
6. `ogtrade.caddy` is the web server part. It lets only Cloudflare connect. Without Cloudflare, remove the `@direct` and `abort` lines, but then the site's limit per visitor counts everybody as one address.
7. Keep ports 4477 and 4480 closed in the firewall.
