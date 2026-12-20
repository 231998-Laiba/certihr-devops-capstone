# Windows PowerShell helper: runs the Ansible playbook from a container (no local Ansible needed).
# Usage (from the repository root, with the stack running):   .\ansible\run.ps1
# The Docker socket is shared so the control container can "docker exec" into the CertiHR containers.
docker build -t certihr/ansible-control ./ansible
docker run --rm -e ANSIBLE_CONFIG=/ansible/ansible.cfg -v /var/run/docker.sock:/var/run/docker.sock -v "${PWD}/ansible:/ansible" certihr/ansible-control -i inventory.ini install_monitoring.yml
