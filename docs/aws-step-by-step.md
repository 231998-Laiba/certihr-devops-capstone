# AWS EC2: step-by-step from start to end

Two ways are shown. **Way A** (console clicks) is the classic method to explain in the viva.
**Way B** (one CloudShell command) is what was actually used for the live server
`http://16.178.87.234/`. Both give the same result.

Commands marked **PowerShell** run on your Windows PC (VS Code terminal).
Commands marked **Ubuntu** run on the EC2 server after you connect with SSH.

---

## Part 0: Before you start

1. Sign in to the AWS console with your account.
2. At the top right, set the region to **Asia Pacific (Sydney) ap-southeast-2**.
   Everything below must be done in this same region.
3. Free plan check: the console home shows **Credits remaining** ($100) and **Days remaining**.

---

## Way A: Console clicks (the classic method)

### A1. Create an SSH key pair
1. Search bar → type **EC2** → open it.
2. Left menu → **Network & Security → Key Pairs** → **Create key pair**.
3. Name `certihr-key`, type **RSA**, format **.pem** → **Create key pair**.
4. The file `certihr-key.pem` downloads **once**. Keep it safe and never put it in git.

📸 Screenshot: Key pairs list showing `certihr-key`.

### A2. Create the security group (firewall)
1. Left menu → **Network & Security → Security Groups** → **Create security group**.
2. Name `certihr-sg`, description `CertiHR web, API and SSH`, VPC = default.
3. **Inbound rules → Add rule** four times:

| Type | Port | Source | Why |
|---|---|---|---|
| SSH | 22 | My IP | connect with your key |
| HTTP | 80 | Anywhere-IPv4 (0.0.0.0/0) | the website |
| HTTPS | 443 | Anywhere-IPv4 | reserved for TLS |
| Custom TCP | 8080 | Anywhere-IPv4 | the PHP API |

4. **Create security group**. Port 5000 (ML service) is not opened: it stays private inside Docker.

📸 Screenshot: the inbound rules.

### A3. Launch the instance
1. Left menu → **Instances** → **Launch instances**.
2. Name: `certihr-server`.
3. Image (AMI): **Ubuntu Server 24.04 LTS**, 64-bit (x86). It is marked "Free tier eligible".
4. Instance type: **t3.small** (or `t3.micro`; pick one marked **Free tier eligible**).
5. Key pair: **certihr-key**.
6. Network settings → **Edit** → **Select existing security group** → `certihr-sg`.
7. Storage: **20 GiB gp3**.
8. **Launch instance** → **View all instances**. Wait until **Instance state = Running** and **Status check = 2/2 checks passed**.
9. Click the instance → copy its **Public IPv4 address** (example `16.178.87.234`).

📸 Screenshot: the instance list with `certihr-server` running and its public IP.

### A4. Connect with SSH
**PowerShell** (in the folder where `certihr-key.pem` is, usually Downloads):
```powershell
cd $HOME\Downloads
```
Allow only you to read the key (SSH refuses keys that others can read):
```powershell
icacls .\certihr-key.pem /inheritance:r /grant:r "$($env:USERNAME):(R)"
```
Connect (type `yes` the first time):
```powershell
ssh -i .\certihr-key.pem ubuntu@YOUR-PUBLIC-IP
```
The prompt becomes `ubuntu@ip-172-31-...:~$`. You are now on the server.

### A5. Install Docker and Docker Compose
**Ubuntu**, one line at a time:
```bash
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update -y
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```
Check:
```bash
sudo docker --version
sudo docker compose version
```

Add 2 GB of swap memory (small servers need it to build the Angular app):
```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
```

### A6. Get the code and the settings
**Ubuntu**:
```bash
git clone https://github.com/231998-Laiba/certihr-devops-capstone.git ~/semester-research-devops
cd ~/semester-research-devops
cp .env.example .env
```
Allow the browser to call the API from the public address (replace `YOUR-PUBLIC-IP`):
```bash
sed -i "s#^CORS_ALLOWED_ORIGINS=.*#CORS_ALLOWED_ORIGINS=http://YOUR-PUBLIC-IP,http://localhost#" .env
```

### A7. Build and start the containers
**Ubuntu**:
```bash
sudo docker compose up -d --build
```
The first build takes about 5-10 minutes. Then check:
```bash
sudo docker compose ps
curl http://localhost/api/health
```
All 3 containers should show `(healthy)`, and the curl should print `"status":"ok"`.

