# Nevo Test Drive Service — Hosting Guide

The service is two stateless containers (`nevo-api`, `nevo-ui`) and one managed PostgreSQL 16 database. The containers scale horizontally without code changes. The only constraint is PostgreSQL connection count — see [Connection Pooling](#connection-pooling).

Never self-host PostgreSQL on the application VM. The durability guarantees any managed offering provides would take months to reproduce correctly, and the operational cost is never justified for a system of this size.

**Pick one tier before building your pipeline.** Switching options later means re-architecting ingress, secrets management, and possibly your DNS setup.

---

## When to Use Each Option

| Option | Replicas | Monthly cost (est.) | Best fit |
|--------|----------|---------------------|----------|
| [A — Kubernetes](#option-a--kubernetes) | 20+ | Cluster overhead + nodes | Only if K8s already exists in your infrastructure |
| [B — Managed containers](#option-b--managed-container-services) | 5–100+ | Pay-per-use (scales to zero on GCP) | Default choice for most teams |
| [C — Two-VM Setup](#option-c--two-vm-setup-proxy--app) | 1–5 | $20–50 (2 VMs) + managed DB | Early-stage, cost-constrained, proof-of-concept |

**Do not adopt Kubernetes for this service alone.** Option B handles hundreds of replicas with zero cluster management, built-in TLS, and native connection pooling on every major cloud. The operational overhead of K8s is only worth it if you're already running it for other services.

---

## Option A — Kubernetes

**Use when**: Your organisation already operates a Kubernetes cluster (EKS, GKE, AKS) and this service is one workload among many. If you're standing up K8s specifically for this service, use Option B instead.

```mermaid
flowchart LR
    client(Client)
    cdn(CDN\nnevo-ui)
    clb(Cloud Load Balancer\nALB / GCP LB / App Gateway)
    ingress(Ingress Controller)
    svc(nevo-api Service)
    pods(Pods ×2–10\nHPA)
    db[(Managed\nPostgreSQL)]

    client -->|static assets| cdn
    client -->|/api/*| clb
    clb --> ingress
    ingress --> svc
    svc --> pods
    pods --> db
```

**Key components**

- **nevo-ui**: Prefer a CDN (S3 + CloudFront, GCS + Cloud CDN, Azure Blob + CDN) over a pod.
- **HPA**: min 2 replicas, max 10, target CPU 70%.
- **Health probes**: liveness on `/healthz`, readiness on `/readyz`.

---

## Option B — Managed Container Services

**Use when**: You want production-grade hosting without managing infrastructure. All three clouds give you managed TLS, autoscaling, and built-in connection pooling — no PgBouncer needed regardless of replica count.

### AWS

```mermaid
flowchart LR
    client(Client)
    r53(Route 53)
    cf(CloudFront\nnevo-ui)
    s3(S3\ndist/)
    alb(Application\nLoad Balancer)
    ecs(ECS Fargate\n≥2 tasks)
    proxy(RDS Proxy\nconnection pool)
    db[(RDS PostgreSQL 16\nMulti-AZ)]

    client -->|static| r53 --> cf --> s3
    client -->|/api/*| r53 --> alb --> ecs --> proxy --> db
```

ECS Fargate behind an ALB; RDS Proxy handles connection pooling at any replica count.

### GCP

```mermaid
flowchart LR
    client(Client)
    dns(Cloud DNS)
    cdn(Cloud CDN\nnevo-ui)
    gcs(GCS\ndist/)
    lb(Cloud Load\nBalancer HTTPS)
    run(Cloud Run\nnevo-api)
    proxy(Cloud SQL\nAuth Proxy)
    db[(Cloud SQL\nPostgreSQL 16 HA)]

    client -->|static| dns --> cdn --> gcs
    client -->|/api/*| dns --> lb --> run --> proxy --> db
```

Cloud Run scales to zero; Cloud SQL Auth Proxy uses IAM auth — no DB password in env.

### Azure

```mermaid
flowchart LR
    client(Client)
    dns(Azure DNS)
    cdn(Azure CDN\nnevo-ui)
    blob(Blob Storage\ndist/)
    agw(Application Gateway\nWAF v2)
    app(App Service\ncontainer ≥2)
    db[(Azure DB for PG\nFlexible Server)]

    client -->|static| dns --> cdn --> blob
    client -->|/api/*| dns --> agw --> app --> db
```

App Service container; Azure DB for PostgreSQL Flexible Server has a built-in PgBouncer toggle in the portal.

---

## Option C — Two-VM Setup (Proxy + App)

**Use when**: You need the lowest possible cost or want full control over the stack. Two small VMs cost $20–50/month. Outgrow this when you need > 5 replicas, blue/green deploys, or multi-region.

The reverse proxy and the application run on separate machines. The App VM has no public IP — it sits on a private/internal network and is reachable only from the Proxy VM. A Traefik sidecar inside the Docker Compose stack handles load balancing across replicas, so all containers share the same port and you scale by adding replicas rather than managing port assignments.

```mermaid
flowchart LR
    client(Client\nHTTPS :443)

    subgraph public ["Public Network"]
        proxy(Proxy VM\nNginx :80/:443)
    end

    subgraph app_vm ["App VM — internal network only"]
        subgraph compose ["Docker Compose"]
            traefik(traefik\n:3000)
            api1(nevo-api\nreplica 1)
            api2(nevo-api\nreplica 2)
        end
    end

    db[(Managed PostgreSQL\nprivate network)]

    client --> proxy
    proxy -->|internal net| traefik
    traefik --> api1
    traefik --> api2
    api1 --> db
    api2 --> db
```

- Proxy VM handles TLS and serves nevo-ui static files; no application code runs here.
- App VM has no public IP — accessible only from Proxy VM over the internal network.
- Traefik sidecar inside Docker Compose load-balances across nevo-api replicas; all containers share one port.
- Firewall: Proxy VM accepts 80/443 from internet only; App VM accepts only traffic from Proxy VM.

---

## Environment Variables

### Required

| Variable | Example |
|----------|---------|
| `DATABASE_URL` | `postgres://user:pass@host/nevo` |
| `NODE_ENV` | `production` |
| `LOG_LEVEL` | `info` |

### Optional

| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `3000` | Set per-container in VM option (3001, 3002) |
| `SLOT_GRANULARITY_MINUTES` | `15` | Must match existing reservations data |
| `REPOSITORY_IMPLEMENTATION` | `postgres-slot-lock` | Do not change in production |
| `CORS_ORIGINS` | _(empty)_ | Comma-separated allowed origins; empty = allow all (dev only) |

Never commit secrets. Use the platform's secret store.

---

## Health Checks

**`GET /healthz`** → `200 { "status": "ok", "uptime": <seconds> }`

Liveness probe. Never touches the database. Response time < 5ms. Use for load balancer health pings and K8s liveness probes.

**`GET /readyz`** → `200 { "status": "ok", "db": "connected" }` | `503 { "status": "degraded", "db": "unreachable" }`

Readiness probe. Runs `SELECT 1`. Use for K8s readiness probes (removes pod from rotation while DB is unreachable without restarting it) and uptime monitoring.

**Never use `/readyz` as a liveness probe.** A transient DB blip would trigger pod restarts on healthy instances.

---

## Connection Pooling

Each `nevo-api` instance holds up to 10 Postgres connections (pg driver default).

| Replicas | Total connections | Action |
|----------|-------------------|--------|
| 2 | 20 | None |
| 5 | 50 | None |
| 10 | 100 | Add PgBouncer (at the limit) |
| 20 | 200 | PgBouncer mandatory |
| 100 | 1000 | PgBouncer → ~20 actual DB connections |

**Managed alternatives that replace PgBouncer entirely**: RDS Proxy (AWS), Cloud SQL Auth Proxy (GCP), Azure Database for PostgreSQL Flexible Server built-in PgBouncer (Azure). On Option B you don't need to configure this yourself.

---

## Observability & APM

### Structured Logging

`nevo-api` uses [Pino](https://github.com/pinojs/pino) — every log line is JSON. In production, ship stdout to your aggregator.

| Platform | Aggregator |
|----------|-----------|
| AWS | CloudWatch Logs (ECS log driver: `awslogs`) |
| GCP | Cloud Logging (Cloud Run emits automatically) |
| Azure | Azure Monitor / Log Analytics |
| Cloud-agnostic | Grafana Loki, Elastic (ELK), Datadog |

Key fields to index for querying: `level`, `reqId`, `method`, `url`, `statusCode`, `responseTime`, `vehicleId`, `errorCode`.

### Distributed Tracing

Instrument with the [OpenTelemetry Node.js SDK](https://opentelemetry.io/docs/languages/js/) and export via OTLP. Propagate the `traceparent` header so widget → API spans correlate in your trace backend.

| Platform | Backend |
|----------|---------|
| AWS | X-Ray (ADOT sidecar on Fargate, zero config) |
| GCP | Cloud Trace (auto-instrumented on Cloud Run) |
| Azure | Azure Monitor Application Insights |
| Cloud-agnostic | Datadog APM, New Relic, Grafana Tempo |

### Metrics — RED Method

Instrument these three signals per endpoint (`/api/availability`, `/api/reservations`):

- **Rate**: requests/sec
- **Errors**: 4xx (split business errors: 409/422 from unexpected 4xx) vs 5xx
- **Duration**: P50, P95, P99

**Additional DB metric to expose**: connection pool wait time. A rising wait time is the leading indicator of pool exhaustion — it will appear minutes before 5xx errors do.

### Alerting

**Page on**:
- `/readyz` returning 503 for > 30 seconds (DB unreachable)
- 5xx error rate > 1% over a 5-minute window
- DB connection pool wait time > 50ms sustained

**Do not alert on**:
- 422 spikes — slot contention under concurrent load is expected and handled correctly by the booking logic
- 409 responses — idempotency replay is expected behaviour

---

## Operational Runbook

### Monitoring Signals

| Signal | Likely cause | Action |
|--------|-------------|--------|
| `/healthz` non-200 | Process crashed | Container restart (handled automatically by `restart: unless-stopped` / K8s liveness) |
| `/readyz` 503 | DB unreachable | **Do not restart the app.** Investigate DB connectivity and connection pool exhaustion |
| Reservation 422 spike | Slot contention under load | Expected — no action unless SLA requires it |
| Reservation 5xx spike | DB pool exhausted or DB down | Check pool wait time metric; add PgBouncer or investigate DB |
| P99 latency > 500ms sustained | Pool exhaustion or slow query | Check DB connection wait time before scaling API replicas |

