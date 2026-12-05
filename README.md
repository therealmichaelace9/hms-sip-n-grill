# HMS Sip & Grill: Cloudflare version

Customer website + private staff desk, live orders, event and pitch bookings. Runs entirely on Cloudflare (one Worker + built-in database). No servers to manage.

## Files (keep wrangler.jsonc at the TOP of your repo)
- public/index.html  customer website (prices are in the lists S, B, D, F)
- staff/index.html   staff desk
- src/index.js       the server (logins, orders, bookings, security)
- wrangler.jsonc     Cloudflare settings. Your private staff address is the STAFF_PATH value: /desk-117c62db64dd8e4359

## Go live for testing
1. Unzip, then upload the CONTENTS to a new **private** GitHub repository (so wrangler.jsonc is at the top, not inside a folder).
2. Cloudflare dashboard > **Workers & Pages** > **Create** > **Import a repository** > pick your repo.
   Leave build command empty; deploy command stays `npx wrangler deploy`. Click Deploy.
3. When it finishes you get a test link like https://hms-sip-grill.YOURNAME.workers.dev
4. Worker > **Settings** > **Variables and Secrets** > add these as **Secret** type, then Deploy:
   - BARMAN_PASS, CHEF_PASS, MANAGER_PASS (each 8+ characters, different)
   - SESSION_SECRET (long random text, 40+ characters)
5. Test:
   - Customer site: the link from step 3. Place a drink order and a food order.
   - Staff desk: the link + /desk-117c62db64dd8e4359  (log in as barman, chef, manager).
   - Barman sees drinks only. Chef sees food only. Manager sees everything and bookings.
   - Book a pitch slot, tap "Payment received" as manager, reload the customer site: that slot is closed.

## Your own .com
Worker > Settings > **Domains & Routes** > Add > Custom domain. The domain must be on Cloudflare (you can buy a .com in Cloudflare under Domain Registration, or move one you own).

## Extra security
- Keep the GitHub repo private. Anyone who sees the repo sees the staff address (logins still protect it).
- Optional: add variable STAFF_ALLOWED_IPS (comma separated, prefix OK, e.g. 102.89.) so staff pages and staff API only respond from the bar's internet.
- Cloudflare also offers free rate limiting and bot protection for your domain (Security > WAF).
- To change a password: edit the secret and deploy. To change the staff address: edit STAFF_PATH in wrangler.jsonc and push.