📸 Screenshot: the terminal with `docker compose ps`.

Open `http://YOUR-PUBLIC-IP/` in your browser, create an account and sign in.

📸 Screenshots: the dashboard with the IP in the address bar, and `http://YOUR-PUBLIC-IP:8080/api/health`.

---

## Way B: One command in CloudShell (what was used)

1. AWS console → click the **`>_` CloudShell** icon (top bar or bottom left).
2. Paste and press Enter:
```bash
curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-launch.sh | bash
```
3. It creates the key pair, the security group (22, 80, 443, 8080) and a free-tier Ubuntu 24.04
   instance. On first boot the instance runs `deploy/ec2-setup.sh`, which performs steps A5-A7 by itself.
4. It prints `PUBLIC IP: x.x.x.x`. After about 10-15 minutes open `http://x.x.x.x/`.

The SSH key for Way B is `C:\Users\user\.ssh\certihr-ec2` on the developer PC:
```powershell
ssh -i $HOME\.ssh\certihr-ec2 ubuntu@16.178.87.234
```

---

## Part 2: Test the cloud deployment

**Ubuntu** (on the server):
```bash
cd ~/semester-research-devops
BASE_URL=http://localhost API_URL=http://localhost:8080 CORS_ORIGIN=http://localhost python3 tests/e2e/test_e2e.py
```
Expected: `33 passed, 0 failed`.

**PowerShell** (from your PC, against the public address):
```powershell
cd C:\Users\user\Downloads\semester-research-devops
$env:BASE_URL="http://16.178.87.234"; $env:API_URL="http://16.178.87.234:8080"; $env:CORS_ORIGIN="http://16.178.87.234"; python tests/e2e/test_e2e.py
```

## Part 3: Ansible on the cloud server

**Ubuntu**:
```bash
cd ~/semester-research-devops
sudo docker build -t certihr/ansible-control ansible
sudo docker run --rm -e ANSIBLE_CONFIG=/ansible/ansible.cfg -v /var/run/docker.sock:/var/run/docker.sock -v "$PWD/ansible:/ansible" certihr/ansible-control -i inventory.ini install_monitoring.yml
```
Run the last command **twice**: first run `changed=1` for each container, second run `changed=0` (idempotent).

📸 Screenshot: both PLAY RECAP blocks.

## Part 4: Automatic deploy from GitHub Actions

GitHub → repository → **Settings → Secrets and variables → Actions → New repository secret**:

| Name | Value |
|---|---|
| `EC2_HOST` | the public IP |
| `EC2_USER` | `ubuntu` |
| `EC2_SSH_KEY` | full text of the deploy private key |

Copy the deploy key to the clipboard (**PowerShell**):
```powershell
Get-Content $HOME\.ssh\certihr-github-deploy -Raw | Set-Clipboard
```
After this, every push to `main` runs the tests, and only if they pass the `deploy` job
connects to EC2, runs `git pull` and `docker compose up -d --build`.

Manual update without GitHub (**PowerShell**):
```powershell
ssh -i $HOME\.ssh\certihr-ec2 ubuntu@16.178.87.234 "cd ~/semester-research-devops && git pull && sudo docker compose up -d --build && sudo docker compose ps"
```

## Part 5: Screenshots checklist for the report

Save in `report\screenshots\` with these names:

| File | What |
|---|---|
| `aws-01-cloudshell-launch.png` | CloudShell output with the public IP (done) |
| `aws-02-instances.png` | EC2 → Instances, `certihr-server` selected, Running, public IP |
| `aws-03-security-group.png` | `certihr-sg` → Inbound rules (22, 80, 443, 8080) |
| `aws-04-live-app.png` | `http://PUBLIC-IP/` dashboard with the address bar |
| `aws-05-api-health.png` | `http://PUBLIC-IP:8080/api/health` |

## Part 6: Pause or delete

**Pause** (keeps everything, stops using credits for compute): EC2 → Instances → select →
**Instance state → Stop**. Later **Start**. ⚠️ The public IP changes after Start, so update CORS
(step A6) with the new IP and restart with `sudo docker compose up -d`.

**Delete everything** after grading, in CloudShell:
```bash
curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-cleanup.sh | bash
```
Or by hand: EC2 → Instances → **Terminate** → Security Groups → delete `certihr-sg` →
Key Pairs → delete `certihr-key`.

**Close the account** (optional): your name (top right) → **Account** → **Close account**.
