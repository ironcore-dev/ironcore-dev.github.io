# Lights-Out to Running Cluster

> [!TIP]
> Please help us improve this guide by opening issues for incorrect, unclear or missing
> instructions.

This guide describes an IronCore deployment in a cabled but lights-out data center (DC). If your DC
has multiple zones which you want to manage individually, the bare metal stack is deployed _per
zone_ and the IaaS (or other management on top) might span the zones. Following these steps, you
will

* install a management (mgmt) Cluster API (CAPI) cluster on dedicated nodes that backs the bare
  metal automation
* use the bare metal automation to discover all servers and make them usable
* put the IronCore IaaS layer on top for easy management of your server resources.

The installation consists of multiple steps that build on each other. You can omit steps if you
bring the system to the corresponding expected state yourself.

> [!IMPORTANT]
> This guide assumes familiarity with the IronCore project and core concepts.

[[toc]]

## 0. Prerequisites

### Hardware State

* Fully cabled zone/data center (DC). (A [reference setup](./reference-setup) is available).
* All nodes' BMCs must be connected to the OOB (out-of-band) network.
* All nodes must be connected to the in-band network.
* All nodes' BMCs must be powered, and the servers must initially be powered off.
* Three nodes hosting the CAPI cluster (from now on called "mgmt nodes") _additionally_ require a
  connection to the OOB network.
    * The OOB network is used by `FeDHCP` for node discovery through DHCP leases issued to BMCs (see
      the [bare-metal discovery documentation](/baremetal/architecture/discovery)).
* The BMC MAC addresses of all mgmt nodes must be known. IPAM is expected for address management;
  see the extended guide's [addressing conventions](/guides/mgmt-cluster-bootstrap#conventions) and
  [discovery configuration](/guides/mgmt-cluster-bootstrap#_6-2-update-discovery-configuration).

The following figure shows the mgmt node setup, including a second OOB interface in addition to the
BMC's OOB connection. In our setup, mgmt nodes are multi-homed on the in-band network for
redundancy.

```mermaid
flowchart TB
    OOB["OOB Switch"]

    subgraph NODE["Each Mgmt Node"]
        BMC["BMC Port"]
        OOBNIC["OOB NIC"]
        NIC1["NIC 1"]
        NIC2["NIC 2"]
    end

    subgraph IB["In-Band Network (10-100G)"]
        direction LR
        IB1["In-Band Switch 1"]
        IB2["In-Band Switch 2"]
    end

    OOB --> BMC
    OOB --> OOBNIC
    NIC1 --> IB1
    NIC2 --> IB2
```

### Network State

Here, an endpoint denotes an IP address and port tuple, not an `Endpoint` resource in the CAPI
cluster.

* OOB connectivity/reachability (everyone-to-everyone):
    * Each endpoint must be able to reach every other endpoint _on the OOB network_.
    * **Important:** The bootstrap step below requires BMCs on the OOB network to send DHCPv6
      requests to FeDHCP for server discovery. SLAAC alone cannot trigger discovery.
* In-band connectivity/reachability (everyone-to-everyone):
    * There are no strict requirements on routing protocols.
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
* Router rules prevent in-band-to-OOB reachability for security reasons.
    * Avoid OOB connectivity to the Internet where possible.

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

### Additional Prerequisite

The control plane (CP) deployed in this step uses DHCP through `FeDHCP` to discover servers. This
makes the deployment incompatible with data centers running another DHCP server. Bare-metal
automation can also be set up in other ways; see the [BMC-based discovery
documentation](/baremetal/architecture/discovery#bmc-based-discovery).

### Setting up the Bootstrap Node

Setting up the bootstrap node is currently a manual step. One of the mgmt nodes needs a manually
installed OS and network connectivity through both its OOB and in-band interfaces. For the CAPI
cluster, you also need a service prefix routed to the mgmt node. Additionally, the node must be
configurable through Ansible, i.e., it must permit SSH access and have `python3` installed.

In our setup, we boot our preferred Debian-based OS. Using FRR, we assign a routable IP address to
the `lo` interface and announce a service prefix for the CAPI cluster on the in-band network.

#### Expected state

* OOB link up
    * You should be able to ping BMCs.
* In-band link up
    * You should be able to ping powered-on in-band devices such as routers.
    * If an uplink is available, external destinations such as `example.org` should be reachable.
* Nodes may have two links of each type if dual-homed.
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
