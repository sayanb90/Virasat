# Postgres's own tools, and age (https://age-encryption.org) to lock what
# they write. Built and run by deploy/docker-compose.yml.
FROM postgres:16
RUN apt-get update && apt-get install -y --no-install-recommends age && rm -rf /var/lib/apt/lists/*
