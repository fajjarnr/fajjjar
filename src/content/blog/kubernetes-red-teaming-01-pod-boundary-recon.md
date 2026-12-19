---
title: 'Kubernetes Red Teaming, Bagian 1: Dua Jalan Keluar dari Pod yang Terkompromi'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Dapat shell di Pod foothold? Jangan langsung escape. Petakan dulu dua jalan keluarnya: ke API server lewat token ServiceAccount, atau ke host lewat celah di batas kernel. Jalan di lab kind dari Bagian 0.'
authors: ['default']
postLayout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 1
---

Shell di dalam Pod `foothold` yang disiapkan di Bagian 0 adalah titik awal,
bukan hasil akhir. Cluster `redteam-lab` itu bisa berjalan di Windows, Linux,
atau macOS, dan semua perintah di bawah memakai context `kind-redteam-lab`
agar tidak nyasar ke cluster lain. Langkah berikutnya bukan langsung mencoba
escape, tapi memetakan dulu jalan keluarnya. Ada dua arah: ke atas, ke API
server memakai kredensial Pod itu sendiri; atau ke bawah, menembus isolasi
container menuju worker node. Fase discovery di sini murah dan cepat, semua
perintahnya jalan di shell Pod standar, termasuk busybox bawaan image minimal,
tanpa menginstal apa pun.

```mermaid
flowchart TB
  f["Foothold<br/>Bagian 0–1"]
  f --> api["Ke ATAS<br/>token SA"]
  f --> host["Ke BAWAH<br/>kernel dan runtime"]
  api --> a["Bagian 3, jalur A<br/>sudah admin"]
  api --> b["Bagian 3, jalur B<br/>bind + escalate"]
  api --> c["Bagian 3, jalur C<br/>Pod SA korban"]
  a --> adm["cluster-admin"]
  b --> adm
  c --> adm
  host --> p2["Bagian 2<br/>privileged"]
  host --> p4["Bagian 4<br/>hostPath / socket"]
  p2 --> node["Node worker<br/>kubelet.conf + token"]
  p4 --> node
  node --> lat["Bagian 5<br/>lateral T1550.001"]
```

## Container itu proses Linux biasa

