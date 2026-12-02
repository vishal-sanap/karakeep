# Deploying unfold on Oracle Cloud (Always Free)

> **Shelved (Dec 2026).** Mumbai had no free Ampere capacity after days of retries. unfold now runs on Cloudflare Workers; see `cloudflare.md`. These files still work for any Ubuntu VM.

This guide runs the app, the worker and HTTPS on one free Oracle VM. The database stays on Supabase. Steps marked **(you)** happen in a browser or account that only you can use.

## 1. Create the VM (you)

1. Sign up at cloud.oracle.com.
   - Oracle asks for a card to verify you. It isn't charged on Always Free resources.
   - Pick your **home region** carefully, because you can't change it later. Choose the one nearest you.
   - Don't upgrade to Pay As You Go.
2. Go to **Compute → Instances → Create instance** and set:
   - **Image:** Canonical Ubuntu 24.04.
   - **Shape:** Ampere `VM.Standard.A1.Flex`, 2 OCPU and 12 GB. Anything up to 4 OCPU and 24 GB stays free.
   - **SSH keys:** upload your public key. To make one, run `ssh-keygen -t ed25519` in PowerShell and upload `~/.ssh/id_ed25519.pub`.
   - If it says "Out of capacity", try another availability domain, or try again later.
3. Open the web ports in Oracle's firewall. On the instance page, go to **Subnet → Security list → Add ingress rules** and add two rules:
   - Source `0.0.0.0/0`, TCP, destination port `80`.
   - Source `0.0.0.0/0`, TCP, destination port `443`.
4. Note the instance's **public IP**, for example `140.238.1.2`.

## 2. Choose an address

There are two free options:
- **sslip.io:** `140-238-1-2.sslip.io`. Use your IP with dashes. It needs no account and works immediately.
- **DuckDNS:** `yourname.duckdns.org`. It needs a DuckDNS sign-in. Point it at the IP.

## 3. Set up the server

Connect to the VM:

```sh
ssh ubuntu@<public-ip>
```

Then run the setup script:

```sh
curl -fsSL https://raw.githubusercontent.com/vishal-sanap/karakeep/main/deploy/setup.sh -o setup.sh
sudo bash setup.sh <your-address>
```

The script installs Node 22, Caddy (HTTPS), the firewall rules, a 2 GB swap file and the two services, then clones the repo to `/opt/unfold`.

## 4. Add your settings

Open the settings file on the VM:

```sh
sudo nano /opt/unfold/web/.env.local
```

1. Copy the values from your local `web/.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `DATABASE_URL`
   - `YOUTUBE_API_KEY`, if you use it.
2. Add `ALLOWED_EMAILS=<your email>`.
3. Save with Ctrl+O, Enter, then quit with Ctrl+X.

## 5. Configure Supabase (you)

In the Supabase dashboard:
- Under **Authentication → URL Configuration**:
  - Set **Site URL** to `https://<your-address>`.
  - Under **Redirect URLs**, add `https://<your-address>/auth/callback`. Keep the localhost URL so local development still works.
- Under **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**. Your existing account keeps working.

## 6. Build and start

Run the update script:

```sh
sudo bash /opt/unfold/deploy/update.sh
```

Then open `https://<your-address>`. The first visit can take a few seconds while Caddy gets the certificate. Sign in with a magic link.

To update later, push to GitHub, then run the same `update.sh` command on the VM.

## 7. Point the extension at it

Open the unfold extension's settings and set the address to `https://<your-address>`. The token stays the same.

## Good to know

- **Database connections:** the Supabase pooler allows 15 connections. The VM uses about 8, and so would a local web server plus worker. When the VM is live, don't run the local worker; a local `pnpm dev` alone is fine.
- **Logs:** run `journalctl -u unfold-web -f` or `journalctl -u unfold-worker -f`.
- **Idle reclaim:** Oracle may stop Always Free VMs that stay almost idle for a week. A stopped VM isn't deleted. Start it again from the console.
- **Restart:** run `sudo systemctl restart unfold-web unfold-worker`.
