---
title: 'Kubernetes Red Teaming, Bagian 2: Dua Flag yang Membuka Worker Node'
date: '2026-12-10'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Dua flag di Pod foothold Bagian 0: hostPID membuka namespace host lewat nsenter, privileged membuka device host lewat mount. Cara kerjanya, kenapa bisa gagal, dan apa yang didapat setelahnya.'
authors: ['default']
postLayout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 2
---

Bagian pertama berhenti di peta: token menuju API server, batas kernel
menuju host. Bagian ini berjalan ke bawah dari Pod `foothold` di cluster
`redteam-lab`, memakai context `kind-redteam-lab` yang disiapkan di Bagian 0
di Windows, Linux, atau macOS. Dua konfigurasi workload yang salah,
`hostPID: true` dan `privileged: true`, sama-sama membuka jalan ke worker
node. Di MITRE ATT&CK teknik ini tercatat sebagai
[T1611: Escape to Host](https://attack.mitre.org/techniques/T1611/).

```mermaid
flowchart TB
  pod["Pod foothold<br/>privileged: true"]
  pod -->|"hostPID: true<br/>+ CAP_SYS_ADMIN"| ns["nsenter --target 1"]
  pod -->|"tanpa hostPID<br/>/dev host + CAP_SYS_ADMIN"| blk["mount /dev/sda1 /mnt/host"]
  ns --> node["Namespace Worker Node"]
  blk --> node
  node --> kc["kubelet.conf<br/>identitas node"]
  node --> vk["/var/lib/kubelet/pods/<br/>token Pod lain"]
```

## Skenario A: nsenter lewat hostPID

Kalau Pod memakai `hostPID: true` dan punya `CAP_SYS_ADMIN`, PID 1 di dalam
container bukan proses container, itu proses init milik worker node.
`nsenter` memanggil `setns()` untuk bergabung ke namespace host:

```bash
nsenter --target 1 --mount --uts --ipc --net --pid -- /bin/bash
```

Shell dari perintah itu berjalan di namespace host, di luar isolasi
container sepenuhnya. File host bisa dibaca, proses host terlihat, dan
perintah berjalan di node itu sendiri.

Dua prasyarat yang sering terlewat: binary `nsenter` harus ada di image
penyerang. Image aplikasi minimal biasanya tidak membawanya, jadi tempur
dari image perkakas seperti `netshoot` jauh lebih mudah. Dan `setns()` ke
namespace host tetap butuh `CAP_SYS_ADMIN`; `hostPID` saja tanpa capability
itu hanya membuat proses host terlihat, bukan bisa dimasuki.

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

Nama device di contoh itu hanya contoh. Node NVMe memakai nama seperti
`nvme0n1p1`, node cloud bisa `vda` atau `sda`, makanya `lsblk` selalu di
langkah pertama. Yang menentukan bukan nama devicenya, melainkan dua hal:
container privileged sehingga `/dev` host terlihat, dan admission cluster
mengizinkan Pod seperti itu dibuat sejak awal.

## Kenapa escape bisa gagal

Kegagalan di jalur ini jarang misterius. Penyebab yang paling sering,
urutannya kira-kira begini:

- **Capability tidak ada.** `nsenter` dan `mount()` sama-sama butuh
  `CAP_SYS_ADMIN`. Pod dengan capability di-drop akan ditolak kernel dengan
  `operation not permitted`, persis untuk itulah capability itu ada.
- **Binary tidak tersedia.** Image aplikasi minimal sering tidak punya
  `nsenter` atau `lsblk`. Solusinya bukan exploit baru, melainkan image
  perkakas.
- **Nama device salah.** Mount ke device yang bukan root filesystem node
  hanya membuka partisi yang salah. `lsblk` dan `blkid` menjawab ini lebih
  cepat daripada menebak.
- **Admission menolak sejak awal.** Pod Security Standards level
  `restricted` melarang `privileged` dan `hostPID`. Di cluster seperti itu
  Pod-nya tidak pernah terbit. Bukan gagal di runtime, gagal di gerbang.

## Setelah dapat worker node

Menguasai satu worker node membuka dua hal sekaligus: `kubelet.conf` untuk
identitas node di API server, dan isi `/var/lib/kubelet/pods/`: Secrets dari
semua Pod lain yang berjalan di node yang sama. Satu Pod yang ceroboh, satu
node ikut jatuh.

## Sisi defender: menutup kedua skenario ini

Pencegahannya lebih murah daripada deteksinya. Profil Pod Security
`restricted` menolak `privileged`, `hostPID`, dan volume `hostPath` sebelum
Pod berjalan; profil `baseline` sudah melarang yang privileged. Audit log
pembuatan Pod mencatat field-field tersebut, jadi alert sederhana atas
`privileged: true`, `hostPID: true`, atau mount socket runtime akan
menangkap sebagian besar kasus sebelum dieksploitasi.

Untuk workload yang memang tidak butuh, prinsipnya lama dan sederhana:
capability seperlunya saja (`drop: ["ALL"]` lalu tambah yang dipakai),
jangan pernah mount `docker.sock` atau `containerd.sock` ke Pod aplikasi,
dan perlakukan satu node sebagai satu blast radius, sebanyak itu pula
seharusnya satu-satunya hal yang bisa disentuh satu Pod yang bocor.

## Deteksi runtime: menangkap yang lolos

Admission dan audit log menangkap niat; deteksi runtime menangkap perilaku.
Pod berbahaya yang terlanjur jalan, dibuat sebelum kebijakan dipasang
atau oleh admin yang salah klik, tetap harus ketahuan dari perilakunya.

Alat seperti Falco dan Tetragon memantau syscall dari node memakai eBPF.
Untuk dua skenario di artikel ini, sinyal perilakunya khas dan berisik:

- proses container memanggil `setns()` atau `unshare()`, upaya bergabung
  ke namespace lain;
- proses container memanggil `mount()` dengan source block device host,
  misalnya `/dev/sda1`;
- shell baru (`bash`, `sh`) muncul di container yang seharusnya tidak
  punya shell;
- proses container membaca path host di luar mount normalnya, seperti
  `/var/lib/kubelet/pods/` atau `/etc/kubernetes/`.

Daftar itu bukan tebakan: Falco membawa rule bawaan untuk perubahan
namespace dan shell di container, dan rule "`mount()` dari container"
mudah ditulis karena syscall tersebut nyaris tidak pernah sah untuk
workload aplikasi.

Respons setelah alert juga perlu disiapkan: cordon node, bunuh Pod-nya,
putar token ServiceAccount yang sempat tersentuh di node itu, lalu periksa
audit log API server untuk pemakaian identitas node dari `kubelet.conf` di
luar jam normal. Escape ke host adalah event sekali jalan, siapa yang
bergerak setelahnya jauh lebih penting daripada siapa yang pertama membuka
pintu.


## Uji pemahaman

<details>
<summary>Pod punya <code>hostPID: true</code> tapi capability di-drop. Hasilnya: proses host bisa dilihat, namespace host bisa dimasuki, atau device host langsung terbuka?</summary>

**Jawaban: proses host bisa dilihat.** `setns()` ke namespace host tetap butuh
`CAP_SYS_ADMIN`; `hostPID` saja hanya membuat proses node terlihat.

</details>

<details>
<summary>Container privileged tanpa <code>hostPID</code>. Jalur ke node-nya: nsenter ke PID host, mount block device host, atau baca socket API server?</summary>

**Jawaban: mount block device host.** Container privileged melihat `/dev`
host dan memegang `CAP_SYS_ADMIN` untuk `mount()`. Mulai dengan `lsblk`
supaya nama devicenya tidak ditebak.

</details>

<details>
<summary>Pod privileged ditolak admission. Di mana kegagalannya: kernel menolak mount itu, image tidak punya binary, atau gerbang admission menolak Pod?</summary>

**Jawaban: gerbang admission menolak Pod.** Pod Security Standards level
`restricted` melarang `privileged` dan `hostPID` sebelum Pod berjalan, jadi
tidak ada yang sempat gagal di runtime.

</details>

> [!NOTE]
> Sumber utama: pelajari detail
> [MITRE ATT&CK T1611: Escape to Host](https://attack.mitre.org/techniques/T1611/)
> dan dokumentasi resmi
> [Kubernetes Pod Security Standards](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
> soal batas antara konfigurasi `Restricted` dan `Privileged`.

Tapi escape ke bawah bukan satu-satunya jalan keluar. Bagian berikutnya
berbalik ke atas: token ServiceAccount dan eskalasi hak di API server sampai
`cluster-admin`.
