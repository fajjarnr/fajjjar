---
title: 'Kubernetes Red Teaming, Bagian 1: Recon dari Dalam Pod yang Terkompromi'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Anda punya shell di dalam Pod yang terkompromi. Sebelum menjalankan exploit escape apa pun, petakan dulu dua arah keluarnya: ke atas menuju API server lewat token ServiceAccount, atau ke bawah menuju host menembus batas kernel.'
authors: ['default']
layout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 1
---

Anda punya shell di dalam Pod yang terkompromi. Tahan dulu hasrat menjalankan
exploit escape — jawab pertanyaan yang lebih murah: *yang mana jalan keluarnya?*
Dari dalam container ada dua arah. **Ke atas**: berbicara ke Kubernetes API
server memakai kredensial Pod itu sendiri. **Ke bawah**: menembus batas kernel
menuju worker node. Fase discovery ada untuk menentukan mana dari keduanya
yang benar-benar terbuka.

## Container adalah proses Linux

Dari sudut pandang penyerang, shell web di dalam Pod adalah sebuah proses di
lingkungan terbatas: namespaces membatasi apa yang bisa dilihat, Linux
capabilities membatasi apa yang bisa dilakukan. Tujuan fase discovery —
dipetakan di bawah taktik *Discovery* pada
[matriks MITRE ATT&CK Containers](https://attack.mitre.org/matrices/enterprise/containers/) —
adalah menentukan apakah jalur berguna itu bergerak ke atas menuju control
plane, atau ke bawah menuju host.

## Bergerak ke atas: token ServiceAccount

Setiap Pod menerima kredensial ServiceAccount-nya di
`/var/run/secrets/kubernetes.io/serviceaccount/`. Token itu yang
mengautentikasi Pod ke API server, membuatnya jadi target utama untuk
[OWASP K02 — Overly Permissive Authorization](https://kubernetes-top10.owasp.org/):

```bash
TOKEN=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
NS=$(cat /var/run/secrets/kubernetes.io/serviceaccount/namespace)
curl -sk -H "Authorization: Bearer $TOKEN" \
  https://$KUBERNETES_SERVICE_HOST:$KUBERNETES_SERVICE_PORT/api/v1/namespaces/$NS/secrets
```

Respons `200` di sini mengubah operasi: Anda bukan lagi sekadar proses di
dalam kotak, Anda adalah sebuah identitas dengan izin API. Apa yang boleh
dilakukan identitas itu — membaca Secrets, membuat Pod, mengikat Role —
menentukan sisa engagement.

## Bergerak ke bawah: audit batas kernel

Shell yang sama juga bisa mengaudit kandangnya sendiri, dan begitulah cara
menemukan
[OWASP K01 — Insecure Workload Configurations](https://kubernetes-top10.owasp.org/)
tanpa tooling eksternal apa pun:

```bash
grep CapEff /proc/self/status
mount | grep -vE 'overlay|tmpfs|proc|sysfs|cgroup'
find / -name "containerd.sock" -o -name "docker.sock" 2>/dev/null
```

`CapEff` adalah bitmask capability efektif Anda: mask penuh berarti Pod
berjalan nyaris privileged. Mount yang tidak biasa — `hostPath`, socket
runtime — adalah pintu di lantai container. Masing-masing adalah kandidat
vektor escape untuk diuji nanti, secara sengaja, bukan kebetulan.

> [!NOTE]
> Sumber utama: pelajari taktik *Discovery* dan *Privilege Escalation* pada
> [MITRE ATT&CK® Containers Matrix](https://attack.mitre.org/matrices/enterprise/containers/)
> untuk melihat bagaimana dua arah di atas dipetakan dalam operasi nyata.

Berikutnya di series ini: apa yang sebenarnya diberikan `privileged: true`
dan `hostPID: true`, dan bagaimana mengubahnya menjadi shell di worker node.
