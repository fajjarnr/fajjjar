---
title: 'Kubernetes Red Teaming, Bagian 1: Recon dari Dalam Pod yang Terkompromi'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Dapat shell di dalam Pod? Jangan langsung escape. Petakan dulu dua jalan keluarnya: ke API server lewat token ServiceAccount, atau ke host lewat celah di batas kernel.'
authors: ['default']
layout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 1
---

Shell di dalam Pod yang terkompromi adalah titik awal, bukan hasil akhir.
Langkah berikutnya bukan langsung mencoba escape, tapi memetakan dulu jalan
keluarnya. Ada dua arah: ke atas, ke API server memakai kredensial Pod itu
sendiri; atau ke bawah, menembus isolasi container menuju worker node. Fase
discovery bertugas menjawab: arah mana yang terbuka?

## Container itu proses Linux biasa

Dari sudut pandang penyerang, shell di dalam Pod tidak lebih dari proses
Linux dalam lingkungan terbatas. Namespaces membatasi apa yang bisa dilihat
proses itu; capabilities membatasi apa yang bisa dilakukannya. [MITRE
ATT&CK Containers](https://attack.mitre.org/matrices/enterprise/containers/)
menempatkan pekerjaan memetakan batas ini di taktik *Discovery*: menentukan
apakah jalur berguna bergerak ke control plane lewat API, atau turun ke host.

## Jalur ke atas: token ServiceAccount

Setiap Pod otomatis menerima kredensial ServiceAccount di
`/var/run/secrets/kubernetes.io/serviceaccount/`. Token itulah yang dipakai
Pod untuk bicara ke API server, jadi token ini target utama
[OWASP K02 — Overly Permissive Authorization](https://kubernetes-top10.owasp.org/):

```bash
TOKEN=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
NS=$(cat /var/run/secrets/kubernetes.io/serviceaccount/namespace)
curl -sk -H "Authorization: Bearer $TOKEN" \
  https://$KUBERNETES_SERVICE_HOST:$KUBERNETES_SERVICE_PORT/api/v1/namespaces/$NS/secrets
```

Kalau responsnya `200`, situasinya berubah. Posisinya bukan lagi sekadar
proses di dalam container, melainkan identitas yang punya izin di API — bisa
membaca Secrets, membuat Pod, atau yang lebih parah. Izin itulah yang
menentukan langkah selanjutnya.

## Jalur ke bawah: audit batas kernel

Shell yang sama bisa dipakai mengaudit isolasi container itu sendiri. Dari
sini celah [OWASP K01 — Insecure Workload
Configurations](https://kubernetes-top10.owasp.org/) ketahuan tanpa tool
tambahan:

```bash
grep CapEff /proc/self/status
mount | grep -vE 'overlay|tmpfs|proc|sysfs|cgroup'
find / -name "containerd.sock" -o -name "docker.sock" 2>/dev/null
```

`CapEff` menunjukkan capability efektif proses. Mask penuh berarti Pod
nyaris privileged. Mount yang tidak biasa — `hostPath`, socket runtime —
itu pintu di lantai container: calon jalur escape yang tinggal diuji satu
per satu.

> [!NOTE]
> Sumber utama: pelajari taktik *Discovery* dan *Privilege Escalation* di
> [MITRE ATT&CK® Containers Matrix](https://attack.mitre.org/matrices/enterprise/containers/)
> untuk melihat bagaimana dua arah di atas dipetakan dalam operasi nyata.

Bagian berikutnya: apa yang sebenarnya dibuka `privileged: true` dan
`hostPID: true`, dan cara memanfaatkannya sampai dapat shell di worker node.
