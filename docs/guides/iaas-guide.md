# Lights-Out for IaaS

This guide deploys a single-zone IronCore IaaS layer into an existing CAPI management cluster (for
zone setup, see this [guide](./lights-out-to-running-cluster.md)). CAPI provisions libvirt compute
hosts as workers in that cluster; the IaaS control plane, network components, and machine poollets
then run on the same cluster. See [alternative IaaS setups](#alternative-setups) for other
topologies.

> [!IMPORTANT]
> This is an opinionated, single-zone reference deployment, not a highly available production
> design.  The IaaS layer shares the management cluster’s failure domain, and the example uses
> non-replicated local storage for etcd. Adapt the hardware, network, and storage configuration
> before using it elsewhere.

[[toc]]

## Goal

After completion, you can create networks, network interfaces, virtual IPs, and `Machine` resources
(VMs).
Load balancers, Ceph-backed volumes, and further lifecycle integration require the additional
configuration described later.

## Artifacts

The artifacts described in this guide are published at [TODO](TODO link). Sensitive data is
stripped, some identifiers are anonymized. For each step in this guide, a directory contains the
relevant files. Run all `kubectl apply -k` commands from the artifacts root.

> [!WARNING]
> The artifacts provided for this guide contain configuration specific to our setup. It's the
> reader's responsibility to verify all files to fit their setup.

## Alternative Setups

### Set up IaaS without IronCore Bare-Metal Automation

The IaaS layer can be deployed into _any_ Kubernetes cluster. It is then the user's responsibility
to add the respective compute (and storage nodes, if available) to the cluster. Further, some
IronCore components are required, e.g., `metalbond`. It is out-of-scope to provide a full list of
requirements for this scenario.

### Set up IaaS into a self-hosted, dedicated cross-zone Kubernetes cluster

To decouple IaaS from a zone’s CAPI management cluster, it can run on a dedicated Kubernetes cluster
spanning multiple failure domains, e.g., zones. Besides managing that cluster’s highly available
node lifecycle, this topology requires cross-cluster connectivity and bootstrap credentials with
certificate rotation for remote components such as `apinetlet` and the poollets. These procedures
are outside the scope of this guide.

### Compute & Storage Nodes not Managed by Kubernetes

There are efforts ongoing to not add compute and storage nodes to the Kubernetes cluster but instead
run bootstrapped controllers as normal processes there.

## 0. Prerequisites

### General Requirements

* (Three-node) CAPI management cluster is healthy.
    * `metal-operator`, `cert-manager`, `boot-operator`, `metaldata`, CAPI, and the Metal CAPI
      provider are running.
* Intended IaaS servers are discovered and `Available` (bare metal `Server` state).
* Reader has administrative access to the management cluster.
* A default `StorageClass` is required for the IronCore and `ironcore-net` etcd `StatefulSet`
  resources. This guide installs `local-path-provisioner`; use suitable durable, replicated storage
  in production.
* Required GHCR/OCI images are reachable.

### Special IaaS Requirements

* At least one compute server is required; two are recommended to verify distributed networking.
* Compute hosts require suitable libvirt/KVM, NIC/SR-IOV, hugepage, and underlay capabilities. The
  reference expects two active 100 Gbit/s interfaces and configures 1800 × 1 GiB hugepages per
  compute host.
* Unique routed underlay prefixes per compute host
* Reachable MetalBond/router endpoint
* Public address prefixes configured for IaaS workloads
* Optional Ceph storage requires at least three storage servers with dedicated raw devices for a
  replicated cluster. See [Provision and install Ceph](#_5-1-provision-and-install-ceph).

## 1. Provision the IaaS worker nodes

Extend the existing CAPI cluster with a compute `MachineDeployment`:

> [!WARNING]
> Host provisioning erases the selected installation disk. Before applying the artifacts, adapt the
> disk selection, interface detection, IPv6/BGP settings, hugepages, and other host configuration to
> your hardware.

1. Label the selected `Server` resources, for example `type=libvirt` which is used throughout this
   guide. Additionally, they must be annotated with their `/64` prefix using
   `metadata.metal.ironcore.dev/prefix`.
1. Review and customize the `IroncoreMetalMachineTemplate`, including its server selector and worker
   image, and the `KubeadmConfigTemplate`, including:
    * persistent OS installation
    * FRR/BGP underlay configuration
    * hugepages
    * libvirt/QEMU/OVMF and Ceph client packages
    * provider users, groups, and directory permissions
    * compute node labels and taints
1. Apply the `MachineDeployment` and its dependencies: `kubectl apply -k 01-provisioning-compute`.
    * Verify: `kubectl get serverclaims,machines,nodes` shows `Bound` claims, provisioned machines,
      and the new nodes `Ready`. Check their labels and taints, and verify BGP and underlay routing
      before continuing.

If Ceph is required, add the storage `MachineDeployment` here; see the optional Ceph section for
details.

## 2. Install the IaaS control plane in the management cluster

Install in dependency order:

1. Install `local-path-provisioner` as the default `StorageClass` for etcd:
    * `kubectl apply -k 02.1-iaas-control-plane/local-path-provisioner`
    * Verify: `kubectl get storageclasses` shows a default `local-path` `StorageClass`. **This
      storage is neither replicated nor highly available; use suitable durable storage in
      production.**
1. Install the IronCore API, controllers, and etcd:
    * `kubectl apply -k 02.1-iaas-control-plane/ironcore`
    * Verify: `kubectl get pods -n ironcore-system` shows ready `ironcore-apiserver-*`,
      `ironcore-controller-manager-*`, and `ironcore-etcd-*` pods. `kubectl get apiservices` shows
      the IronCore compute, storage, networking, and IPAM APIs `Available`.
1. Create the `MachineClass` objects: `kubectl apply -k 02.2-iaas-config`.
    * Verify: `kubectl get machineclasses` lists the installed classes.
1. _Optional, only for Ceph:_ create the `VolumeClass` objects:
    * `kubectl apply -k 02.2-iaas-config/volume-classes`
    * Verify: `kubectl get volumeclasses` lists the expected classes.
1. Install the `ironcore-net` API, controllers, and etcd:
    * `kubectl apply -k 02.3-net-control-plane`
    * Verify: `kubectl get pods -n ironcore-net-system` shows ready `ironcore-net-apiserver-*`,
      `ironcore-net-controller-manager-*`, and `ironcore-net-etcd-*` pods.  `kubectl get
      apiservices` shows the `*.apinet.ironcore.dev` APIs `Available`.
1. Set the APINet namespace for the zone and start `apinetlet`:
    * `kubectl apply -k 02.4-apinet`
    * This deployment uses in-cluster access and extended `ServiceAccount` permissions, so no
      bootstrap kubeconfig `Secret` is required. When `apinetlet` accesses a remote `ironcore-net`
      API, use `--api-net-rotate-certificates` together with `--api-net-bootstrap-kubeconfig` and a
      mounted bootstrap kubeconfig `Secret` instead.
    * Verify: `kubectl get pods -n apinetlet-system` shows a ready `apinetlet-controller-manager-*`
      pod.

All components use the management cluster’s normal in-cluster access and RBAC. The guide does _not_
need the bootstrap-kubeconfig distribution machinery required for cross-zone IaaS deployments.

## 3. Install the network data plane

In this step, the data plane is deployed onto the compute nodes. The nodes should already carry
proper labels and taints as described in [provisioning the IaaS worker
nodes](#_1-provision-the-iaas-worker-nodes).

> [!Important]
> The `dpservice` customization is tailored to a reference setup with the following properties:
>
> * supported Mellanox mlx5_core hardware
> * two usable physical ports/PFs
> * SR-IOV support
> * eswitch/switchdev support
>
> Please adjust according to your setup.

Deploy onto the compute nodes:

1. Customize the `dpservice` overlay for your hardware and install it:
    * `kubectl apply -k 03.1-net-dpservice`
    * Verify before continuing: `kubectl get pods -n dpservice-system -o wide` shows one ready
      `dpservice-*` pod per compute node.
1. Before applying the next overlay, customize the compute-node selectors and tolerations, MetalBond
peer and router settings, and the `metalnetlet` zone name, zone label, and node selector. Ensure
`metalnetlet` only converts the intended Kubernetes nodes into APINet nodes, then install both:
    * `kubectl apply -k 03.2-net-metalnet`
    * Verify:
        * `kubectl api-resources --api-group=networking.metalnet.ironcore.dev` lists `networks`,
          `networkinterfaces`, and `loadbalancers`.
        * `kubectl get pods -n metalnet-system -o wide` shows one ready
          `metalnet-controller-manager-*` pod per compute node; `kubectl get pods -n
          metalnetlet-system` shows one ready `metalnetlet-controller-manager-*` pod.
        * `kubectl get nodes.core.apinet.ironcore.dev` lists one `<zone>.<node>` APINet node per
          compute node. Check their zone labels, MetalBond sessions, and underlay route exchange.

## 4. Install the libvirt provider

Customize the zone and provider settings, then deploy `libvirt-provider` and its `machinepoollet`
as a `DaemonSet` on compute nodes: `kubectl apply -k 04-libvirt`.

* One `MachinePool` per Kubernetes/compute node
* Node-specific provider IDs
* The `apinet` network-interface plugin
* Hugepage support
* Provider-side supported machine classes matching the global `MachineClass` definitions
* A consistent zone identifier

Because everything is in one cluster, standard component RBAC replaces the cross-cluster bootstrap
setup.

Verify: `kubectl get pods -n libvirt-provider-system -o wide` shows one ready
`libvirt-provider-controller-manager-*` pod per compute node. `kubectl describe machinepools` shows
one pool per node with `Ready=True` and the expected `availableMachineClasses`.

## 5. Optional: install Ceph-backed storage

This section has two clearly separated parts.

### 5.1 Provision and install Ceph

* Label intended servers as storage servers.
* Add a storage `MachineDeployment`, using three nodes for the replicated example.
* Install the Rook operator.
* Create a `CephCluster` with:
    * explicitly selected raw devices
    * three monitors
    * appropriate manager redundancy
    * host networking if required by the environment
    * storage-node placement and tolerations
    * replicated pools

Include a prominent warning about destructive disk selection.

Verify: `kubectl get cephclusters -A` shows the cluster ready and healthy. `kubectl get pods -A -o
wide` shows the expected monitor and OSD pods; check that compute nodes can reach the Ceph network.

### 5.2 Install `ceph-volume-provider`

* Create the RBD pool.
* Create a dedicated, pool-scoped Ceph client and keyring.
* Generate and securely store a unique key-encryption-key passphrase.
* Configure monitors, pool, client, and supported volume classes.
* Deploy `ceph-volume-provider` and its `volumepoollet` in the management cluster.

Verify: `kubectl get volumepools` shows the expected classes, and `kubectl get volumes` shows a
standalone volume `Available`. Attach a Ceph-backed root disk to a VM.

## 6. Install production lifecycle support

Deploy `pool-lifecycle-controller` in the same management cluster so CAPI compute-node deletion,
upgrades, and remediation coordinate with IronCore VM eviction.

This can come after initial bring-up, but should be described as required before production upgrades
or node replacement.

Verify: `kubectl get pods -A -o wide` shows a ready `pool-lifecycle-controller-*` pod.

## 7. End-to-end verification

Use a secure derivation of the ironcore-in-a-box example:

1. Create a `Network`, `NetworkInterface`, `VirtualIP`, and local-root-disk `Machine`.
1. Verify: `kubectl get networks,networkinterfaces,machines` shows `Available` networks and
   interfaces and a `Running` machine.
1. Connect with SSH using a user-provided key.
1. With two compute nodes, start two VMs on different pools and verify cross-hypervisor
   connectivity.
1. With Ceph, repeat using an ephemeral Ceph-backed root volume and verify an additional volume
   attachment.
1. Clean up the example and confirm volumes, interfaces, and VIPs are removed.
