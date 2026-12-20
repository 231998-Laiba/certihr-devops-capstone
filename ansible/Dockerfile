# Ansible "control node" in a container, for computers where Ansible is not installed (e.g. Windows).
# It contains the Docker CLI (needed by the community.docker.docker connection) and Ansible.
FROM docker:27-cli
RUN apk add --no-cache ansible   # Alpine's "ansible" package already includes the community.docker collection
WORKDIR /ansible
ENTRYPOINT ["ansible-playbook"]
