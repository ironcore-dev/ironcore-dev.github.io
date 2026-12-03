---
title: Report from the Potsdam Hackathon, November 2026
description: "Results from the November 2026 hackathon in Potsdam, covering IronCore deployment, networking, VM runtimes, storage, durable workloads, and confidential computing."
publishdate: 2026-12-02
authors:
  - name: Matus Taraba
    login: mTarabyte
  - name: Johannes Gloeckle
    login: johamster
tags:
  - hackathon
  - community-event
---

From November 24–26, 2026, our team was on-site at the SAP Innovation Center in Potsdam, working
alongside IPCEI-CIS partners and the NeoNephos Foundation community on open cloud infrastructure
based on IronCore. Over two and a half days, the focus was not only on the IronCore topics described
below but also on Open Component Model (OCM), Platform Mesh, sustainable data center operations,
and many other topics. This blog post summarizes the topics our team focused on during the
hackathon. A big thank-you to everyone in the community who participated and turned these ideas
into concrete action items for the future.

[[toc]]

## Lights-out Guide and Deployment Simplifications

_By: Damyan ([@damyan](https://github.com/damyan)), Martin ([@mkalcok](https://github.com/mkalcok)),
Max ([@maxmoehl](https://github.com/maxmoehl)), Johannes
([@johamster](https://github.com/johamster))_

Deploying IronCore in a data center (or a zone) is non-trivial and was not documented. To address
this, we reinstalled one of our zones from scratch and took notes throughout the process. The result
is a "Lights-Out to Running Cluster"
[guide](https://github.com/ironcore-dev/ironcore-dev.github.io/pull/163), which will be published on
the website soon. It first describes the necessary prerequisites and then provides step-by-step
installation instructions. Each step ends with a verification section to confirm success.

During reinstallation, we identified several shortcomings and explored potential improvements in a
PoC:

* Bootstrapping the first management node is manual and error-prone work. In a PoC, we baked an OS
  image containing all tools and zone-specific configuration. Booting that image was sufficient to
  launch the automated management cluster setup without further manual intervention. In the future,
  baking and installation should be fully automated.
* Except for the first node installation mentioned above, the rest of the management cluster setup
  is automated. However, depending on the BMCs' IP lease state, it can take hours to complete
  because server discovery relies on DHCP (re-)leases. Currently, forcing the BMCs to renew their
  leases requires manual intervention. This should be integrated into the Ansible automation.

## From Single Switches to Fleets: Declarative Rollouts and Readiness for the Network Fabric

_By: Andreas ([@afritzler](https://github.com/afritzler)), Hardik
([@hardikdr](https://github.com/hardikdr)), Daniel ([@Giluerre](https://github.com/Giluerre)), Axel
([@adracus](https://github.com/adracus))_

IronCore's network fabric uses immutable `Cell` resources to describe the configuration of
individual switches. Immutability keeps the object consumed by the `fabriclet` simple, but it also
means that a configuration change requires replacing the `Cell`. Doing this manually for a group of
switches is tedious and can interrupt too much of the fabric at once. We worked on two connected
problems: coordinating these updates across a fleet and determining when an updated switch is ready
again.

Before the hackathon, we outlined the broader goal in
[ironcore-dev/fabric#39](https://github.com/ironcore-dev/fabric/issues/39): bring the familiar Pod,
ReplicaSet, and Deployment pattern to switch configuration. The issue also covers keeping selected
cells alive, adopting orphaned instances, and exposing a device readiness endpoint. Our hackathon
work focused on the first version of declarative rollouts and the readiness checks used to gate
them.

The result is a first implementation of declarative rollouts in
[ironcore-dev/fabric#44](https://github.com/ironcore-dev/fabric/pull/44). It introduces three new
resources:

* `CellConfig` contains the desired configuration for one network device.
* `CellConfigInstance` represents a configuration revision and owns the corresponding `Cell`. Its
  `enabled` flag controls whether that `Cell` exists.
* `CellConfigRollout` selects `CellConfig` resources by label, manages their revisions, and controls
  how many devices may be unavailable during an update.

A configuration change produces a new revision instead of modifying an existing `Cell`. The rollout
controller enables the new instance and disables the previous one, while the instance controller
materializes or removes the immutable `Cell`. The `fabriclet` running on the switch then applies the
configuration as before. Rollout orchestration therefore stays separate from device-local
provisioning and does not need to talk to the switches directly.

The `maxUnavailable` setting limits how many selected devices can be unavailable at the same time.
For example, a rollout for two spine switches with `maxUnavailable: 1` updates them one after the
other. It waits for the first switch's `Cell` to become `Active` before starting the second. The
rollout status reports the desired, updated, available, and failed cells, and conditions expose the
overall progress and health. Previous revisions can be retained for rollback.

This also made the meaning of `Active` important. Previously, a successful provisioning run could be
enough to mark a `Cell` active even though the switch had not finished its subsequent reboot or
re-established its BGP sessions. We tightened the SONiC readiness checks: the switch must have
completed the provisioning reboot, every expected BGP neighbor must be `Established`, and the
required server VLAN interfaces must be up. A rollout can now wait for a device-level readiness
signal instead of treating a finished provisioning script as proof that the switch is operational.

## VM-Runtime Interface

_By: Axel ([@adracus](https://github.com/adracus))_

IronCore currently has separate VM providers for libvirt and Cloud Hypervisor. Besides their
runtime-specific logic, both serve IRI and reconcile `Machines`. I explored whether this common work
could be implemented once in a future shared `provider-vm`, with runtime differences moved behind a
lower-level VM lifecycle interface.

The result is `vmx`, a spike providing a common JSON-based VM bundle, Go API, and CLI. It supports
creating, starting, inspecting, attaching to, stopping, and deleting VMs. Dedicated adapters
translate these operations for QEMU and Cloud Hypervisor using their native interfaces. I
demonstrated the same VM bundle and lifecycle commands running with both runtimes.

`vmx` is not itself an IRI provider or a replacement for the existing providers. The spike
demonstrates the common lifecycle mechanics and gives us a basis for evaluating the shared-provider
idea. Open questions include dynamic disk and network interface attachment, and whether the
potential reuse justifies the additional abstraction layer.

## PoC: Key Rotation for Encrypted Volumes

_By: Christian ([@schucly](https://github.com/schucly)), Daniel
([@gonzolino](https://github.com/gonzolino)), David
([@Greenpepper15](https://github.com/Greenpepper15)), Max ([@maxmsap](https://github.com/maxmsap)),
Vitalii ([@linearrain](https://github.com/linearrain))_

IronCore offers support for creating encrypted `Volumes`. To enable it, one needs to provide a
`Secret` and reference it in the `Volume` object under `spec.encryption.secretRef`.

After a `Volume` is created, its `spec.encryption` field is immutable, so users cannot change the
encryption passphrase. The goal of this hackathon project was to create a PoC that supports rotating
that passphrase.

### Background

Internally, the `ceph-volume-provider` forwards this `Secret` to Ceph. After the Ceph image is
created, it is formatted to include a LUKS ([Linux Unified Key
Setup](https://gitlab.com/cryptsetup/cryptsetup)) header that contains the key used for encrypting
the data. This key is encrypted with the passphrase supplied in the `Secret` referenced in the
`Volume`.

In order to rotate a `Volume`'s passphrase, three operations are necessary:

1. Create a new LUKS keyslot protected with the new passphrase by using the old passphrase to get
   the key
1. Ensure that the keyslot has been added
1. Delete the keyslot protected by the old passphrase and clear any leftover metadata and key
   material

Currently, the `librbd` library, used by `ceph-volume-provider` to interact with Ceph images,
provides none of the three methods required to carry out these operations.

### Hackathon

To make `ceph-volume-provider` capable of rotating encryption passphrases for `Volumes`, the
following changes were implemented as part of the hackathon:

1. [IronCore](https://github.com/gonzolino/ironcore/tree/key-rotation):
    * Make the `spec.encryption.secretRef` field in the `Volume` resource
      mutable
    * IronCore Runtime Interface (IRI): Add `RotateVolumeEncryptionKey` method
      to trigger the rotation process with a new passphrase
1. [Ceph](https://github.com/Greenpepper15/ceph/tree/wip-luks-rotation-poc):
   Extend `librbd` to expose the LUKS header of a Ceph image to allow
   modifications
1. [go-ceph](https://github.com/Greenpepper15/go-ceph/tree/luks-header-session):
   Add Go bindings for the new methods added to `librbd`
1. [ceph-provider](https://github.com/gonzolino/ironcore-ceph-provider/tree/key-rotation):
   Implement the passphrase rotation based on the other changes

### Links

* [IEP-6: Storage Encryption](https://github.com/ironcore-dev/enhancements/blob/d82add877324d3b1a15f58f16db3b2152b37cffb/ieps/06-storage-encryption.md)
* [IEP-24: Volume Encryption Key Rotation](https://github.com/ironcore-dev/enhancements/blob/d82add877324d3b1a15f58f16db3b2152b37cffb/ieps/24-volume-encryption-key-rotation.md)

## MachineSet

_By: Shawn ([@shawnsarwar](https://github.com/shawnsarwar)), Benjamin
([@balpert89](https://github.com/balpert89)), Lukas ([@lukasfrank](https://github.com/lukasfrank)),
Felix ([@friegger](https://github.com/friegger))_

IronCore IaaS currently does not provide a built-in way to run durable VM workloads. When
`MachinePool`s are drained, the `Machine`s are deleted. Non-ephemeral `Volume`s and
`NetworkInterface`s stay behind. Users have to manually recreate such a `Machine` with the previous
`Volume` and `NetworkInterface`. This is especially problematic when there is no other entity, like
Gardener with IronCore provider extension, that would manage the `Machine`s.

During the hackathon, we aligned on the API for a yet-to-be-implemented `MachineSet`. It will keep a
requested number of VM workloads (members) running from one template. Each member keeps its data
disks and network identity when its backing `Machine` is recreated. The root disk is rebuilt from
the image. The new type will not be part of the aggregated IronCore API server, but a separate CRD
that can optionally be co-deployed with IronCore.

The alignment work from the hackathon resulted in an updated [enhancement
proposal](https://github.com/ironcore-dev/enhancements/pull/71).

## Confidential Compute

_By: Samira ([@SamiraBriongos](https://github.com/SamiraBriongos)), Tao
([@byteocean](https://github.com/byteocean))_

A widely accepted solution to protect data while it is being used inside a VM is the use of Trusted
Execution Environments (TEEs). Hardware manufacturers offer the option of encrypting the data of a
VM when such data is loaded into the DRAM and only decrypting it when it is used inside the CPU.
Therefore, untrusted cloud providers or hypervisors are not able to inspect the memory as they could
in a standard cloud solution. Now, we are bringing this technology into IronCore, and we will
support confidential VMs.

We engaged in some discussions and defined the minimum functionality we need to offer users: the
ability to request confidential VMs and retrieve verifiable attestation evidence, in the form of
measurements signed by the hardware and firmware. In addition, we built a small PoC:

* We wrote a proposal that describes the changes that are needed in IronCore to bring confidential
  VMs to life without altering the way standard VMs are supported. The proposal also covers our next
  milestone: exposing the attestation measurements of such VMs so they can be verified by external
  parties. [Read the enhancement proposal and share your
  feedback](https://github.com/ironcore-dev/enhancements/pull/76).
* On a machine supporting Intel® Trust Domain Extensions (TDX), we built a small PoC where we
  configured everything manually, deployed a confidential VM, wrote the tools that allow us to
  expose the attestation measurements generated and signed by the trusted hardware and firmware, and
  ran the tools inside the VM. We demonstrated the PoC live. Our next step is to work toward
  automating this process for IronCore.
