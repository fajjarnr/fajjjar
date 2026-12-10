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
discovery di sini murah dan cepat — semua perintahnya jalan di shell Pod
standar, termasuk busybox bawaan image minimal, tanpa menginstal apa pun.

## Container itu proses Linux biasa

Dari sudut pandang penyerang, shell di dalam Pod tidak lebih dari proses
Linux dalam lingkungan terbatas. Namespaces membatasi apa yang bisa dilihat
proses itu; capabilities membatasi apa yang bisa dilakukannya. [MITRE
ATT&CK Containers](https://attack.mitre.org/matrices/enterprise/containers/)
menempatkan pekerjaan memetakan batas ini di taktik *Discovery*: menentukan
apakah jalur berguna bergerak ke control plane lewat API, atau turun ke host.
Jawaban atas pertanyaan itu menentukan seluruh sisa engagement, jadi jangan
tebak — periksa.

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
membaca Secrets, membuat Pod, atau yang lebih parah. Respons `403` juga
informasi, bukan kegagalan total: token itu ada, hanya izinnya yang sempit.
Apa yang sebenarnya boleh dilakukan token tersebut — termasuk tiga jalur
naiknya sampai `cluster-admin` — dibedah di Bagian 3.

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

`CapEff` menunjukkan capability efektif proses. Mount yang tidak biasa juga
langsung terlihat setelah mount standar disaring keluar. Keduanya murah
diperiksa dan sering menentukan arah serangan berikutnya.

## Cara membaca hasil audit

Output mentah saja tidak cukup; yang penting cara membaca temuannya:

Contohnya begini — output `mount` di Pod biasa, opsi filesystem-nya disingkat:

```bash
overlay on / type overlay (rw,relatime,...)
proc on /proc type proc (rw,nosuid,nodev,noexec,relatime)
sysfs on /sys type sysfs (rw,nosuid,nodev,noexec,relatime)
tmpfs on /run/secrets/kubernetes.io/serviceaccount type tmpfs (rw,relatime,...)
/dev/sda1 on /host type ext4 (rw,relatime,...)
```

Empat baris pertama muncul di hampir semua Pod: filesystem container,
`proc`, `sysfs`, dan token ServiceAccount. Baris terakhir masalahnya. Block
device host ter-mount di `/host` — volume `hostPath` yang memuat root
filesystem node ke dalam container. Begitu baris seperti itu terlihat,
isolasi ke bawah praktis sudah tidak ada: file host bisa dibaca langsung,
tanpa `nsenter`, tanpa mount manual.

Bandingkan dengan hasil `find`: socket runtime di path yang tidak biasa —
`/var/run/docker.sock`, `/run/containerd/containerd.sock` — adalah pintu
yang sama. Selama Pod aplikasi bisa bicara ke socket itu, siapa pun yang
memegang shell di Pod tersebut memegang kendali runtime node.

| Temuan | Bacaannya | Uji lanjutannya |
| --- | --- | --- |
| `CapEff` penuh (mask `000001ffffffffff`) | Pod berjalan nyaris privileged; semua capability umum aktif | Cek mount & device host — dua skenario di Bagian 2 terbuka |
| Mount `hostPath` dari root host, misalnya `/` atau `/etc` | Filesystem host terekspos langsung ke container | Baca file host lewat mount itu; tidak perlu exploit |
| Socket runtime terlihat (`docker.sock`, `containerd.sock`) | Siapa pun yang bisa bicara ke socket itu pada dasarnya mengendalikan node | Uji akses tulis ke socket dari shell |
| Mount hanya standar, `CapEff` kecil | Isolasi kernel tampak rapi | Fokus ke jalur ke atas; turun lewat kernel berarti cari celah lain |

Dua baris pertama adalah temuan paling berharga. Container yang privileged
atau me-mount root host pada dasarnya sudah setengah keluar — tinggal
mengambil langkah yang disengaja, bukan menembus tembok apa pun.

## Dari temuan ke keputusan

Recon yang baik berakhir dengan keputusan, bukan daftar output. Empat
pertanyaan ini cukup untuk memilih arah:

1. Token ServiceAccount bisa apa? Baca Secrets saja, atau bisa membuat Pod
   dan mengikat Role?
2. `CapEff` memuat `CAP_SYS_ADMIN`? Tanpa itu, `nsenter` dan `mount()`
   ditolak kernel.
3. Ada mount host atau socket runtime yang terekspos?
4. Seberapa ketat admission di cluster ini? Pod Security Standards level
   `restricted` menolak konfigurasi berbahaya sejak awal.

Kalau jawaban pertama terbuka lebar, jalur ke atas biasanya lebih cepat dan
lebih senyap. Kalau mount host terbuka, jalur ke bawah nyaris gratis. Kalau
keduanya tertutup, foothold ini mungkin buntu — pindah ke Pod lain yang
konfigurasinya lebih ceroboh, bukan memaksa yang ini.

## Catatan dari sisi defender

Semua yang diperiksa di atas juga bisa dibaca terbalik. Pod Security
Standards profil `restricted` melarang `privileged`, `hostPID`, dan volume
`hostPath`. Audit log pembuatan Pod mencatat field-field itu, jadi Pod
berbahaya seharusnya terlihat sebelum berjalan — bukan sesudah. Untuk
workload yang tidak perlu bicara ke API server, token ServiceAccount bahkan
bisa dimatikan (`automountServiceAccountToken: false`) supaya jalur ke atas
ikut tertutup. Recon yang berhasil hampir selalu berarti satu dari kontrol
dasar itu memang tidak dipasang.

> [!NOTE]
> Sumber utama: pelajari taktik *Discovery* dan *Privilege Escalation* di
> [MITRE ATT&CK® Containers Matrix](https://attack.mitre.org/matrices/enterprise/containers/)
> untuk melihat bagaimana dua arah di atas dipetakan dalam operasi nyata.

Bagian berikutnya: apa yang sebenarnya dibuka `privileged: true` dan
`hostPID: true`, dan cara memanfaatkannya sampai dapat shell di worker node.
