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

TODO

## PoC: Key Rotation for Encrypted Volumes

_By: Daniel, ..._

TODO

## MachineSet

_By: Felix, ..._

TODO

## Confidential Compute

_By: Samira, Tao, ..._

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
