---
title: 'Kubernetes Red Teaming, Bagian 2: Escape dari Container Privileged'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Dua flag yang mengubah arti di dalam container: hostPID membuka namespace host lewat nsenter, privileged membuka device host lewat mount. Cara kerjanya, dan apa yang didapat setelahnya.'
authors: ['default']
layout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 2
---

Bagian pertama berhenti di peta: token menuju API server, batas kernel
menuju host. Bagian ini berjalan ke bawah. Dua konfigurasi workload yang
salah — `hostPID: true` dan `privileged: true` — sama-sama membuka jalan ke
worker node. Di MITRE ATT&CK teknik ini tercatat sebagai
[T1611: Escape to Host](https://attack.mitre.org/techniques/T1611/).

## Skenario A: nsenter lewat hostPID

Kalau Pod memakai `hostPID: true` dan punya `CAP_SYS_ADMIN`, PID 1 di dalam
container bukan proses container — itu proses init milik worker node.
`nsenter` memanggil `setns()` untuk bergabung ke namespace host:

```bash
nsenter --target 1 --mount --uts --ipc --net --pid -- /bin/bash
```

Shell dari perintah itu berjalan di namespace host, di luar isolasi
container sepenuhnya. File host bisa dibaca, proses host terlihat, dan
perintah berjalan di node itu sendiri.

## Skenario B: mount block device lewat privileged

Tanpa `hostPID` pun, `privileged: true` sudah cukup berbahaya. Container
privileged melihat `/dev` milik host dan memegang `CAP_SYS_ADMIN` untuk
`mount()`. Block device node tinggal di-mount, lalu filesystem host terbuka:

```bash
lsblk
mkdir -p /mnt/host
mount /dev/sda1 /mnt/host
cat /mnt/host/etc/kubernetes/kubelet.conf
```

Isi `kubelet.conf` langsung terbaca dari sana. File itulah identitas node
untuk bicara ke API server.

## Setelah dapat worker node

Menguasai satu worker node membuka dua hal sekaligus: `kubelet.conf` untuk
identitas node di API server, dan isi `/var/lib/kubelet/pods/` — Secrets dari
semua Pod lain yang berjalan di node yang sama. Satu Pod yang ceroboh, satu
node ikut jatuh.

> [!NOTE]
> Sumber utama: pelajari detail
> [MITRE ATT&CK T1611: Escape to Host](https://attack.mitre.org/techniques/T1611/)
> dan dokumentasi resmi
> [Kubernetes Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
> soal batas antara konfigurasi `Restricted` dan `Privileged`.

Tapi escape ke bawah bukan satu-satunya jalan keluar. Bagian berikutnya
berbalik ke atas: token ServiceAccount dan eskalasi hak di API server sampai
`cluster-admin`.
