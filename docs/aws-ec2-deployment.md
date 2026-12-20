# Deploying CertiHR on AWS EC2 (Module 4)

> **Status:** these are the steps to follow. The deployment has **not** been done from this repository
> yet, because it needs your own AWS account. Add your real public URL and screenshots to
> `docs/evidence/` after you complete it. Never commit the `.pem` key or AWS credentials.

## 1. Launch the instance (AWS Console → EC2 → Launch instance)

| Setting | Value |
|---|---|
| Name | `certihr-server` |
| AMI | Ubuntu Server 24.04 LTS (64-bit x86) |
| Instance type | `t3.small` (2 GB RAM); `t2.micro`/`t3.micro` works with the swap file the setup script adds, but the first build is slow |
| Key pair | Create new → `certihr-key`, type RSA, format `.pem` → the file downloads once, keep it safe |
| Storage | 20 GiB gp3 (the images need about 1.5 GB plus build cache) |

### Security group `certihr-sg` (inbound rules)

| Type | Port | Source | Why |
|---|---|---|---|
| SSH | 22 | **My IP** only | administration with your key |
| HTTP | 80 | 0.0.0.0/0 | the CertiHR website (Nginx container) |
| HTTPS | 443 | 0.0.0.0/0 | reserved for TLS (optional, see section 5) |
| Custom TCP | 8080 | My IP (or 0.0.0.0/0 for the demo) | direct PHP API access (`/api/health`) |

Port 5000 (ML service) is **not** opened: it only exists on the private Docker network.

## 2. Connect with SSH

Windows PowerShell (first restrict the key file so only you can read it):

```powershell
icacls .\certihr-key.pem /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i .\certihr-key.pem ubuntu@<EC2_PUBLIC_IP>
```

Ubuntu / macOS:

```bash
chmod 400 certihr-key.pem
ssh -i certihr-key.pem ubuntu@<EC2_PUBLIC_IP>
```

## 3. Install Docker and start the stack (on the instance)

```bash
curl -fsSL https://raw.githubusercontent.com/<your-user>/<your-repo>/main/deploy/ec2-setup.sh -o ec2-setup.sh
bash ec2-setup.sh https://github.com/<your-user>/<your-repo>.git
```

The script installs Docker Engine and the Compose plugin, adds swap, clones the repository, writes `.env`
with `CORS_ALLOWED_ORIGINS=http://<public-ip>` and runs `docker compose up -d --build`.

Check it:

```bash
docker compose ps                         # 3 containers, all "healthy"
curl http://localhost/api/health          # {"status":"ok",...}
```

Then open `http://<EC2_PUBLIC_IP>/` in your browser, create an account and test the pages.

Run the end-to-end tests and Ansible against the cloud stack:

```bash
cd ~/semester-research-devops
BASE_URL=http://localhost API_URL=http://localhost:8080 python3 tests/e2e/test_e2e.py
docker build -t certihr/ansible-control ansible
docker run --rm -e ANSIBLE_CONFIG=/ansible/ansible.cfg -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$PWD/ansible:/ansible" certihr/ansible-control -i inventory.ini install_monitoring.yml
```

## 4. Automatic deployment from GitHub Actions

The `deploy` job in `.github/workflows/integration-e2e.yml` runs only on pushes to `main`, only
after the `e2e` job is green. Add these repository secrets (GitHub → Settings → Secrets and
variables → Actions):

| Secret | Value |
|---|---|
| `EC2_HOST` | the public IP or DNS of the instance |
| `EC2_USER` | `ubuntu` |
| `EC2_SSH_KEY` | the full text of `certihr-key.pem` |

Without these secrets the job prints "EC2 secrets are not set yet - skipping deployment" and succeeds.
For GitHub-hosted runners, port 22 must accept connections from GitHub's IP ranges (or use 0.0.0.0/0 with key-only login).

## 5. Optional: HTTPS

Point a domain name at the instance and put a TLS certificate in front of Nginx (for example with
Certbot), then open port 443. This is not required by the assignment.

## 6. Evidence to collect for the report

- EC2 instance list showing `certihr-server` running and its public IP
- Security group inbound rules
- Terminal: `docker compose ps` on the instance
- Browser: `http://<EC2_PUBLIC_IP>/` dashboard and `http://<EC2_PUBLIC_IP>:8080/api/health`
- Terminal: E2E and Ansible output on the instance

## 7. Stop paying when you are done

EC2 → Instances → select `certihr-server` → Instance state → **Stop** (keeps the disk) or **Terminate** (deletes everything).
