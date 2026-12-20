#!/usr/bin/env bash
# Creates the CertiHR server on AWS EC2 (free tier) from AWS CloudShell.
# Run in CloudShell (the >_ icon in the AWS console top bar):
#   curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-launch.sh | bash
# It is safe to run again: existing key pair / security group / instance are reused.
set -euo pipefail
NAME=certihr-server
KEY=certihr-key
SG_NAME=certihr-sg
# Public half of the SSH key (the private half stays on the developer's PC, never in git)
PUB_KEY="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGj2s6RNsVAS9E6s6022wXqgZfLA7z9Bg933RMjLaXdK certihr-ec2"

echo "== Region: ${AWS_REGION:-$(aws configure get region)}"

echo "== 1/5 SSH key pair $KEY"
if ! aws ec2 describe-key-pairs --key-names "$KEY" >/dev/null 2>&1; then
  aws ec2 import-key-pair --key-name "$KEY" --public-key-material "$(printf '%s' "$PUB_KEY" | base64 -w0)" >/dev/null
fi

echo "== 2/5 Security group $SG_NAME (22 SSH, 80 HTTP, 443 HTTPS, 8080 API)"
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
SG=$(aws ec2 describe-security-groups --filters Name=group-name,Values=$SG_NAME Name=vpc-id,Values=$VPC --query 'SecurityGroups[0].GroupId' --output text)
if [ "$SG" = "None" ]; then
  SG=$(aws ec2 create-security-group --group-name $SG_NAME --description "CertiHR web, API and SSH" --vpc-id "$VPC" --query GroupId --output text)
  for P in 22 80 443 8080; do
    aws ec2 authorize-security-group-ingress --group-id "$SG" --protocol tcp --port $P --cidr 0.0.0.0/0 >/dev/null
  done
fi
echo "   security group: $SG"

echo "== 3/5 Ubuntu 24.04 image and a free-tier instance type"
AMI=$(aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --query Parameter.Value --output text)
FREE=$(aws ec2 describe-instance-types --filters Name=free-tier-eligible,Values=true Name=processor-info.supported-architecture,Values=x86_64 --query 'InstanceTypes[].InstanceType' --output text)
TYPE=""
for T in t3.small t3.micro t2.micro; do echo "$FREE" | tr '\t' '\n' | grep -qx "$T" && { TYPE=$T; break; }; done
[ -n "$TYPE" ] || TYPE=$(echo "$FREE" | awk '{print $1}')
echo "   AMI $AMI, type $TYPE (free-tier eligible: $FREE)"

echo "== 4/5 Launch the instance (installs Docker and starts CertiHR on first boot)"
ID=$(aws ec2 describe-instances --filters Name=tag:Name,Values=$NAME Name=instance-state-name,Values=pending,running --query 'Reservations[0].Instances[0].InstanceId' --output text)
if [ "$ID" = "None" ]; then
  cat > /tmp/certihr-user-data.sh <<'UD'
#!/bin/bash
curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/ec2-setup.sh -o /home/ubuntu/ec2-setup.sh
chown ubuntu:ubuntu /home/ubuntu/ec2-setup.sh
sudo -u ubuntu -H bash /home/ubuntu/ec2-setup.sh https://github.com/231998-Laiba/certihr-devops-capstone.git > /var/log/certihr-setup.log 2>&1
UD
  ID=$(aws ec2 run-instances --image-id "$AMI" --instance-type "$TYPE" --key-name "$KEY" \
        --security-group-ids "$SG" --user-data file:///tmp/certihr-user-data.sh \
        --block-device-mappings '[{"DeviceName":"/dev/sda1","Ebs":{"VolumeSize":20,"VolumeType":"gp3","DeleteOnTermination":true}}]' \
        --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$NAME}]" \
        --query 'Instances[0].InstanceId' --output text)
fi
aws ec2 wait instance-running --instance-ids "$ID"

echo "== 5/5 Done"
IP=$(aws ec2 describe-instances --instance-ids "$ID" --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)
echo "   instance: $ID   type: $TYPE"
echo "   PUBLIC IP: $IP"
echo "   The app needs about 15-20 minutes on first boot (Docker install + image builds)."
echo "   Then open: http://$IP/"
