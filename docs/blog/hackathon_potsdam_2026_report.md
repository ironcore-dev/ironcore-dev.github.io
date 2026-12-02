---
title: Report from the Hackathon in Potsdam November 2026
date: 2026-11-30
author: The IronCore Team
---

# Report from the Hackathon in Potsdam November 2026

The whole team participated in a hackathon in Potsdam from November 24 to 26, 2026. Over two and a
half days of hacking, we produced tangible results. The sections below summarize the topics we
worked on.

[[toc]]

## Lights-out Guide and Deployment Simplifications

_By: Damyan, Martin, 2x Max, Johannes_

Deploying IronCore in a data center (or a zone) is non-trivial and was not documented. To address
this, we reinstalled one of our zones from scratch and took notes throughout the process. The result
is a "Lights-Out to Running Cluster" guide, which will be published on the website soon. It first
describes the necessary prerequisites and then provides step-by-step installation instructions. Each
step ends with a verification section to confirm success.

During reinstallation, we identified several shortcomings and explored potential improvements in a
PoC:

* Bootstrapping the first management node is manual and error-prone work. In a PoC, we baked an OS
  image containing all tools and zone-specific configuration. Booting that image was sufficient to
  run the automated management cluster setup on top of it. No more manual intervention. In the
  future, baking and installation should be fully automated.
* Except for the first node installation mentioned above, the rest of the management cluster setup
  is automated. However, depending on the BMCs' IP lease state, it can take hours to complete.
  Currently, forcing the BMCs to renew their leases requires manual intervention. This should be
  integrated into the Ansible automation.

## From Single Switches to Fleets: Declarative Rollouts and Readiness for the Network Fabric

_By: Andreas, Hardik, Daniel,..._

TODO

## VM-Runtime Interface

_By: Axel_

IronCore currently has separate VM providers for libvirt and Cloud Hypervisor. Besides their
runtime-specific logic, both serve IRI and reconcile `Machines`. I explored whether this common work
could be implemented once in a future shared `provider-vm`, with runtime differences moved behind a
lower-level VM lifecycle interface.

The result is [vmx](https://github.com/ironcore-dev/vmx), a spike providing a common JSON-based VM
bundle, Go API, and CLI. It supports creating, starting, inspecting, attaching to, stopping, and
deleting VMs. Dedicated adapters translate these operations for QEMU and Cloud Hypervisor using
their native interfaces. I demonstrated the same VM bundle and lifecycle commands running with both
runtimes.

`vmx` is not itself an IRI provider or a replacement for the existing providers. The spike
demonstrates the common lifecycle mechanics and gives us a basis for evaluating the shared-provider
idea. Open questions include dynamic disk and network interface attachment, and whether the
potential reuse justifies the additional abstraction layer.

## PoC: Key Rotation for Encrypted Volumes

_By: Christian, Daniel, David, Max, Vitalii

IronCore offers support for creating encrypted `Volumes`. To enable it, one needs to provide a
secret and referemce it in the `Volume` object under `spec.encryption.secretRef`.

Once created, the `spec.encryption` field is immutable and it is impossible for the user to change
the encryption passphrase. It was the goal of this Hackathon to provide a PoC that allows rotation
of the encryption passphrase.

### Background

Internally, the `ceph-volume-provider` forwards this secret to Ceph.  After creating the Ceph image,
it is formatted to include a LUKS ([Linux Unified Key
Setup](https://gitlab.com/cryptsetup/cryptsetup)) header that contains the key used for encrypting
the data. This key is encrypted with the passphrase supplied in the secret referenced in the
`Volume`.

In order to rotate a `Volume`s passphrase, three operations are necessary

1. Create a new LUKS keyslot protected with the new passphrase by using the old passphrase to get
   the key
2. Ensure that the keyslot has been added
3. Delete the keyslot protected by the old passphrase and clear any leftover metadata and key
   material

Currently, the `librbd` library, used by `ceph-volume-provider` to interact with Ceph images,
provides none of the three methods required to carry out these operations.

### Hackathon

To make `ceph-volume-provider` capable of rotating encryption passphrases for `Volumes` the
following changes were implemented as part of the hackathon:

1. [IronCore](https://github.com/gonzolino/ironcore-ceph-provider/tree/key-rotation):
    * Make the `spec.encryption.secretRef` field in the `Volume` resource
      mutable
    * IronCore Runtime Interface (IRI): Add `RotateVolumeEncryptionKey` method
      to trigger the rotation process with a new passphrase
2. [Ceph](https://github.com/Greenpepper15/ceph/tree/wip-luks-rotation-poc):
   Extend `librbd` to expose the LUKS header of a Ceph image to allow
   modifications
3. [go-ceph](https://github.com/Greenpepper15/go-ceph/tree/luks-header-session):
   Add go bindings for the new methods added to `librbd`
4. [ceph-provider](https://github.com/gonzolino/ironcore-ceph-provider/tree/key-rotation):
   Implement the passphrase rotation based on the other changes

### Links

* [IEP-6: Storage Encryption](https://github.com/ironcore-dev/enhancements/blob/d82add877324d3b1a15f58f16db3b2152b37cffb/ieps/06-storage-encryption.md)
* [IEP-24: Volume Encryption Key Rotation](https://github.com/ironcore-dev/enhancements/blob/d82add877324d3b1a15f58f16db3b2152b37cffb/ieps/24-volume-encryption-key-rotation.md)

## MachineSet

_By: Felix, ..._

TODO

## Confidential Compute

_By: Samira, Tao_

A widely accepted solution to protect data while it is being used inside a VM is the use of Trusted
Execution Environments (TEEs). Hardware manufacturers offer the option of encrypting the data of a
VM when such data is loaded into the DRAM and only decrypting it when it is used inside the CPU.
Therefore, untrusted cloud providers or hypervisors are not able to inspect the memory as they could
in a standard cloud solution. Now, we are bringing this technology into IronCore, and we will
support confidential VMs.

We engaged in some discussions, defined the minimum functionality we need to offer users: the
ability to request confidential VMs and retrieve verifiable attestation evidence, in the form of
measurements signed by the hardware and firmware. Besides, we built a small PoC:

* We wrote a proposal that describes the changes that are needed in IronCore to bring confidential
  VMs to life without altering the way standard VMs are supported. The proposal also covers our next
  milestone: exposing the attestation measurements of such VMs so they can be verified by external
  parties.  [Read the enhancement proposal and share your
  feedback](https://github.com/ironcore-dev/enhancements/pull/76).
* On a TDX-capable machine, we built a small PoC where we configured everything manually, deployed a
  confidential VM, wrote the tools that allow us to expose the attestation measurements generated
  and signed by the trusted hardware and firmware, and ran the tools inside the VM. We ran the tools
  inside the VM and demonstrated the PoC live. Our next step is to work toward automating it for
  IronCore.
