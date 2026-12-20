---
name: forge-docker-containerization
description: Design secure multi-stage Dockerfiles, Docker Compose development stacks, non-root containers, healthchecks, and optimal image layer caching.
license: MIT
metadata:
  maintainer: FORGE
  category: devops
  tags: docker,dockerfile,containers,compose,devops
---

# FORGE Docker Containerization

## Use this skill when

- Writing or optimizing a `Dockerfile` or `.dockerignore`
- Configuring multi-service `docker-compose.yml` environments with healthchecks
- Reducing container image size or hardening runtime user privileges

## Do not use this skill when

- Editing Kubernetes manifests without Docker image concerns

## Workflow

1. Inspect application runtime requirements, lockfiles, and build outputs.
2. Add a tight `.dockerignore` excluding `.git`, `node_modules`, build caches, and local `.env` secrets.
3. Use multi-stage builds separating build toolchains from a minimal runtime base image.
4. Pin base image digests or minor tags, run as a non-root UID, and define explicit `HEALTHCHECK` probes.
5. Verify image build reproducibility and startup readiness locally without embedding credentials in layers.
