#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 EC2 instance for CertiHR.
# Run ON the instance (after "ssh -i certihr-key.pem ubuntu@<EC2_PUBLIC_IP>"):
#   curl -fsSL https://raw.githubusercontent.com/<your-user>/<your-repo>/main/deploy/ec2-setup.sh -o ec2-setup.sh
#   bash ec2-setup.sh https://github.com/<your-user>/<your-repo>.git
# It installs Docker + Compose, clones the repository, writes .env with the public IP and starts the stack.
set -euo pipefail                                  # stop on the first error

REPO_URL="${1:?usage: bash ec2-setup.sh <git-repository-url>}"
APP_DIR="$HOME/semester-research-devops"

echo "== 1/5 Install Docker Engine and the Compose plugin (official Docker apt repository)"
sudo apt-get update -y
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update -y
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"                    # use docker without sudo (after next login)

echo "== 2/5 Add 2 GB swap (small instances run out of memory while building the Angular app)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab > /dev/null
fi

echo "== 3/5 Clone or update the repository"
if [ -d "$APP_DIR/.git" ]; then git -C "$APP_DIR" pull --ff-only; else git clone "$REPO_URL" "$APP_DIR"; fi
cd "$APP_DIR"

echo "== 4/5 Write .env (CORS must allow the public address of this instance)"
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
PUBLIC_IP=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)
cp -n .env.example .env
sed -i "s#^CORS_ALLOWED_ORIGINS=.*#CORS_ALLOWED_ORIGINS=http://${PUBLIC_IP},http://localhost#" .env
sed -i "s#^GIT_COMMIT=.*#GIT_COMMIT=$(git rev-parse --short HEAD)#" .env

echo "== 5/5 Build and start all containers"
sudo docker compose up -d --build
sudo docker compose ps
curl -fs http://localhost/api/health && echo
echo "CertiHR is running: http://${PUBLIC_IP}/   (API: http://${PUBLIC_IP}:8080/api/health)"
