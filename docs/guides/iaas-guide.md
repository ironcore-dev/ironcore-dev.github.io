# Lights-On for IaaS (Single-Zone)

This guide deploys the IronCore IaaS layer into an existing single-zone CAPI management cluster
(see also the [zone setup guide](./lights-out-to-running-cluster.md)). CAPI provisions libvirt
compute hosts and optionally storage hosts as workers in that cluster. The IaaS control plane,
network components, and machine poollets then run on the same cluster. See [alternative IaaS
setups](#alternative-setups) for other topologies.

> [!IMPORTANT]
> This is an opinionated, single-zone reference deployment, not a highly available production
> design! The IaaS layer shares the management cluster’s failure domain, and this example uses
> non-replicated local storage for etcd. Adapt the hardware, network, and storage configuration
> before using it elsewhere.

[[toc]]

## Goal

After completing the core deployment, you can create networks, network interfaces, virtual IPs, load
balancers, and `Machine` resources (VMs). Optional sections cover Ceph-backed volumes and production
lifecycle integration.

## Artifacts

The artifacts described in this guide will be published at https://github.com/ironcore-dev/. For
each step in this guide, a directory contains the relevant files. Run all `kubectl kustomize` and
`kubectl apply -k` commands from the artifacts root without changing into the individual overlay
directories.

> [!WARNING]
> The artifacts provided for this guide are setup specific. It is the reader's responsibility to
> verify that all `Kustomization` resources fit the setup. This includes cluster name, zone, network
> prefix, router endpoint, node selector, host image, disk selector, hugepage allocation, and more.

> [!NOTE]
> All components use the management cluster’s normal in-cluster access and role-based access control
> (RBAC). The guide _omits_ the bootstrap kubeconfig distribution machinery required for cross-zone
> IaaS deployments.

## Alternative Setups

### Set up IaaS without IronCore Bare-Metal Automation

The IaaS layer can be deployed into _any_ Kubernetes cluster. It is then the user's responsibility
to add the respective compute and storage nodes, if available, to the cluster. Additional IronCore
components, such as MetalBond, are also required. It is out of scope to provide a full list of
requirements for this scenario. For reference, see [IronCore in a
Box](https://github.com/ironcore-dev/ironcore-in-a-box) which deploys the IaaS layer into a `kind`
cluster (usually used for development).

### Set up IaaS in a self-hosted, dedicated cross-zone Kubernetes cluster

To decouple IaaS from a zone’s CAPI management cluster, run it on a dedicated Kubernetes cluster
with a highly available control plane spanning multiple failure domains, such as zones. You are
responsible for provisioning and operating this additional cluster, including node upgrades,
replacement, and recovery. You must also provide cross-cluster connectivity and manage bootstrap
credentials and certificate rotation for remote components such as `apinetlet` and the poollets.
These procedures are outside the scope of this guide.

## 0. Prerequisites

### General Requirements

* A healthy CAPI management cluster.
    * `metal-operator`, `cert-manager`, `boot-operator`, `metaldata`, CAPI, and the [Metal CAPI
      provider](https://github.com/ironcore-dev/cluster-api-provider-ironcore-metal) are running.
* Intended IaaS servers (both compute and storage) are discovered and `Available` (bare metal
  `Server` state).
* The reader has administrative access to the management cluster.
* A default `StorageClass` is required for the `ironcore` and `ironcore-net` etcd `StatefulSet`
  resources. This guide installs `local-path-provisioner`. **Use suitable durable, replicated
  storage in production.**
* Required GitHub Container Registry (GHCR)/Open Container Initiative (OCI) images and the remote
  Kustomize sources are reachable.

### Special IaaS Requirements

* At least one compute server is required. Two or more are recommended to verify distributed
  networking.
* Compute hosts require suitable libvirt/KVM and NIC/SR-IOV hardware, hugepages, and IPv6/BGP
  connectivity to the data-center underlay. The reference configures FRRouting (FRR)/eBGP over two
  active 100 Gbit/s interfaces, uses a 9100-byte MTU, and allocates 1800 × 1 GiB hugepages per host.
  Adapt these settings to the available hardware and fabric.
* Each compute host requires a unique routed IPv6 `/64` prefix, advertised to the underlay through
  BGP.
* A reachable MetalBond/router endpoint.
* One or more routable public IPv4 and/or IPv6 prefixes from which `ironcore-net` allocates external
  addresses for `VirtualIP` resources. Configure them using the server's `--public-prefix` arguments
  and ensure that their addresses are routable in your environment.
* Optional Ceph storage requires at least three storage servers with dedicated raw devices. The
  reference storage `MachineDeployment` in [Provision Ceph storage
  workers](#_5-1-provision-ceph-storage-workers) requests three workers. Customize this count for
  the available hardware and failure-domain layout.
    * The reference Ceph monitor and manager placement also requires at least three schedulable
      management-cluster control-plane nodes: its three monitors cannot share nodes. For smaller
      management clusters, customize the Ceph monitor/manager counts and placement before
      continuing.

## 1. Provision the IaaS worker nodes

> [!WARNING]
> Host provisioning erases the selected installation disk. Before applying the artifacts, adapt the
> disk selection, interface detection, IPv6/BGP settings, hugepages, and other host configuration to
> your hardware.

Extend the existing CAPI cluster with a compute `MachineDeployment`:

1. Label the selected `Server` resources, for example `type=libvirt`, which is used throughout this
   guide. Additionally, annotate them with their `/64` prefix using
   `metadata.metal.ironcore.dev/prefix`.

   Repeat for each selected compute server:

   ```sh
   kubectl label servers.metal.ironcore.dev <server-name> type=libvirt --overwrite
   kubectl annotate servers.metal.ironcore.dev <server-name> \
     metadata.metal.ironcore.dev/prefix=<unique-host-/64-prefix> --overwrite
   ```

1. Review and customize the `IroncoreMetalMachineTemplate`, including its server selector and worker
   image, and the `KubeadmConfigTemplate`, including:

    * persistent OS installation
    * FRR/BGP underlay configuration
    * hugepages
    * libvirt/QEMU/Open Virtual Machine Firmware (OVMF) and Ceph client packages
    * provider users, groups, and directory permissions
    * compute node labels and taints

1. Render and inspect the overlay before applying it:

   ```sh
   kubectl kustomize 01-provisioning-compute
   ```

1. Apply the `MachineDeployment` and its dependencies:

   ```sh
   kubectl apply -k 01-provisioning-compute
   ```

1. Verify the complete CAPI provisioning chain:

   ```sh
   kubectl -n capi-provider-ironcore-metal-system \
     get serverclaims.metal.ironcore.dev,machinedeployments.cluster.x-k8s.io,machines.cluster.x-k8s.io

   kubectl get nodes -l 'node-role.kubernetes.io/libvirt=' \
     -o custom-columns='NAME:.metadata.name,READY:.status.conditions[?(@.type=="Ready")].status,LABELS:.metadata.labels,TAINTS:.spec.taints'

   # Repeat until the count equals the compute MachineDeployment's desired replica count.
   kubectl get nodes -l 'node-role.kubernetes.io/libvirt=' --no-headers | wc -l

   # The readiness wait is only meaningful once all desired node objects exist.
   kubectl wait --for=condition=Ready nodes \
     -l 'node-role.kubernetes.io/libvirt=' --timeout=30m
   ```

   Expected results:

    * every intended `ServerClaim` is `Bound`
    * every CAPI `Machine` has the expected `status.nodeRef`
    * exactly the intended nodes carry the libvirt role label and taint
    * all selected nodes are `Ready`

   At host level, verify underlay network connectivity using the operational tools appropriate for
   the environment. Do not continue until the expected underlay routes are present.

If Ceph is required, add the storage `MachineDeployment` as described in the optional Ceph section.

## 2. Install the IaaS control plane in the management cluster

Install the components in the following dependency order.

> [!IMPORTANT]
> A successful `kubectl apply` is not a readiness check. Complete each verification before
> continuing.

1. Install `local-path-provisioner` as the default `StorageClass` for etcd:

   ```sh
   kubectl apply -k 02.1-iaas-control-plane/local-path-provisioner

   # Verification
   kubectl -n local-path-storage rollout status deployment/local-path-provisioner
   kubectl get storageclasses.storage.k8s.io
   ```

   Verify that `local-path` is marked `(default)` and that no unintended second default
   `StorageClass` exists. **This storage is neither replicated nor highly available. Use suitable
   durable storage in production.**

1. Install the IronCore API, controllers, and etcd:

   ```sh
   kubectl apply -k 02.1-iaas-control-plane/ironcore

   # Verification
   kubectl -n ironcore-system wait --for=condition=Ready \
     certificate/ironcore-apiserver-cert \
     certificate/ironcore-apiserver-machinepoollet-client \
     --timeout=5m

   kubectl -n ironcore-system rollout status statefulset/ironcore-etcd
   kubectl -n ironcore-system rollout status deployment/ironcore-apiserver
   kubectl -n ironcore-system rollout status deployment/ironcore-controller-manager
   kubectl -n ironcore-system get pvc

   kubectl wait --for=condition=Available \
     apiservice/v1alpha1.core.ironcore.dev \
     apiservice/v1alpha1.compute.ironcore.dev \
     apiservice/v1alpha1.storage.ironcore.dev \
     apiservice/v1alpha1.networking.ironcore.dev \
     apiservice/v1alpha1.ipam.ironcore.dev \
     --timeout=5m
   ```

   Verify that all etcd `PersistentVolumeClaim` resources (PVC) are `Bound`, all rollouts complete,
   and every listed aggregated API is `Available=True`.

1. Customize and install the `ironcore-net` API, controllers, and etcd:

    * Set the required public IPv4/IPv6 prefixes in
      `02.2-net-control-plane/ironcore-net/add-server-args.yaml`.
    * Set the APINet zone namespace in
      `02.2-net-control-plane/ironcore-net/ironcore-net-<zone>/`.

   Apply and verify:

   ```sh
   kubectl apply -k 02.2-net-control-plane

   # Verification
   kubectl -n ironcore-net-system rollout status statefulset/ironcore-net-etcd
   kubectl -n ironcore-net-system rollout status deployment/ironcore-net-apiserver
   kubectl -n ironcore-net-system rollout status deployment/ironcore-net-controller-manager
   kubectl -n ironcore-net-system get pvc

   kubectl wait --for=condition=Available \
     apiservice/v1alpha1.core.apinet.ironcore.dev --timeout=5m
   ```

   Verify that the rollouts have completed, the PVC is `Bound`, and that the aggregated API is
   `Available`. Additionally, verify that the zone namespace exists (`ironcore-net-<zone>`), and the
   APINet API resources are deployed:

   ```sh
   kubectl get namespaces
   kubectl api-resources --api-group=core.apinet.ironcore.dev
   ```

1. Configure and start `apinetlet`:

    * Set `--api-net-namespace` in `02.3-apinet/apinetlet/add-manager-args.yaml` to the zone
      namespace created by the previous overlay.
    * Review the in-cluster `ServiceAccount` permissions in
      `02.3-apinet/apinetlet/service-account-rbac.yaml`.

   Apply and verify:

   ```sh
   kubectl apply -k 02.3-apinet

   # Verification
   kubectl -n apinetlet-system rollout status deployment/apinetlet-controller-manager
   ```

   This deployment uses in-cluster access and extended `ServiceAccount` permissions, so no bootstrap
   kubeconfig `Secret` is required. When `apinetlet` accesses a remote `ironcore-net` API, use
   `--api-net-rotate-certificates` together with `--api-net-bootstrap-kubeconfig` and a mounted
   bootstrap kubeconfig `Secret` instead. That alternative deployment is outside this guide.

## 3. Install the network data plane

In this step, the data plane is deployed onto the compute nodes. The nodes must already carry the
labels and taints described in [provisioning the IaaS worker
nodes](#_1-provision-the-iaas-worker-nodes).

If the NICs' currently exposed virtual functions (VFs) need to be increased, do this _before_
deploying `dpservice`. The number of VFs limits the number of VMs a server can host.

> [!IMPORTANT]
> The `dpservice` customization is tailored to a reference setup with the following properties:
>
> * supported Mellanox mlx5_core hardware
> * two usable physical ports and their physical functions (PFs)
> * SR-IOV support
> * eswitch/switchdev support
>
> Adjust it according to the available hardware.

Deploy onto the compute nodes in this order:

1. Customize the `dpservice` overlay for the hardware, including its node selector, tolerations, DNS
   servers, and IPv6 overlay setting (`--enable-ipv6-overlay`). Render and install it:

   ```sh
   kubectl kustomize 03.1-net-dpservice
   kubectl apply -k 03.1-net-dpservice
   ```

   Gate the next step on dpservice readiness:

   ```sh
   kubectl -n dpservice-system rollout status daemonset/dpservice

   kubectl -n dpservice-system get daemonset dpservice \
     -o custom-columns='DESIRED:.status.desiredNumberScheduled,UPDATED:.status.updatedNumberScheduled,READY:.status.numberReady'

   kubectl -n dpservice-system get pods -o wide
   ```

   Verify that desired, updated, and `Ready` counts are equal and match the number of selected
   compute nodes. One `Ready` `dpservice` pod must be present on every intended compute node. If
   IPv6 overlay is required, confirm that the live container arguments include
   `--enable-ipv6-overlay`:

   ```sh
   kubectl -n dpservice-system get daemonset dpservice \
     -o jsonpath='{.spec.template.spec.containers[0].args}{"\n"}'
   ```

   > [!IMPORTANT]
   > **Wait until `dpservice` is `Ready` on every intended compute node before installing
   > Metalnet.** Metalnet configures the data plane through `dpservice`'s [gRPC](https://grpc.io)
   > API. This gate ensures that the dependency is available before Metalnet starts reconciling
   > network resources. Otherwise, initial reconciliation attempts can fail and be retried. See the
   > [networking architecture](/iaas/architecture/networking#metalnet-dpservice-and-metalbond) for
   > details.
   >
   > **Be careful when adding compute nodes after Metalnet is installed.** Verify the node-local VF
   > setup before scheduling VMs on it. See [Verify Metalnet after adding a compute
   > node](#appendix-verify-metalnet-after-adding-a-compute-node).

1. Before applying the next overlay (Metalnet, `metalnetlet`, …), customize:

    * compute-node selectors and tolerations
    * MetalBond peer and router settings
    * Metalnet's `--enable-ipv6` setting when IPv6 overlay is required
    * the `metalnetlet` name, zone label, and node selector

   Ensure that `metalnetlet` creates exactly one APINet `Node` (`nodes.core.apinet.ironcore.dev`
   resource) for each selected compute node. Then render and install both components:

   ```sh
   kubectl kustomize 03.2-net-metalnet
   kubectl apply -k 03.2-net-metalnet

   # Verification
   kubectl -n metalnet-system rollout status daemonset/metalnet-controller-manager
   kubectl -n metalnetlet-system rollout status deployment/metalnetlet-controller-manager

   kubectl -n metalnet-system get daemonset metalnet-controller-manager \
     -o custom-columns='DESIRED:.status.desiredNumberScheduled,UPDATED:.status.updatedNumberScheduled,READY:.status.numberReady'
   kubectl -n metalnet-system get pods -o wide

   kubectl api-resources --api-group=networking.metalnet.ironcore.dev

   kubectl get nodes.core.apinet.ironcore.dev \
     -o custom-columns='NAME:.metadata.name,ZONE:.metadata.labels.topology\.core\.apinet\.ironcore\.dev/zone'
   kubectl get nodes -l 'node-role.kubernetes.io/libvirt=' \
     -o custom-columns='NAME:.metadata.name'
   ```

   Expected results:

    * Metalnet desired, updated, and `Ready` counts are equal and match the selected compute-node
      count.
    * The Metalnet API lists `networks`, `networkinterfaces`, and `loadbalancers`.
    * Each selected compute node has exactly one `<zone>.<node>` APINet `Node` with the expected
      zone label. No APINet `Node` is missing or exists for an unselected Kubernetes node.

   Additionally, using the environment's router and MetalBond operational tooling, verify that:

    * The expected FRR/eBGP underlay sessions between each compute host and its router peers are
     `Established`.
    * Each compute host's MetalBond client is connected to the configured MetalBond server/router
      endpoints.
    * Each compute host's unique `/64` prefix is routed through the underlay as expected.

   The end-to-end VM test later verifies the resulting data-plane behavior.

## 4. Install the libvirt provider and MachineClasses

The `04-libvirt` overlay deploys both the global `MachineClass` objects and the libvirt provider
with its `machinepoollet` as a `DaemonSet` on compute nodes.

1. Review `04-libvirt/machine-classes/machine-classes.yaml` and
   `04-libvirt/libvirt-provider/supported-machine-classes-configmap.yaml`.

   You can define the global `MachineClass` objects required for your deployment and configure each
   libvirt provider to offer all of them or only a subset. For every class in a provider's
   supported-class configuration, ensure that a corresponding global `MachineClass` exists with the
   same name and capabilities. Otherwise, `Machine` resources requesting that class cannot be
   scheduled to that provider's `MachinePool`. If no pool advertises the requested class, the
   `Machine` resource has no eligible scheduling target.

1. Review `04-libvirt/libvirt-provider/patch-manager-daemonset.yaml`, especially:

    * region and zone labels
    * node selector and tolerations
    * node-specific `MachinePool` and provider IDs
    * APINet `Node` naming and the `apinet` network-interface plugin
    * hugepage support
    * libvirt socket, URI, and provider directory

   Keep these values consistent with the `metalnetlet` configuration.

1. Render, apply, and verify:

   ```sh
   kubectl kustomize 04-libvirt
   kubectl apply -k 04-libvirt

   # Verification
   kubectl get machineclasses.compute.ironcore.dev
   kubectl -n libvirt-provider-system rollout status \
     daemonset/libvirt-provider-controller-manager

   # Repeat until the count equals the number of selected compute nodes.
   kubectl get machinepools.compute.ironcore.dev --no-headers | wc -l

   # The readiness wait is only meaningful once all desired MachinePool objects exist.
   kubectl wait --for=condition=Ready \
     machinepools.compute.ironcore.dev --all --timeout=5m

   kubectl get machinepools.compute.ironcore.dev \
     -o custom-columns='NAME:.metadata.name,PROVIDER-ID:.spec.providerID,READY:.status.conditions[?(@.type=="Ready")].status,AVAILABLE-CLASSES:.status.availableMachineClasses[*].name'

   # Watch until RENEWED advances for every pool, then press Ctrl-C.
   kubectl get leases -n ironcore-machinepool-lease \
     -o custom-columns='NAME:.metadata.name,HOLDER:.spec.holderIdentity,RENEWED:.spec.renewTime,DURATION:.spec.leaseDurationSeconds' \
     --watch
   ```

   Expected results:

    * every intended `MachineClass` exists
    * one provider pod runs on every selected compute node
    * one `MachinePool` exists per selected compute node
    * each pool has the expected provider ID (default `libvirt-provider://<node-name>`),
      `Ready=True`, a renewing `Lease` in `ironcore-machinepool-lease`, and the expected
      `availableMachineClasses`

Because everything is in one cluster, standard component RBAC replaces the cross-cluster bootstrap
setup.

## 5. Optional: install Ceph-backed storage

Skip this section if only local machine disks are required. Complete the four parts in order.

### 5.1 Provision Ceph storage workers

The reference storage `MachineDeployment` requests three workers. Customize the count, hardware
selection, and host configuration for the available servers and failure-domain layout.

1. Label the selected servers `type=ceph` and annotate each with its unique `/64` prefix, using the
   same commands as for compute workers but with the Ceph server names and label.
1. Review `05.1-ceph-nodes`, including the Ceph `MachineDeployment`, image, persistent installation,
   underlay configuration, node labels, and taints.
1. Render, apply, and verify:

   ```sh
   kubectl kustomize 05.1-ceph-nodes
   kubectl apply -k 05.1-ceph-nodes

   # Verification
   kubectl -n capi-provider-ironcore-metal-system \
     get serverclaims.metal.ironcore.dev,machinedeployments.cluster.x-k8s.io,machines.cluster.x-k8s.io

   kubectl get nodes -l 'node-role.kubernetes.io/ceph=' \
     -o custom-columns='NAME:.metadata.name,READY:.status.conditions[?(@.type=="Ready")].status,LABELS:.metadata.labels,TAINTS:.spec.taints'

   # Repeat until the count equals the Ceph MachineDeployment's desired replica count.
   kubectl get nodes -l 'node-role.kubernetes.io/ceph=' --no-headers | wc -l

   # The readiness wait is only meaningful once all desired node objects exist.
   kubectl wait --for=condition=Ready nodes \
     -l 'node-role.kubernetes.io/ceph=' --timeout=30m
   ```

   Verify bound claims, expected CAPI `Machine` resources and node references, intended
   labels/taints, and underlay connectivity before continuing.

### 5.2 Install the Rook operator

1. Review the Rook operator settings in `05.2-ceph-rook-operator`.
1. Install the CRDs, RBAC, and operator, then wait for the CRDs required by later steps:

   ```sh
   kubectl apply -k 05.2-ceph-rook-operator

   # Verification
   kubectl wait --for=condition=Established \
     crd/cephclusters.ceph.rook.io \
     crd/cephblockpools.ceph.rook.io \
     crd/cephclients.ceph.rook.io \
     --timeout=5m

   kubectl -n rook-ceph rollout status deployment/rook-ceph-operator
   ```

   Do not create the `CephCluster`, `CephBlockPool`, or `CephClient` resources until these checks
   succeed.

### 5.3 Create the Ceph cluster

Review `05.3-ceph-cluster/rook-cluster/cluster.yaml`, including monitors, managers, networking,
placement, resource requests, and replicated pools.

> [!WARNING]
> Rook prepares every device matched by `storage.devicePathFilter`. Confirm that the filter excludes
> boot and other in-use devices on every storage node. An incorrect filter can destroy persistent
> data.

Apply and verify:

```sh
kubectl apply -k 05.3-ceph-cluster

# Verification
kubectl -n rook-ceph get cephcluster rook-ceph \
  -o jsonpath='{.status.phase}{" "}{.status.ceph.health}{"\n"}'
kubectl -n rook-ceph get pods -o wide
```

The expected steady state is `Ready HEALTH_OK`. If Ceph reports another health state, understand and
resolve it before creating volumes. Verify three monitors, the configured manager redundancy, and
the expected Object Storage Daemons (OSDs). OSDs must run only on intended storage nodes and use
only approved devices. Verify from the compute nodes that the configured Ceph monitor and OSD
network endpoints are reachable.

### 5.4 Install the Ceph volume provider and VolumeClasses

1. Review the monitors, pool, Ceph clients, performance capabilities, and volume-pool identity in
   `05.4-ceph-volume-provider`.
1. Generate a unique key-encryption-key (KEK) passphrase using the site's secret-generation process.
   Use `05.4-ceph-volume-provider/ceph-volume-provider/kek-secret.example.yaml` as the structure for
   a protected copy outside the artifact repository, then encrypt that copy with
   [SOPS](https://getsops.io/) using the site's secret-management workflow.
1. Apply the SOPS-encrypted KEK `Secret`, and verify only its name. For example:

   ```sh
   sops -d <path-to-encrypted-ceph-kek-secret> | kubectl apply -f -
   kubectl -n rook-ceph get secret ceph-kek -o jsonpath='{.metadata.name}{"\n"}'
   ```

1. Render, apply, and verify the provider:

   ```sh
   kubectl kustomize 05.4-ceph-volume-provider
   kubectl apply -k 05.4-ceph-volume-provider

   # Verification
   kubectl -n rook-ceph get cephblockpools.ceph.rook.io,cephclients.ceph.rook.io
   kubectl -n rook-ceph rollout status \
     deployment/ceph-volume-provider-controller-manager

   kubectl get volumeclasses.storage.ironcore.dev
   kubectl get volumepools.storage.ironcore.dev
   ```

   Verify that the `CephBlockPool` and `CephClient` resources are `Ready`, the provider rollout
   completes, the intended `VolumeClass` exists, and the `VolumePool` advertises that class.

The actual standalone-volume, attachment, and Ceph-root-disk tests are part of [end-to-end
verification](#_7-end-to-end-verification).

## 6. Install production lifecycle support

Deploy `pool-lifecycle-controller` in the same management cluster so CAPI compute-node deletion,
upgrades, and remediation coordinate with IronCore VM eviction. See [CAPI-based MachinePool
lifecycle](/iaas/architecture/machine-pool-lifecycle) for the complete drain and eviction sequence.
This can come after initial bring-up, but is recommended before production upgrades or node
replacement.

1. Review the controller node selector in
   `06-prod-lifecycle/pool-lifecycle-controller/patch-manager-deployment.yaml` and the CAPI
   `Machine` selector in `add-manager-args.yaml`. The selector must include intended libvirt
   workers and exclude unrelated CAPI `Machine` resources.
1. Render, apply, and verify:

   ```sh
   kubectl kustomize 06-prod-lifecycle
   kubectl apply -k 06-prod-lifecycle

   # Verification
   kubectl -n pool-lifecycle-controller-system rollout status \
     deployment/pool-lifecycle-controller-manager

   kubectl -n capi-provider-ironcore-metal-system \
     get machines.cluster.x-k8s.io -l 'node-role.kubernetes.io/libvirt=' -o yaml
   ```

   For every selected CAPI `Machine` resource, verify:

    * the finalizer `maintenance.ironcore.dev/machinepool-cleanup` is present
    * the pre-drain annotation `pre-drain.delete.hook.machine.cluster.x-k8s.io/ironcore-maintenance`
      is present with the value `ironcore-maintenance`
    * if `status.nodeRef` is present, `status.nodeRef.name` matches the intended `MachinePool`
      name (the lifecycle controller uses this name to locate the pool)

   Verify that unrelated CAPI `Machine` resources did not receive these fields. Do not perform a
   disruptive node-deletion test during initial bring-up. Test the complete drain flow separately
   before production maintenance.

## 7. End-to-end verification

The `07-e2e` overlay is a temporary acceptance test, not a production workload. It creates a shared
`Network`, two dual-stack `NetworkInterface` resources, an IPv4 public `VirtualIP` for the first VM,
and two `Machine` resources with local root disks. The shared Ignition `Secret` permits only SSH key
authentication and does not set a password.

> [!WARNING]
> Before applying `07-e2e`, replace both `MachinePool` names and all placeholder IP addresses.
> Review the guest image and insert your own SSH public key. Use isolated network and address
> allocations reserved for the test. With only one compute node, adapt the overlay to one VM and
> skip the cross-hypervisor check.

### 7.1 Create the test resources

1. Select two `Ready` `MachinePool` resources on different compute nodes.
1. In `07-e2e/machines.yaml`, set the `spec.machinePoolRef` fields of the two `Machine` resources
   to the selected pools and customize the private IPv4 and global IPv6 addresses.
1. In `07-e2e/ignition-secret.yaml`, replace the SSH public-key placeholder. Review the guest image
   and `MachineClass` in `machines.yaml`.
1. Render and apply:

   ```sh
   kubectl kustomize 07-e2e
   kubectl apply -k 07-e2e
   ```

### 7.2 Verify API reconciliation and network propagation

Inspect the user-facing resources:

```sh
kubectl -n iaas-e2e get networks.networking.ironcore.dev
kubectl -n iaas-e2e get networkinterfaces.networking.ironcore.dev
kubectl -n iaas-e2e get virtualips.networking.ironcore.dev
kubectl -n iaas-e2e get machines.compute.ironcore.dev \
  -o custom-columns='NAME:.metadata.name,POOL:.spec.machinePoolRef.name,STATE:.status.state'
```

Expected results:

* the `Network` and both `NetworkInterface` resources are `Available`;
* both `NetworkInterface` resources have the requested addresses, and `vm1` has its allocated
  `VirtualIP`;
* `vm1` is bound to the first selected pool and `vm2` to the other;
* both `Machine` resources are `Running`.

Inspect the propagated interfaces in the configured APINet zone namespace and Metalnet namespace:

```sh
kubectl -n <apinet-zone-namespace> get networkinterfaces.core.apinet.ironcore.dev -o wide
kubectl -n metalnetlet-system get networkinterfaces.networking.metalnet.ironcore.dev -o wide
```

Match them to the source `Machine` and `NetworkInterface` resources using their labels and owner
metadata. Verify that internal addresses, the `VirtualIP`, APINet `Node`, VF/PCI assignment, and
`Ready` states agree across the propagation chain.

### 7.3 Verify guest provisioning and connectivity

A `Running` `Machine` resource does not prove that its guest finished booting. Obtain the allocated
public address without printing any `Secret` content:

```sh
kubectl -n iaas-e2e get virtualips.networking.ironcore.dev vm1 \
  -o jsonpath='{.status.ip}{"\n"}'
```

Use the configured address to connect:

```sh
ssh ironcore@<vm1-public-ipv4-address>
```

Verify in `vm1` that:

* boot and guest provisioning completed successfully;
* SSH accepts the user-provided key;
* both private IPv4 and global IPv6 addresses are present;
* the required IPv4 and IPv6 routes are installed.

From `vm1`, test private connectivity to `vm2`:

```sh
ping -c 4 <vm2-private-ipv4-address>
ping -c 4 <vm2-global-ipv6-address>
```

These cross-hypervisor checks verify overlay forwarding. They do not, by themselves, prove public
Internet IPv6 connectivity.

### 7.4 Verify Ceph-backed storage

Skip these checks if Ceph was not installed.

1. Create the standalone test `Volume` and wait for it to become `Available`:

   ```sh
   kubectl apply -f 07-e2e/ceph-volume.yaml
   kubectl -n iaas-e2e wait --for=jsonpath='{.status.state}'=Available \
     volumes.storage.ironcore.dev/data --timeout=10m
   ```

1. Attach it to `vm1`:

   ```sh
   kubectl -n iaas-e2e patch machines.compute.ironcore.dev vm1 --type=json \
     --patch='[{"op":"add","path":"/spec/volumes/-","value":{"name":"data","volumeRef":{"name":"data"}}}]'
   ```

   Verify that the `Machine` resource reports the `data` volume `Attached`. In the guest, identify
   the newly attached block device by its expected size. After creating and mounting a filesystem on
   only that new test device, write and read back a test file.

1. Test a Ceph-backed root disk with the separate `07-e2e/ceph-root-machine.yaml` manifest. This
   optional manifest is not part of the `07-e2e` `Kustomization`. It creates a new `vm-ceph`
   `Machine` resource with an ephemeral Ceph root `Volume`, a dedicated `NetworkInterface`
   resource, and a public `VirtualIP`; it does not modify either existing `Machine` resource.
   Before applying it, set `spec.machinePoolRef.name` to a `Ready` `MachinePool` and customize
   the manifest's placeholder private IPv4 and global IPv6 addresses.

   ```sh
   kubectl apply -f 07-e2e/ceph-root-machine.yaml

   kubectl -n iaas-e2e wait --for=jsonpath='{.status.state}'=Running \
     machines.compute.ironcore.dev/vm-ceph --timeout=10m
   kubectl -n iaas-e2e get volumes.storage.ironcore.dev
   kubectl -n iaas-e2e get machines.compute.ironcore.dev/vm-ceph -o yaml
   ```

   Verify that the new root `Volume` becomes `Available`, its attachment is `Attached`, and no local
   root disk is used. Obtain the new public address and verify SSH and guest networking:

   ```sh
   kubectl -n iaas-e2e get virtualips.networking.ironcore.dev vm-ceph \
     -o jsonpath='{.status.ip}{"\n"}'
   ssh ironcore@<vm-ceph-public-ipv4-address>
   ```

### 7.5 Clean up and verify deletion

Delete each `Machine` resource you created first so its provider can detach and remove dependent
resources without manually clearing finalizers. If you created only one VM, delete only that VM.
For the two local-disk VMs and the optional Ceph-root-disk VM, this command skips resources that
were not created:

```sh
kubectl -n iaas-e2e delete machines.compute.ironcore.dev \
  vm1 vm2 vm-ceph --ignore-not-found=true
```

The command waits for deletion and can take a while. A long delay is an indication to investigate
provider reconciliation and finalizers, not to clear finalizers manually. After it returns, verify
that ephemeral root `Volume` resources and other resources owned by `Machine` objects are gone.
The explicitly referenced `NetworkInterface` and `VirtualIP` resources remain until they are
deleted below.

If the standalone Ceph `Volume` was created, remove it after the `Machine` resource has detached it:

```sh
kubectl -n iaas-e2e delete volumes.storage.ironcore.dev/data --ignore-not-found=true
kubectl -n iaas-e2e get volumes.storage.ironcore.dev
```

Delete the remaining test resources you created and the namespace:

```sh
kubectl -n iaas-e2e delete \
  networkinterfaces.networking.ironcore.dev/vm1 \
  networkinterfaces.networking.ironcore.dev/vm2 \
  networkinterfaces.networking.ironcore.dev/vm-ceph \
  virtualips.networking.ironcore.dev/vm1 \
  virtualips.networking.ironcore.dev/vm-ceph \
  networks.networking.ironcore.dev/iaas-e2e \
  secret/iaas-e2e-ignition \
  --ignore-not-found=true
kubectl delete namespace iaas-e2e --ignore-not-found=true
```

Finally, inspect the APINet zone namespace and `metalnetlet-system` again. Ensure that no
propagated `Network`, `NetworkInterface`, or `VirtualIP` resources and no objects related to the
test's `Machine` resources remain. Remove any local temporary `Secret`, Ignition, or
SOPS-plaintext files created for this test.

## Appendix: Verify Metalnet after adding a compute node

When a compute node joins after [Metalnet was installed](#_3-install-the-network-data-plane),
Kubernetes independently schedules its node-local `dpservice` and Metalnet pods. Metalnet 0.4.0
discovers VFs only once at process startup.  If `dpservice` exposes them after that scan, Metalnet
can keep generated fallback PCI addresses and does not rescan them while it remains running. A
`Ready` Metalnet pod therefore does not prove that it discovered the real VFs.

Set `NODE` to the newly added compute node and identify its node-local pods:

```sh
NODE="<new-compute-node>"
DPSERVICE_POD=$(kubectl -n dpservice-system get pods \
  --field-selector "spec.nodeName=${NODE}" -o jsonpath='{.items[0].metadata.name}')
METALNET_POD=$(kubectl -n metalnet-system get pods \
  --field-selector "spec.nodeName=${NODE}" -o jsonpath='{.items[0].metadata.name}')
```

List the physical functions (PFs) with VFs currently exposed through the Metalnet pod's host `sysfs`
mount:

```sh
kubectl -n metalnet-system exec "$METALNET_POD" -c manager -- sh -c '
  for pf in /sys/bus/pci/devices/*; do
    [ -r "$pf/sriov_numvfs" ] || continue
    n=$(cat "$pf/sriov_numvfs")
    [ "$n" -gt 0 ] || continue
    links=0
    for vf in "$pf"/virtfn[0-9]*; do
      [ -e "$vf" ] && links=$((links + 1))
    done
    printf "%s numvfs=%s virtfn_links=%s\n" "${pf##*/}" "$n" "$links"
  done
'
```

Every intended PF must appear with the expected nonzero `numvfs` and an equal `virtfn_links` count.
No output means that no VFs are currently exposed.

Check when the current `dpservice` instance started its gRPC service and when the current Metalnet
process started:

```sh
kubectl -n dpservice-system logs "$DPSERVICE_POD" -c dpservice |
  grep 'Server started and listening' | tail -1
kubectl -n metalnet-system get pod "$METALNET_POD" \
  -o jsonpath='metalnet_started={.status.containerStatuses[?(@.name=="manager")].state.running.startedAt}{"\n"}'
```

The `dpservice` log entry has a `ts` timestamp. It must precede `metalnet_started`; the VFs must
also have been present before the Metalnet process started. If either ordering is uncertain, restart
Metalnet after both checks above pass. Earlier failed attempts with `dp-service can not be
initialized` or `connection refused` are harmless if the current process started only after the VF
setup was complete.

For recovery, delete only the affected pod. The `DaemonSet` recreates it and discovery runs again:

```sh
kubectl -n metalnet-system delete pod "$METALNET_POD"
kubectl -n metalnet-system rollout status daemonset/metalnet-controller-manager
```

Do not use a `DaemonSet`-wide rollout restart. Before scheduling production VMs on the node, verify
with a test `NetworkInterface`/VM that Metalnet assigns a real VF and the network becomes `Ready`.
If the new pod reports `claim <uid> cannot claim non-existent address`, investigate the affected
`NetworkInterface` resources and their owner/provider chain. Do not delete persisted claim data or
clear finalizers manually.