Dari sudut pandang penyerang, shell di dalam Pod tidak lebih dari proses
Linux dalam lingkungan terbatas. Namespaces membatasi apa yang bisa dilihat
proses itu; capabilities membatasi apa yang bisa dilakukannya. [MITRE
ATT&CK Containers](https://attack.mitre.org/matrices/enterprise/containers/)
menempatkan pekerjaan memetakan batas ini di taktik *Discovery*: menentukan
apakah jalur berguna bergerak ke control plane lewat API, atau turun ke host.
Jawaban atas pertanyaan itu menentukan seluruh sisa engagement, jadi jangan
tebak, periksa.

## Jalur ke atas: token ServiceAccount

Setiap Pod otomatis menerima kredensial ServiceAccount di
`/var/run/secrets/kubernetes.io/serviceaccount/`. Token itulah yang dipakai
Pod untuk bicara ke API server, jadi token ini target utama
[OWASP K02: Overly Permissive Authorization](https://kubernetes-top10.owasp.org/):

```bash
TOKEN=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)
NS=$(cat /var/run/secrets/kubernetes.io/serviceaccount/namespace)
curl -sk -H "Authorization: Bearer $TOKEN" \
  https://$KUBERNETES_SERVICE_HOST:$KUBERNETES_SERVICE_PORT/api/v1/namespaces/$NS/secrets
```

Kalau responsnya `200`, situasinya berubah. Posisinya bukan lagi sekadar
proses di dalam container, melainkan identitas yang punya izin di API, bisa
membaca Secrets, membuat Pod, atau yang lebih parah. Respons `403` juga
informasi, bukan kegagalan total: token itu ada, hanya izinnya yang sempit.
Apa yang sebenarnya boleh dilakukan token tersebut, termasuk tiga jalur
naiknya sampai `cluster-admin`, dibedah di Bagian 3.

## Jalur ke bawah: audit batas kernel

Shell yang sama bisa dipakai mengaudit isolasi container itu sendiri. Dari
sini celah [OWASP K01: Insecure Workload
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

Contohnya begini: output `mount` di Pod biasa, opsi filesystem-nya disingkat:

```bash
overlay on / type overlay (rw,relatime,...)
proc on /proc type proc (rw,nosuid,nodev,noexec,relatime)
sysfs on /sys type sysfs (rw,nosuid,nodev,noexec,relatime)
tmpfs on /run/secrets/kubernetes.io/serviceaccount type tmpfs (rw,relatime,...)
/dev/sda1 on /host type ext4 (rw,relatime,...)
```

Empat baris pertama muncul di hampir semua Pod: filesystem container,
`proc`, `sysfs`, dan token ServiceAccount. Baris terakhir masalahnya. Block
device host ter-mount di `/host`, volume `hostPath` yang memuat root
filesystem node ke dalam container. Begitu baris seperti itu terlihat,
isolasi ke bawah praktis sudah tidak ada: file host bisa dibaca langsung,
tanpa `nsenter`, tanpa mount manual.

Bandingkan dengan hasil `find`: socket runtime di path yang tidak biasa,
`/var/run/docker.sock` atau `/run/containerd/containerd.sock`, adalah pintu
yang sama. Selama Pod aplikasi bisa bicara ke socket itu, siapa pun yang
memegang shell di Pod tersebut memegang kendali runtime node.

| Temuan | Bacaannya | Uji lanjutannya |
| --- | --- | --- |
| `CapEff` penuh (mask `000001ffffffffff`) | Pod berjalan nyaris privileged; semua capability umum aktif | Cek mount & device host, dua skenario di Bagian 2 terbuka |
| Mount `hostPath` dari root host, misalnya `/` atau `/etc` | Filesystem host terekspos langsung ke container | Baca file host lewat mount itu; tidak perlu exploit |
| Socket runtime terlihat (`docker.sock`, `containerd.sock`) | Siapa pun yang bisa bicara ke socket itu pada dasarnya mengendalikan node | Uji akses tulis ke socket dari shell |
| Mount hanya standar, `CapEff` kecil | Isolasi kernel tampak rapi | Fokus ke jalur ke atas; turun lewat kernel berarti cari celah lain |

Dua baris pertama adalah temuan paling berharga. Container yang privileged
atau me-mount root host pada dasarnya sudah setengah keluar, tinggal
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

```mermaid
flowchart TB
  sh["Shell di dalam container<br/>Pod foothold"]
  sh --> token["Triage token ServiceAccount<br/>can-i --list / SelfSubjectRulesReview"]
  sh --> kern["Audit batas kernel<br/>CapEff, mount, socket runtime"]
  token --> api{"Izin API luas?"}
  kern --> iso{"Isolasi longgar?"}
  api -->|"secrets, pods, bindings, verb *"| up["Ke ATAS<br/>API Server dan RBAC"]
  api -->|"hanya get pods"| alt["Cari jalur lain"]
  iso -->|"privileged, hostPID, hostPath, socket"| down["Ke BAWAH<br/>escape ke Worker Node (T1611)"]
  iso -->|"CapEff kecil, mount standar"| alt
```

Kalau jawaban pertama terbuka lebar, jalur ke atas biasanya lebih cepat dan
lebih senyap. Kalau mount host terbuka, jalur ke bawah nyaris gratis. Kalau
keduanya tertutup, foothold ini mungkin buntu, pindah ke Pod lain yang
konfigurasinya lebih ceroboh, bukan memaksa yang ini.

## Catatan dari sisi defender

Semua yang diperiksa di atas juga bisa dibaca terbalik. Pod Security
Standards profil `restricted` melarang `privileged`, `hostPID`, dan volume
`hostPath`. Audit log pembuatan Pod mencatat field-field itu, jadi Pod
berbahaya seharusnya terlihat sebelum berjalan, bukan sesudah. Untuk
workload yang tidak perlu bicara ke API server, token ServiceAccount bahkan
bisa dimatikan (`automountServiceAccountToken: false`) supaya jalur ke atas
ikut tertutup. Recon yang berhasil hampir selalu berarti satu dari kontrol
dasar itu memang tidak dipasang.

## Uji pemahaman

<details>
<summary>Langkah pertama dari foothold: coba escape ke host, petakan dua jalur keluarnya, atau hapus semua Secrets?</summary>

**Jawaban: petakan dua jalur keluarnya.** Discovery dulu: token ServiceAccount
menuju API server, `CapEff` dan mount menuju host. Tanpa peta itu, escape cuma
tebakan dan `403` membuang waktu.

</details>

<details>
<summary><code>mount</code> menunjukkan <code>/dev/sda1</code> terpasang di <code>/host</code>. Bacaannya: isolasi kernel masih rapat, filesystem host terekspos, atau socket runtime terbuka?</summary>

**Jawaban: filesystem host terekspos.** Volume `hostPath` memuat root
filesystem node ke dalam container, jadi file host bisa dibaca langsung tanpa
`nsenter` dan tanpa mount manual.

</details>

<details>
<summary><code>CapEff</code> kecil, mount standar, token cuma bisa <code>get pods</code>. Keputusannya: paksa nsenter ke PID 1, cari celah kernel lain, atau fokus ke jalur API?</summary>

**Jawaban: fokus ke jalur API.** Isolasi kernel tampak rapi, jadi enumerasi
izin token lebih murah daripada memaksa escape ke bawah.

</details>

> [!NOTE]
> Sumber utama: pelajari taktik *Discovery* dan *Privilege Escalation* di
> [MITRE ATT&CK® Containers Matrix](https://attack.mitre.org/matrices/enterprise/containers/)
> untuk melihat bagaimana dua arah di atas dipetakan dalam operasi nyata.

Bagian berikutnya: apa yang sebenarnya dibuka `privileged: true` dan
`hostPID: true`, dan cara memanfaatkannya sampai dapat shell di worker node.
