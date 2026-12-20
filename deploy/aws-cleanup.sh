#!/usr/bin/env bash
# Removes everything aws-launch.sh created, so the AWS account costs nothing afterwards.
# Run in AWS CloudShell:
#   curl -fsSL https://raw.githubusercontent.com/231998-Laiba/certihr-devops-capstone/main/deploy/aws-cleanup.sh | bash
set -uo pipefail
IDS=$(aws ec2 describe-instances --filters Name=tag:Name,Values=certihr-server Name=instance-state-name,Values=pending,running,stopping,stopped --query 'Reservations[].Instances[].InstanceId' --output text)
if [ -n "$IDS" ]; then
  echo "== Terminating instance(s): $IDS (the 20 GB disk is deleted with it)"
  aws ec2 terminate-instances --instance-ids $IDS >/dev/null
  aws ec2 wait instance-terminated --instance-ids $IDS
fi
SG=$(aws ec2 describe-security-groups --filters Name=group-name,Values=certihr-sg --query 'SecurityGroups[0].GroupId' --output text)
[ "$SG" != "None" ] && echo "== Deleting security group $SG" && aws ec2 delete-security-group --group-id "$SG"
echo "== Deleting key pair certihr-key" && aws ec2 delete-key-pair --key-name certihr-key
echo "== Left in the account:"
aws ec2 describe-instances --filters Name=tag:Name,Values=certihr-server --query 'Reservations[].Instances[].[InstanceId,State.Name]' --output text
echo "Done. To close the whole AWS account: console > your name (top right) > Account > Close account."
