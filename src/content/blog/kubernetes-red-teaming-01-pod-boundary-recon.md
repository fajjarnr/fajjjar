---
title: 'Kubernetes Red Teaming, Part 1: Recon from Inside a Compromised Pod'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'You have a shell inside a Pod. Before escaping anything, map the two directions out: up to the API server with the ServiceAccount token, or down to the host through the kernel boundary.'
authors: ['default']
layout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 1
---

You have a shell inside a compromised Pod. Resist the urge to run an escape
exploit immediately — first answer a cheaper question: *which way is out?*
From inside a container there are two directions. **Up**: talk to the
Kubernetes API server with the Pod's own credentials. **Down**: break through
the kernel boundary onto the worker node. Discovery exists to tell you which
of the two is actually open.

## A container is a Linux process

From an attacker's perspective, a web shell in a Pod is a process in a
restricted environment: namespaces limit what it can see, Linux capabilities
limit what it can do. The goal of the discovery phase — mapped under
*Discovery* in the
[MITRE ATT&CK Containers matrix](https://attack.mitre.org/matrices/enterprise/containers/) —
is to determine whether the useful path leads up to the control plane or down
to the host.

## Moving up: the ServiceAccount token

Every Pod receives credentials for its ServiceAccount under
`/var/run/secrets/kubernetes.io/serviceaccount/`. That token authenticates
the Pod to the API server, so it is the primary target for
[OWASP K02 — Overly Permissive Authorization](https://kubernetes-top10.owasp.org/):

```bash
TOKEN=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
NS=$(cat /var/run/secrets/kubernetes.io/serviceaccount/namespace)
curl -sk -H "Authorization: Bearer $TOKEN" \
  https://$KUBERNETES_SERVICE_HOST:$KUBERNETES_SERVICE_PORT/api/v1/namespaces/$NS/secrets
```

A `200` here changes the operation: you are no longer a process in a box, you
are an identity with API permissions. What that identity may do — read
Secrets, create Pods, bind roles — decides the rest of the engagement.

## Moving down: auditing the kernel boundary

The same shell can audit the cage itself, which is how you spot
[OWASP K01 — Insecure Workload Configurations](https://kubernetes-top10.owasp.org/)
without any external tooling:

```bash
grep CapEff /proc/self/status
mount | grep -vE 'overlay|tmpfs|proc|sysfs|cgroup'
find / -name "containerd.sock" -o -name "docker.sock" 2>/dev/null
```

`CapEff` is your effective capability bitmask: a full mask means the Pod runs
privileged-adjacent. Unexpected mounts — a `hostPath`, a runtime socket —
are doors in the floor of the container. Each one is a candidate escape
vector to test later, on purpose, rather than by accident.

> [!NOTE]
> Primary source: study the *Discovery* and *Privilege Escalation* tactics
> in the [MITRE ATT&CK® Containers Matrix](https://attack.mitre.org/matrices/enterprise/containers/)
> to see how the two directions above are mapped in real operations.

Next in this series: what `privileged: true` and `hostPID: true` actually
hand you, and how to turn them into a shell on the worker node.
