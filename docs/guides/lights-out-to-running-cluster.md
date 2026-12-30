# Lights-Out to Running Cluster

> [!TIP]
> Please open an issue for incorrect, unclear or missing instructions.
>
> Currently, the automation is tailored to a specific setup (see [prerequisites](#0-prerequisites)).
> Work towards making it agnostic is ongoing. If you experience difficulties with the automation,
> reach out to the [community](https://ironcore.dev/community/).

This guide describes an IronCore deployment in a cabled but lights-out data center (DC). If your DC
has multiple zones which you want to manage individually, the bare metal stack is deployed _per
zone_ and the IaaS (or other management on top) might span the zones. Following these steps, you
will

* install a management (mgmt) Cluster API (CAPI) cluster on dedicated nodes that backs the bare
  metal automation
* use the bare metal automation to discover all servers and make them usable
* put the IronCore IaaS layer on top for easy management of your server resources.

The installation consists of multiple steps that build on each other. You can omit steps if you
bring the system to the corresponding expected state yourself. If you follow this guide, the
IronCore components will be deployed in the versions described in the [extensive
guide](/guides/mgmt-cluster-bootstrap#versions-used-in-this-guide).

> [!IMPORTANT]
> This guide assumes familiarity with the IronCore project and core concepts.

[[toc]]

## 0. Prerequisites

### Hardware State

* Fully cabled zone/data center (DC). (A [reference setup](./reference-setup) is available).
* All nodes' BMCs must be connected to the OOB (out-of-band) network.
* All nodes must be connected to the in-band network.
* All nodes' BMCs must be powered, and the servers must initially be powered off.
* Three nodes hosting the CAPI cluster (from now on called "mgmt nodes") _additionally_ require two
  routed links into the OOB network.
    * The OOB network is used by `FeDHCP` for node discovery through DHCP leases issued to BMCs (see
      the [bare-metal discovery documentation](/baremetal/architecture/discovery)).
    * The dual-homing is currently mandated by the automation.
* The BMC MAC addresses of all mgmt nodes must be known. An IP address management system is expected
  for address management; see the extended guide's [addressing
  conventions](/guides/mgmt-cluster-bootstrap#conventions) and [discovery
  configuration](/guides/mgmt-cluster-bootstrap#_6-2-update-discovery-configuration).
* Firmware requirements:
    * **BMC firmware** must support DHCPv6 on the management interface, and it must be enabled.
      Server discovery is triggered by the BMC's DHCPv6 request; a BMC doing IPv4 DHCP or SLAAC only
      is silently ignored - no error shows up in the metal stack.
    * **Host firmware** must support UEFI HTTP Boot: provisioning net-boots the hosts over the
      in-band network. (iPXE is also supported, but out of scope for this guide.)
* Hostnames are meaningful: each server's name must follow `<type>-<zone>-<index>` (e.g.
  `mgmt-zone1-2`). First boot derives the node's BGP identity from it; arbitrary hostnames are not
  supported by the delivered automation.

The following figure shows the mgmt node setup: nodes are dual-homed on both the OOB and the in-band
network.

```mermaid
flowchart TB
    subgraph OOB["OOB Network"]
        direction LR
        OOB1["OOB Switch 1"]
        OOB2["OOB Switch 2"]
    end

    subgraph NODE["Each Mgmt Node"]
        BMC["BMC Port"]
        OOBNIC1["OOB NIC 1"]
        OOBNIC2["OOB NIC 2"]
        NIC1["NIC 1"]
        NIC2["NIC 2"]
    end

    subgraph IB["In-Band Network"]
        direction LR
        IB1["In-Band Switch 1"]
        IB2["In-Band Switch 2"]
    end

    OOB1 --> BMC
    OOB1 --> OOBNIC1
    OOB2 --> OOBNIC2
    NIC1 --> IB1
    NIC2 --> IB2
```

### Network State

Here, an endpoint denotes an IP address and port tuple, not an `Endpoint` resource in the CAPI
cluster.

* OOB connectivity/reachability (everyone-to-everyone):
    * Each endpoint must be able to reach every other endpoint _on the OOB network_.
    * **Important:** The bootstrap step below requires BMCs on the OOB network to send DHCPv6
      requests to `FeDHCP` for server discovery. SLAAC alone cannot trigger discovery.
    * `FeDHCP` hands out NTP servers to prevent BMCs' clocks drifting. For this, either public NTP
      servers (i.e., Internet reachability required) or internal ones are required. The NTP server
      can be set in a configuration file shipped with the Ansible roles. Note that an NTP server is
      required for TLS verification.
* In-band connectivity/reachability (everyone-to-everyone):
    * It must be possible to download images over the in-band network.
    * **Important:** Internet access is currently mandatory. The discovery/provisioning OCI image is
      pulled from `ghcr.io`, which requires IPv4 access. IPv6-only environments must provide IPv4
      egress, for example through DNS64 and NAT64.
* The BMC-facing and server-facing routed interfaces must relay DHCPv6 traffic to `FeDHCP`:
    * Relay OOB traffic to the external LoadBalancer address of `fedhcp-oob` on UDP port 547.
    * Relay in-band traffic to the external LoadBalancer address of the in-band `fedhcp` service on
      UDP port 547.
    * Both relay destinations and the return routes must be reachable, and firewall rules must
      permit the DHCPv6 relay traffic.
    * The `stateless` plugin used in this setup requires the relay's `link-address` to contain a
      valid `/80` prefix.
    * See the extended guide's [`FeDHCP`
      configuration](/guides/mgmt-cluster-bootstrap#_2-4-1-fedhcp) for the service addresses and
      ports.
* The reference implementation uses BGP unnumbered to peer hosts with both in-band and OOB fabric
  switches. Hosts announce their assigned prefix and Kubernetes' service prefix. A setup without BGP
  is possible but requires manual configuration of the fabric.

#### Example setup

* Leaf-spine architecture
* OOB routable addresses obtained via DHCP
    * BMCs obtain routable IPs only after `FeDHCP` is deployed during CAPI cluster bootstrapping.
      Before that, you should still be able to SSH to the BMCs using link-local addresses from the
      OOB switches.
    * SLAAC is disabled and may be enabled _temporarily only_ to reach or reboot BMCs for
      troubleshooting. Restore DHCPv6 before attempting discovery.
* The in-band network uses BGP unnumbered to the host.
* Both the OOB and in-band networks are IPv6-only.
* The zone edge is dual-stack.
    * IPv4 connectivity is required for external mirrors such as GitHub and `ghcr.io`.
    * DNS64 and NAT64 provide IPv4 egress for IPv6-only nodes.
* Both the OOB and in-band networks have access to the Internet and can reach public NTP servers.
* Router rules block unsolicited inbound traffic from other networks to the OOB network.

## 1. Bootstrapping CAPI Cluster

This step installs a self-managed CAPI cluster on the mgmt nodes. The CAPI cluster eventually
manages the servers (discovery, claiming, etc.) and runs the relevant operators (`metal-operator`,
`boot-operator`) as well as `FeDHCP`.

Each mgmt node is backed by a CAPI Machine resource, which the [IronCore Metal CAPI
provider](https://github.com/ironcore-dev/cluster-api-provider-ironcore-metal) translates into a
`metal-operator` `ServerClaim`, enabling lifecycle management such as updates and node rotation.

Since the mgmt nodes themselves should be discovered and claimed through the same mechanism, this is
a chicken-and-egg problem. It is solved as follows (see also the figure below):

1. First, a temporary bootstrapping cluster with the IronCore control-plane services is created on a
   manually installed "bootstrap" node.
1. Through the bare-metal automation the second mgmt server is discovered and a new (single-node)
   CAPI cluster is deployed on it.
1. Pivot by moving all resources from the bootstrap cluster to the new CAPI cluster running on the
   second mgmt node.
1. The bare-metal automation in the CAPI cluster discovers the original "bootstrap" and the
   third mgmt server.
1. CAPI is scaled up to the "mgmt-1" server (formerly "bootstrap") and "mgmt-3" server, forming a
   complete three-node cluster. (This step wipes the bootstrap server.)

The following figure provides an overview of the installation steps. Each step is implemented by one
or multiple Ansible roles and can be run after the initial bootstrap node has been installed (see
below). The figure distinguishes between the following node types:

* B = initial bootstrap node forming a temporary single-node cluster; it must be one of the mgmt
  nodes because it requires the OOB interface for `FeDHCP`.
* mgmt-x = final mgmt nodes forming the real CAPI cluster.

The initial bootstrap node B will be reused as mgmt node "mgmt-1" during the process.

```mermaid
flowchart TB
	classDef dashed stroke-dasharray: 5 5;

	subgraph S1["Initial bootstrap"]
		direction TB
		Ba["B"]
	end

	subgraph S2["Discover and install second node"]
		direction TB
		Bb["B"]
		M2a["mgmt-2"]
	end

	subgraph S3["Pivot - Move CAPI cluster to the second node"]
		direction TB
		Bc["B"]
		M2b["mgmt-2"]
		M3a["mgmt-3"]
	end

	subgraph S4["Scale-up - Discover, install and join other nodes"]
		direction TB
		M1b["mgmt-1"]
		M2c["mgmt-2"]
		M3b["mgmt-3"]
	end

	S1 ~~~ S2 ~~~ S3 ~~~ S4

	class M2a,M3a dashed;
```

### Additional Prerequisites

#### DHCP Requirements

This deployment uses separate `FeDHCP` instances on the OOB and in-band networks. `fedhcp-oob`
discovers servers through DHCPv6 requests from their BMCs, while the in-band `FeDHCP` instance
provides network configuration and the UEFI HTTP Boot URL to provisioning hosts.

For the DHCP-based discovery flow used in this guide, `FeDHCP` must be the only DHCPv6 service
serving the managed BMCs on the OOB network and provisioning hosts on the in-band network. Other
DHCP servers may coexist in the data center as long as they do not serve these clients.

If your environment cannot meet the OOB DHCP requirement, [BMC-based
discovery](/baremetal/architecture/discovery#bmc-based-discovery) provides an alternative outside
the procedure described here. It requires creating BMC resources directly and changes the discovery
and verification steps below. The separate in-band DHCP service remains necessary for automated
HTTP boot.

#### Inventory

The plays select hosts by pattern, not by individual name: bootstrap-related plays target
`management:&*-1` (group `management`, name ending in `-1`), the scale-up targets `management:&*-2`.
Your inventory must therefore:

* place the bootstrap node and the second mgmt node in a group hierarchy below `management`, with a
  per-zone group (matching `group_vars/<zone>.yml`) as its parent
* name the inventory entries `mgmt-<zone>-1` and `mgmt-<zone>-2` (aliases are fine - point
  `ansible_host` at the real host)
* _not_ include the third mgmt node; it joins through CAPI, not Ansible

Hosts matching no pattern are silently skipped, so a mismatched inventory results in
a run that does nothing.

#### Secrets (Ansible Vault)

The `bootstrap` and `scale-up` roles in `site.yml` validate that
`roles/scale-up/files/oob-mac-prefixes-<zone>.yaml` can be decrypted. Encrypt this file with
[Ansible Vault](https://docs.ansible.com/ansible/latest/vault_guide/index.html) before running
either role, and supply the Vault password with `--vault-password-file <path>` or
`--ask-vault-pass`. The roles fail if the password is missing or incorrect.

### Setting up the Bootstrap Node

Setting up the bootstrap node is currently a manual step. One of the mgmt nodes needs a manually
installed OS and network connectivity through both its OOB and in-band interfaces. For the CAPI
cluster, you also need a service prefix routed to the mgmt node.

Additionally, the node must be configurable through Ansible: it must be reachable from the machine
running the playbook via SSH (key-based, host key known), with a user permitted to `sudo`
(passwordless, or use `--ask-become-pass`). The installed OS must be Debian-based (the roles use
`apt`, `dpkg`, and `pkgs.k8s.io`), with `python3` and `python3-apt` installed. FRR must be installed
as well - see the network requirements below.

Use `mgmt-1` as the bootstrap node (see also the [inventory](#inventory)). A routable IP address
is assigned to its `lo` interface, and FRR announces the service prefix for the CAPI cluster on the
in-band network. Note that the announced service prefix must be the same for the bootstrap node and
the CAPI cluster afterwards. It cannot be changed in the "Pivot" step.

> [!WARNING]
> Provisioning wipes the first disk by PCI path. BMC virtual media (a remotely mounted ISO) can
> appear as that first device and be wiped - or hijack the boot order. Before the scale-up step
> reprovisions the original bootstrap node, unmount any virtual media you used for its manual OS
> installation.

Currently, for the automation to work, the bootstrap node's network identity must be set up like
this:

* FRR is installed and running with BGP unnumbered sessions established on both fabric links.
  Ansible neither installs nor configures FRR on the bootstrap node. It only reads and later
  modifies the existing config.
* `lo` carries the node's _only global_ `/128` (from its `/64` host prefix). The Kubernetes role
  auto-detects the _first global_ `/128` on the host as the API advertise address and `kubelet
  --node-ip` - any other `/128` present on the host could be picked instead, and a missing one
  leaves `kubeadm`'s advertise address empty.
* `frr.conf` announces the service range via a plain `network <service-range>/64` statement. The
  pivot step looks for exactly this line to withdraw the announcement before handing over to
  `mgmt-2`; a missing or differently formatted statement is skipped silently, and `mgmt-1` keeps
  announcing in parallel with `mgmt-2`.

#### Expected state

* OOB link(s) up
    * You should be able to ping BMCs.
* In-band link(s) up
    * You should be able to ping powered-on in-band devices such as routers.
    * If an uplink is available, external destinations such as `example.org` should be reachable.
* The Kubernetes service prefix is announced and routable.

### Run the Delivery Ansible Playbook

> [!IMPORTANT]
> The Ansible playbook is to be published soon. Until then, use the [extensive management cluster
> bootstrap guide](/guides/mgmt-cluster-bootstrap) for the manual installation.

Once published, you can run the full Ansible playbook in a single step. Discovering a management
node through bare-metal automation (performed once for each management host during setup) may
currently take hours. `FeDHCP` discovers nodes through DHCP lease requests from their BMCs. If a BMC
already has a lease, discovery can stall until that lease is renewed. Restart the BMC's networking
or reboot the BMC to trigger a new lease request immediately and unblock the discovery. There are
plans to automate this step in the future.

> [!NOTE]
> If a role makes no progress, refer to the respective extensive documentation. Some roles may take
> a while, for example when installing operating systems.

> [!WARNING]
> Familiarize yourself with Ansible, especially the `-l` parameter, to avoid running plays on
> unintended hosts.

If you decide not to run the Ansible playbook in a single step, for example for step-by-step
debugging, you may use the following tags to execute the steps individually:

* `--tag kubernetes`
    * Create a temporary Kubernetes cluster with `kubeadm`
      ([details](/guides/mgmt-cluster-bootstrap#phase-1-install-kubernetes-mgmt-1)).
* `--tag bootstrap`
    * Deploy the metal stack and [discover](/baremetal/architecture/discovery) the second mgmt node
      ([details](/guides/mgmt-cluster-bootstrap#phase-2-deploy-metal-stack-bootstrap-cluster)).
* `--tag capi-cluster`
    * Boot the second mgmt node and create the new CAPI cluster there
      ([details](/guides/mgmt-cluster-bootstrap#phase-3-create-capi-cluster)).
* `--tag capi-bootstrap`
    * Deploy required components to the new CAPI cluster
      ([details](/guides/mgmt-cluster-bootstrap#phase-4-deploy-metal-stack-on-capi-cluster)).
* `--tag pivot`
    * Move resources from the temporary CAPI cluster on the bootstrap node to the final CAPI cluster
      on the second node
      ([details](/guides/mgmt-cluster-bootstrap#phase-5-pivot-clusterctl-move)).
* `--tag scale-up`
    * Scale the CAPI cluster to all management servers, including the original bootstrap node
      ([details](/guides/mgmt-cluster-bootstrap#phase-6-scale-to-3-control-plane-nodes)).
    * Expect this to take up to 30 minutes per node joining the cluster.

### Verify CAPI Cluster

* The CAPI cluster is reachable.
* All pods are in `Running` state.
* All mgmt nodes are in `Ready` state.
* The `Cluster` CR has `Available=True` and `CP Available = 3`.

> [!NOTE]
> If a CAPI-provisioned node never joins the cluster, check the first-boot network setup on that
> node (`journalctl -u configure-frr.service`, via SSH or serial console). It fails loudly with the
> required and detected NIC link speeds if the hardware doesn't match what the automation expects.

## 2. Bare Metal Server Discovery

Now that the mgmt cluster is up, the compute/storage nodes can be discovered using bare-metal
automation. See the [bare-metal discovery documentation](/baremetal/architecture/discovery) for
details.

> [!IMPORTANT]
> If you did not follow the CAPI cluster bootstrapping above, you are responsible for deploying the
> bare-metal stack. Otherwise, all relevant components already run in the CAPI cluster.

`FeDHCP` discovers servers when it receives DHCPv6 requests from BMCs whose MAC addresses are
_configured_. Extend `FeDHCP`'s `metal-config-oob` ConfigMap in the `fedhcp` namespace with all BMC
MACs to discover, then restart `fedhcp-oob` for the configuration to take effect. Also ensure that
`metal-operator`'s `macdb` Secret in the `metal-operator-system` namespace contains the required
MAC-prefix and BMC credential configuration, and restart `metal-operator` after updating it. See
[Update discovery configuration](/guides/mgmt-cluster-bootstrap#_6-2-update-discovery-configuration)
for these structures and operations.

As noted above, you may need to restart BMC networking or reboot the BMCs to trigger new lease
requests.

> [!IMPORTANT]
> IronCore-specific OS images usually configure their network via FRR and announce a `/64` which
> must be assigned upfront using `metadata.metal.ironcore.dev/prefix`. For the mgmt nodes this has
> been done during the CAPI cluster setup. Depending on their use, nodes might also need `type`
> labels, e.g., `type=libvirt`.

### Verify Server Discovery

For every newly discovered compute/storage server, the `Endpoint`, `BMC`, and `Server` resources
exist and the `Server` resource is in `Available` state. Management servers claimed by CAPI are in
`Reserved` state instead; verify that their `ServerClaim` resources are `Bound`.

## 3. Install IaaS

Once the servers have been discovered, they can be put to use. The IaaS layer can be added to allow
claiming VMs, allocating storage volumes, and more.

> [!NOTE]
> Follow the [Lights-On for IaaS (Single-Zone) guide](./iaas-guide.md) to deploy the single-zone
> IaaS reference layer into the management cluster. Refer to the [IronCore IaaS
> documentation](/iaas/getting-started) for general setup and usage information.

Alternatively, the servers can be claimed for any other workload.
