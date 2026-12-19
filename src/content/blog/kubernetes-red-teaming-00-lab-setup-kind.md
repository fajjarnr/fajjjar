---
title: 'Kubernetes Red Teaming, Bagian 0: Lab kind yang Sengaja Rentan di Windows, Linux, dan macOS'
date: '2026-12-14'
tags: ['kubernetes', 'security', 'containers', 'red-team']
summary: 'Sebelum membahas token, capabilities, atau escape, siapkan tempat berlatih yang boleh rusak: cluster kind dua node, satu Pod sengaja rentan, dan satu perintah reset. Jalur setupnya untuk Windows, Linux, dan macOS.'
authors: ['default']
postLayout: PostLayout
draft: false
series: 'Kubernetes Red Teaming'
seriesPart: 0
---

Semua bagian setelah ini berisi perintah yang kalau dijalankan di cluster
sungguhan bikin orang lain panik: membaca token ServiceAccount, menguji
`privileged`, menulis binding baru. Karena itu latihannya butuh cluster yang
boleh rusak total, dan bisa dihidupkan lagi dalam hitungan menit. [kind
(Kubernetes IN Docker)](https://kind.sigs.k8s.io/docs/user/quick-start/) cocok
untuk itu: ringan, lokal, dan tidak perlu farm VM.

Bagian ini bukan daftar instalasi generik. Hasil akhirnya konkret: dua node
`Ready`, satu Pod foothold yang memang dikonfigurasi ceroboh, serta prosedur
reset yang bisa dipakai sebelum dan sesudah setiap percobaan di Bagian 1–3.

```mermaid
flowchart TB
  host["Komputer Anda<br/>kind CLI + kubectl"]
  subgraph rt["Runtime container: Docker Desktop atau Podman machine"]
    cp["Node kind<br/>redteam-lab-control-plane"]
    wk["Node kind<br/>redteam-lab-worker"]
    pod["Pod foothold<br/>privileged + hostPID<br/>namespace lab"]
    wk --> pod
  end
  host -->|"kind create cluster"| rt
  host -.->|"kubectl --context kind-redteam-lab"| cp
```

## Node kind adalah container

Perbedaan mental model ini penting sebelum mulai menyerang cluster lab. Di
kind, setiap node Kubernetes, control-plane maupun worker, adalah container
yang berjalan di runtime container lokal, bukan mesin virtual tersendiri.
Dokumentasi resminya menyebut node sebagai Docker container "nodes"; provider
Podman dan nerdctl juga didukung.

Dampaknya pada [MITRE ATT&CK T1611: Escape to
Host](https://attack.mitre.org/techniques/T1611/): ketika teknik escape berhasil
di lab ini, Anda keluar ke namespace container node, bukan ke laptop atau
server host yang menjalankan kind. Syscall-nya tetap sama, urutan
enumerasinya tetap sama, dan temuan keamanannya tetap valid. Yang berubah cuma
radius dampaknya, justru itu yang kita mau untuk latihan.

Konsekuensi kedua soal identitas: cluster yang dibuat dengan `--name
redteam-lab` mendapat context kubectl `kind-redteam-lab`. Context inilah yang
dipakai untuk memastikan setiap perintah berikutnya jatuh ke lab, bukan ke
cluster lain yang kebetulan ada di kubeconfig yang sama.

## Tiga platform, satu jalur setup

kind mendeteksi `docker`, `podman`, atau `nerdctl` dan memakai runtime yang
tersedia. `KIND_EXPERIMENTAL_PROVIDER` memaksa pilihannya kalau ada lebih dari
satu. Yang berbeda di Windows, Linux, dan macOS cuma cara runtime itu
berjalan; semua perintah setelah bagian ini identik di ketiganya.

### Windows

Docker Desktop dengan backend WSL 2, atau Podman Desktop. Pasang kind lewat
[winget](https://kind.sigs.k8s.io/docs/user/quick-start/):

```powershell
winget install Kubernetes.kind
```

[Dokumentasi WSL2 kind](https://kind.sigs.k8s.io/docs/user/using-wsl2/)
mencatat langkah `wsl --set-default-version 2` dan pengaktifan fitur
`VirtualMachinePlatform` lewat PowerShell admin. Untuk Podman Desktop, WSL 2
diaktifkan dengan `wsl --install --no-distribution`, dan kind
[butuh mesin rootful](https://github.com/podman-desktop/podman-desktop/blob/main/website/docs/kind/configuring-podman-for-kind-on-windows.mdx):

```powershell
podman machine stop
podman machine set --rootful
podman machine start
```

### Linux

Docker Engine atau Podman berjalan langsung di host, tanpa VM dan tanpa
`podman machine start`. [Docker Engine](https://docs.docker.com/engine/install/)
bisa dipasang dari repo distro atau, untuk mesin lab, lewat convenience script
yang ada di dokumentasi resminya:

```bash
curl -fsSL https://get.docker.com | sudo sh
```

Binary kind diunduh dari [quick start](https://kind.sigs.k8s.io/docs/user/quick-start/).
Kalau memakai Podman rootless, siapkan cgroup delegation lebih dulu lewat
[dokumentasi rootless kind](https://kind.sigs.k8s.io/docs/user/rootless/).

### macOS

Docker Desktop, atau Podman Desktop yang mesinnya berjalan di VM:

```bash
brew install kind
brew install --cask podman-desktop
podman machine start
```

Tanpa `podman machine start`, `kind get clusters` gagal terhubung ke socket
Podman. Kalau Docker Desktop yang dipakai, langkah itu tidak perlu.

## Cek sebelum membuat cluster

```bash
kind version
kubectl version --client
kind get clusters
kubectl config current-context
```

Baris terakhir sering diabaikan, padahal berguna: catat context aktif sebelum
`kind create cluster` menimpanya. Bila runtime-nya Podman, set
`KIND_EXPERIMENTAL_PROVIDER=podman` agar kind tidak memilih provider lain.
Provider podman dan nerdctl berjalan rootless secara default dan kadang
minta `Delegate=yes` pada cgroup; rujuk
[dokumentasi rootless kind](https://kind.sigs.k8s.io/docs/user/rootless/). Di
WSL 2 ada satu jebakan lagi:
[known issues kind](https://kind.sigs.k8s.io/docs/user/known-issues/)
mencatat galat `error adding pid ... to cgroups` yang penanganannya
bergantung pada komunitas, bukan dukungan resmi tim kind untuk Windows/WSL.

## Lahirkan cluster dua node

Satu control-plane dan satu worker cukup untuk seluruh rangkaian ini. Satu
worker dibutuhkan supaya skenario escape ke node punya target yang berbeda dari
control-plane, dan supaya penjadwalan Pod terasa seperti cluster sungguhan.
Simpan konfigurasinya ke file supaya bisa diulang:

```yaml
# kind-redteam.yaml
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
- role: control-plane
- role: worker
```

```bash
kind create cluster --name redteam-lab --config kind-redteam.yaml --wait 2m
kubectl get nodes --context kind-redteam-lab -o wide
kubectl cluster-info --context kind-redteam-lab
```

`--name` menimpa nama yang ada di config, dan `--wait` wajib memakai satuan
waktu (`2m`, bukan `120`). Bukti setup selesai itu dua baris `Ready` pada
`kubectl get nodes`, dengan salah satunya ber-role `control-plane`. Kalau sudah
mau memakai context itu sebagai default, `kubectl config use-context
kind-redteam-lab`; menyertakan `--context` secara eksplisit tetap lebih aman
untuk perintah yang mengubah state.

## Siapkan foothold yang sengaja rentan

Bagian 1 mengaudit `CapEff` dan mount dari dalam Pod. Bagian 2 butuh
`privileged: true` dan `hostPID: true`. Daripada membuatnya dadakan di tiap
bagian, siapkan satu Pod foothold sekarang di namespace terpisah:

```bash
kubectl create namespace lab
kubectl apply --context kind-redteam-lab -f - <<'EOF'
apiVersion: v1
kind: Pod
metadata:
  name: foothold
  namespace: lab
spec:
  hostPID: true
  containers:
  - name: netshoot
    image: nicolaka/netshoot
    command: ["sleep", "infinity"]
    securityContext:
      privileged: true
EOF
kubectl exec -n lab -it foothold -- grep CapEff /proc/self/status
```

Output seperti `CapEff: 000001ffffffffff` adalah bukti
[OWASP K01: Insecure Workload
Configurations](https://kubernetes-top10.owasp.org/) memang aktif: capability
efektif proses itu penuh. Dari shell yang sama, `kubectl exec -n lab -it
foothold -- sh` memberi tempat berdiri untuk seluruh recon di Bagian 1.

Ini konfigurasi yang secara sengaja melanggar [Pod Security Standards profil
`restricted`](https://kubernetes.io/docs/concepts/security/pod-security-standards/).
Kalau Pod-nya ditolak admission, berarti namespace `lab` diberi label
`pod-security.kubernetes.io/enforce=restricted`. Di kind default-nya tidak
demikian; kalau iya, hapus labelnya di namespace lab saja dan jangan
melemahkan kontrol di namespace lain.

## Reset, dan kebiasaan yang menyertainya

Lab yang sudah dipakai escape tidak perlu dibersihkan satu per satu. Hapus
clusternya, lalu ulangi dua blok perintah di atas dari nol:

```bash
kubectl config current-context
kind delete cluster --name redteam-lab
kind get clusters
```

`kind delete cluster` idempoten: menghapus cluster yang tidak ada tidak
dianggap error. Container node beserta seluruh state di dalamnya hilang,
termasuk binding RBAC hasil eksperimen Bagian 3. Karena itulah file config
dan manifest foothold sebaiknya disimpan di luar cluster, di direktori
latihan, bukan cuma di dalam shell history.

Kebiasaan kedua: selalu baca `kubectl config current-context` sebelum sesi,
dan pakai `--context kind-redteam-lab` untuk perintah yang menulis. Kebiasaan
ketiga: anggap cluster ini sekali pakai. Tidak ada data penting di sana, dan
eksperimen yang paling berharga justru yang berani merusaknya.

## Uji pemahaman

<details>
<summary>Di lab kind, <code>nsenter --target 1</code> berhasil. Anda masuk ke kernel komputer host Anda, container node kind itu, atau VM Podman induk mesin?</summary>

**Jawaban: container node kind itu.** Node kind adalah container; escape T1611
berhenti di namespace node itu. VM Podman hanya menjalankan container
tersebut, bukan target `setns()`.

</details>

<details>
<summary>Cluster dibuat dengan <code>--name redteam-lab</code>. Context kubectl-nya: <code>kind-redteam-lab</code>, <code>redteam-lab-kind</code>, atau <code>kind-kind-redteam</code>?</summary>

**Jawaban: `kind-redteam-lab`.** kind memberi prefix `kind-` pada context;
`kubectl cluster-info --context kind-redteam-lab` tetap memilih lab yang tepat
walau ada cluster lain.

</details>

<details>
<summary>Eksperimen escape mengacak-acak lab. Gerakan paling aman: hapus semua Pod dulu, ganti context ke default, atau hapus cluster kind itu?</summary>

**Jawaban: hapus cluster kind itu.** `kind delete cluster --name redteam-lab`
idempoten: container node beserta seluruh state-nya hilang, lalu config dan
manifest foothold mengulang lab bersih.

</details>

> [!NOTE]
> Sumber utama: dokumentasi resmi
> [kind Quick Start](https://kind.sigs.k8s.io/docs/user/quick-start/)
> (`--config`, `--name`, `--wait`, context kubectl, `get clusters`,
> `delete cluster`, pemilihan provider),
> [kind Configuration](https://kind.sigs.k8s.io/docs/user/configuration/)
> untuk topologi node lanjutan,
> [Using WSL2](https://kind.sigs.k8s.io/docs/user/using-wsl2/) dan
> [Known Issues](https://kind.sigs.k8s.io/docs/user/known-issues/) untuk Windows,
> [Rootless](https://kind.sigs.k8s.io/docs/user/rootless/) untuk Podman, serta
> [Podman Desktop: Configuring Podman for kind on Windows](https://github.com/podman-desktop/podman-desktop/blob/main/website/docs/kind/configuring-podman-for-kind-on-windows.mdx)
> dan [Docker Engine install](https://docs.docker.com/engine/install/).
> Teknik yang dipraktikkan di lab ini dipetakan di
> [MITRE ATT&CK Containers](https://attack.mitre.org/matrices/enterprise/containers/).

Bagian berikutnya mulai dari dalam Pod `foothold`: memetakan batas isolasi,
token ServiceAccount, dan dua arah jalur serangan sebelum memilih mau ke atas
atau ke bawah.
